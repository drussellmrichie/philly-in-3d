"""Skip a pipeline step whose inputs and code have not changed since its last run (docs/commands.md, "Incremental runs").

While a step runs, every file it opens, lists, or checks for is recorded: Python's own file access through an audit
hook (sys.addaudithook: open, os.listdir, os.scandir, renames and removals), and the readers and writers that open
files in C (geopandas, pandas and pyarrow parquet, pyogrio, rasterio, duckdb) through thin wrappers, plus os.stat and
os.path.exists for files a step only checks for. After the run the step's record goes to data/scene/.stamps/<step>.json:

- inputs: each file read, with its content hash (files in the repo) or size and modification time (data/raw, which is
  large, and anything outside the repo); each directory listed, with its names; each path only checked for, with
  whether it exists. A file the step both reads and writes is an input, recorded as the step left it.
- code: a hash of the source of the step's module and of every pipeline module it imports, found by reading the import
  statements (so pipeline/config.py counts as a whole), and of any script it runs (SUBPROCESS_SCRIPTS).
- outputs: the files it wrote that still exist, each with its fingerprint (a record from before that is trusted once and
  given fingerprints at its next skip).

The next run skips the step when its code and every input match the record and every output still exists as the step
left it (or as only a later step's rewrite of it, recorded in that step's `rewrites`, left it). Anything a
step learns other than from a file (the OpenHistoricalMap tiles `network` downloads each run, environment variables,
the clock) is not tracked: `--force` runs a step whatever its record says.
"""
from __future__ import annotations

import ast
import hashlib
import json
import os
import sys
import tempfile
import time
from pathlib import Path

from .paths import RAW, ROOT, SCENE

VERSION = 1                       # bump when the record's meaning changes: every step then runs once
STAMPS = SCENE / ".stamps"
HASHES = STAMPS / "_hashes.json"  # content hashes by path, size, and mtime, so an unchanged file is not read again

# scripts a module runs in a subprocess, whose reads the audit hook cannot see: their source counts as the module's code
SUBPROCESS_SCRIPTS: dict[str, list[str]] = {}

# files a step reads only to carry something over from its own last output, and that a later step rewrites: an
# input, they would make the two steps run each other forever. Here they count as the step's outputs.
CARRIED_OVER = {
    "buildings": {"data/scene/buildings_joined.parquet"},   # fids kept from the last run; `extent` adds first_built
}

# folders a step lists only to delete what it no longer writes there: which names another step added is not an input.
CLEARED = {
    "export": {"app/public/scene"},   # copy_to_app removes what data/scene no longer has
}

ENABLED = False                   # set by the CLI; off, substep() just calls its function (tests, imports)
FORCE = False

_stack: list["_Record"] = []
_installed = False


class _Record:
    def __init__(self) -> None:
        self.reads: set[str] = set()
        self.writes: set[str] = set()
        self.lists: set[str] = set()
        self.probes: set[str] = set()
        self.removed: set[str] = set()
        self.scripts: list[str] = []
        self.pre: dict[str, str] = {}   # key -> fingerprint of a file the step read, just before it first wrote it


# ---------------------------------------------------------------------------------------------------------- recording

def _fs(p) -> str | None:
    if isinstance(p, (int, bytes)) or p is None:
        return None
    try:
        s = os.fspath(p)
    except TypeError:
        return None
    return s if isinstance(s, str) else None


_busy = False


def _add(kind: str, p) -> None:
    if _stack:
        s = _fs(p)
        if s:
            if kind == "writes":
                _note_pre(_stack[-1], s)
            getattr(_stack[-1], kind).add(s)


def _note_pre(rec: "_Record", s: str) -> None:
    """When a step is about to write a file it has read, remember the file as it read it. A step that reads a file which
    a later step then rewrites stays skippable: that rewrite is the later step's change, not a change to its input."""
    global _busy
    if _busy or not rec.reads:
        return
    _busy = True
    try:
        k = key_of(s)
        if k and k not in rec.pre and any(key_of(r) == k for r in rec.reads):
            rec.pre[k] = fingerprint("read", k)
    finally:
        _busy = False


_WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_TRUNC


def _audit(event: str, args: tuple) -> None:
    if not _stack or _busy:
        return
    if event == "open":
        path, mode, flags = args
        if mode is None:
            w, r = bool((flags or 0) & _WRITE_FLAGS), not (flags or 0) & os.O_WRONLY
        else:
            w = any(c in mode for c in "wax+")
            r = "r" in mode or "+" in mode
        if r:
            _add("reads", path)
        if w:
            _add("writes", path)
    elif event in ("os.listdir", "os.scandir"):
        if args and args[0] is not None:   # no argument: a library listing the working directory, not data
            _add("lists", args[0])
    elif event in ("shutil.copyfile", "_winapi.CopyFile2"):   # copies on Windows raise no "open" event
        _add("reads", args[0])
        _add("writes", args[1])
    elif event in ("os.rename", "os.replace"):
        _add("removed", args[0])
        _add("writes", args[1])
    elif event in ("os.remove", "os.unlink", "shutil.rmtree", "os.rmdir"):
        _add("removed", args[0])
    elif event == "sqlite3.connect":
        _add("reads", args[0])
        _add("writes", args[0])
    elif event == "subprocess.Popen":
        _stack[-1].scripts.extend(a for a in (_fs(x) for x in (args[1] or [])) if a and a.endswith(".py"))


def _wrap(obj, name: str, kind: str, pos: int, kw: str, mode_pos: int | None = None) -> None:
    """Record argument `pos` (or keyword `kw`) of obj.name as read or written. kind "mode" reads rasterio's mode."""
    f = getattr(obj, name, None)
    if f is None or getattr(f, "_incremental", False):
        return

    def wrapper(*a, **k):
        if _stack:
            p = a[pos] if len(a) > pos else k.get(kw)
            if kind == "mode":
                m = a[mode_pos] if mode_pos is not None and len(a) > mode_pos else k.get("mode", "r")
                _add("writes" if any(c in str(m) for c in "wa+") else "reads", p)
            else:
                _add(kind, p)
        return f(*a, **k)

    wrapper._incremental = True
    wrapper.__wrapped__ = f
    wrapper.__name__ = getattr(f, "__name__", name)
    wrapper.__doc__ = getattr(f, "__doc__", None)
    setattr(obj, name, wrapper)


def _wrap_probe(obj, name: str) -> None:
    f = getattr(obj, name)
    if getattr(f, "_incremental", False):
        return

    def wrapper(p, *a, **k):
        if _stack:
            _add("probes", p)
        return f(p, *a, **k)

    wrapper._incremental = True
    wrapper.__wrapped__ = f
    setattr(obj, name, wrapper)


class _DuckProxy:
    """A duckdb connection that records the files its SQL names: parameters and quoted literals that are existing
    paths (read_parquet(?), read_csv('...'))."""

    def __init__(self, con):
        self._con = con

    def _note(self, sql, params=None):
        if not _stack:
            return
        import re
        exists = getattr(os.path.exists, "__wrapped__", os.path.exists)
        cands = [x for x in (params or []) if isinstance(x, (str, os.PathLike))] if isinstance(params, (list, tuple)) else []
        cands += re.findall(r"'([^']+)'", sql) if isinstance(sql, str) else []
        for c in cands:
            c = os.fspath(c)
            if any(ch in c for ch in "/\\") and exists(c):
                _add("reads", c)

    def execute(self, sql, *a, **k):
        self._note(sql, a[0] if a else k.get("parameters"))
        r = self._con.execute(sql, *a, **k)
        return self if r is self._con else r

    def sql(self, q, *a, **k):
        self._note(q, k.get("params"))
        return self._con.sql(q, *a, **k)

    query = sql

    def __getattr__(self, name):
        return getattr(self._con, name)

    def __enter__(self):
        self._con.__enter__()
        return self

    def __exit__(self, *a):
        return self._con.__exit__(*a)


def _wrap_duckdb(duckdb) -> None:
    f = duckdb.connect
    if getattr(f, "_incremental", False):
        return

    def connect(database=":memory:", *a, **k):
        if _stack and database not in (":memory:", "", None):
            _add("reads", database)
            _add("writes", database)
        return _DuckProxy(f(database, *a, **k))

    connect._incremental = True
    connect.__wrapped__ = f
    duckdb.connect = connect


def install() -> None:
    """Add the audit hook and the wrappers (once per process; they record nothing while no step runs)."""
    global _installed
    if _installed:
        return
    _installed = True
    tempfile.gettempdir()   # its first call opens a test file under a lock; make it before the hook exists
    sys.addaudithook(_audit)
    _wrap_probe(os, "stat")
    for n in ("exists", "isfile", "isdir", "lexists"):
        _wrap_probe(os.path, n)
    import importlib
    for modname, items in [
        ("geopandas", [("read_parquet", "reads", 0, "path"), ("read_file", "reads", 0, "filename"),
                       ("read_feather", "reads", 0, "path")]),
        ("pandas", [("read_parquet", "reads", 0, "path"), ("read_feather", "reads", 0, "path")]),
        ("pyarrow.parquet", [("read_table", "reads", 0, "source"), ("read_schema", "reads", 0, "where"),
                             ("read_metadata", "reads", 0, "where"), ("write_table", "writes", 1, "where")]),
        ("pyogrio", [("read_dataframe", "reads", 0, "path_or_buffer"), ("read_info", "reads", 0, "path_or_buffer"),
                     ("read_arrow", "reads", 0, "path_or_buffer"), ("read_bounds", "reads", 0, "path_or_buffer"),
                     ("write_dataframe", "writes", 1, "path")]),
    ]:
        try:
            m = importlib.import_module(modname)
        except ImportError:
            continue
        for name, kind, pos, kw in items:
            _wrap(m, name, kind, pos, kw)
    try:
        import duckdb
        _wrap_duckdb(duckdb)
    except ImportError:
        pass
    try:
        import rasterio
        _wrap(rasterio, "open", "mode", 0, "fp", mode_pos=1)
    except ImportError:
        pass
    try:
        import pandas as pd
        _wrap(pd.DataFrame, "to_parquet", "writes", 1, "path")
        _wrap(pd.DataFrame, "to_feather", "writes", 1, "path")
    except ImportError:
        pass
    try:
        import geopandas as gpd
        for n in ("to_parquet", "to_file", "to_feather"):
            _wrap(gpd.GeoDataFrame, n, "writes", 1, "path" if n != "to_file" else "filename")
    except ImportError:
        pass


# -------------------------------------------------------------------------------------------------------- paths, hashes

def _norm(p: str) -> str:
    return os.path.normcase(os.path.normpath(os.path.abspath(p)))


_ROOT_N, _RAW_N, _STAMPS_N = _norm(str(ROOT)), _norm(str(RAW)), _norm(str(STAMPS))


def _ignored_prefixes() -> tuple[str, ...]:
    # not tempfile.gettempdir(): its first call opens a test file under a lock it cannot take twice, and this runs
    # from the audit hook, so a step making that first call would wait on itself forever
    temps = {tempfile.tempdir, os.environ.get("TEMP"), os.environ.get("TMP")}
    pre = {sys.prefix, sys.base_prefix, sys.exec_prefix, *temps, str(ROOT / "pipeline"),
           str(ROOT / ".git"), str(ROOT / ".venv"), str(STAMPS)}
    pre |= {p for p in sys.path if "site-packages" in p}
    if os.environ.get("APPDATA"):
        pre.add(str(Path(os.environ["APPDATA"]).parent))   # AppData: caches of GDAL, PROJ, matplotlib
    return tuple(_norm(p) for p in pre if p)


_IGNORED: tuple[str, ...] | None = None


def _under(n: str, prefix: str) -> bool:
    return n == prefix or n.startswith(prefix.rstrip("\\/") + os.sep)


def key_of(p: str) -> str | None:
    """A recorded path as its key: repo-relative with forward slashes inside the repo, absolute elsewhere. None for
    paths that are not data (the Python install, temp files, pipeline source, the stamps)."""
    global _IGNORED
    if _IGNORED is None:
        _IGNORED = _ignored_prefixes()
    s = p
    for pre in ("zip://", "/vsizip/", "/vsigzip/"):
        if s.startswith(pre):
            s = s[len(pre):]
    s = s.split("!", 1)[0]
    low = s.lower()
    i = low.find(".zip/") if ".zip/" in low else low.find(".zip\\")
    if i >= 0:
        s = s[:i + 4]
    if "://" in s or s.replace("\\", "/").startswith(("/sys/", "/proc/", "/dev/")):   # libraries probing for Linux
        return None
    n = _norm(s)
    if "__pycache__" in n or any(_under(n, pre) for pre in _IGNORED):
        return None
    if _under(n, _ROOT_N) and not _under(n, _RAW_N):
        return Path(os.path.relpath(os.path.abspath(s), ROOT)).as_posix()
    return Path(os.path.abspath(s)).as_posix()


def path_of(key: str) -> Path:
    p = Path(key)
    return p if p.is_absolute() else ROOT / p


def _by_stat(key: str) -> bool:
    n = _norm(str(path_of(key)))
    return _under(n, _RAW_N) or not _under(n, _ROOT_N)


class _Hashes:
    def __init__(self) -> None:
        self.d: dict = {}
        self.dirty = False
        if HASHES.exists():
            try:
                self.d = json.loads(HASHES.read_text())
            except ValueError:
                self.d = {}

    def file(self, key: str, p: Path, st: os.stat_result) -> str:
        if _by_stat(key):
            return f"s{st.st_size}:{st.st_mtime_ns}"
        c = self.d.get(key)
        if c and c[0] == st.st_size and c[1] == st.st_mtime_ns:
            return c[2]
        h = hashlib.blake2b(digest_size=16)
        with open(p, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        self.d[key] = [st.st_size, st.st_mtime_ns, "h" + h.hexdigest()]
        self.dirty = True
        return self.d[key][2]

    def save(self) -> None:
        if self.dirty:
            STAMPS.mkdir(parents=True, exist_ok=True)
            tmp = HASHES.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.d))
            os.replace(tmp, HASHES)
            self.dirty = False


_hashes: _Hashes | None = None


def _h() -> _Hashes:
    global _hashes
    if _hashes is None:
        _hashes = _Hashes()
    return _hashes


def fingerprint(kind: str, key: str) -> str:
    """What a step saw of one path: "read" its content (a directory: every file in it), "list" its names, "probe"
    whether it exists."""
    p = path_of(key)
    try:
        st = os.stat(p)
    except OSError:
        return "missing"
    isdir = os.path.isdir(p)
    if kind == "probe":
        return "dir" if isdir else "file"
    if kind == "list":
        if not isdir:
            return "file"
        return "n" + hashlib.blake2b("\n".join(sorted(os.listdir(p))).encode(), digest_size=16).hexdigest()
    if not isdir:
        return _h().file(key, p, st)
    h = hashlib.blake2b(digest_size=16)
    for f in sorted(q for q in p.rglob("*") if q.is_file()):
        k = f"{key}/{f.relative_to(p).as_posix()}"
        h.update(f"{k}={_h().file(k, f, f.stat())}\n".encode())
    return "d" + h.hexdigest()


# ------------------------------------------------------------------------------------------------------------- code

def _module_file(name: str) -> Path | None:
    base = ROOT.joinpath(*name.split("."))
    for p in (base.with_suffix(".py"), base / "__init__.py"):
        if p.is_file():
            return p
    return None


def _imports(path: Path, modname: str | None) -> set[str]:
    """pipeline modules that a file imports (anywhere in it, functions included)."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    pkg = modname if (modname and path.name == "__init__.py") else (modname.rsplit(".", 1)[0] if modname else None)
    out = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            out |= {a.name for a in node.names if a.name.split(".")[0] == "pipeline"}
        elif isinstance(node, ast.ImportFrom):
            if node.level:
                if not pkg:
                    continue
                parts = pkg.split(".")
                base = ".".join(parts[:len(parts) - node.level + 1])
                mod = f"{base}.{node.module}" if node.module else base
            else:
                mod = node.module or ""
            if mod.split(".")[0] != "pipeline":
                continue
            out.add(mod)
            out |= {f"{mod}.{a.name}" for a in node.names if _module_file(f"{mod}.{a.name}")}
    # a module's packages run their __init__ first
    for m in list(out):
        parts = m.split(".")
        out |= {".".join(parts[:i]) for i in range(1, len(parts))}
    return out


def code_files(module: str) -> dict[str, Path]:
    """The step's own module, every pipeline module it imports (transitively), and the scripts they run."""
    seen: dict[str, Path] = {}
    todo = [module]
    while todo:
        m = todo.pop()
        if m in seen or m == __name__:
            continue
        f = _module_file(m)
        if f is None:
            continue
        seen[m] = f
        todo += list(_imports(f, m))
        for s in SUBPROCESS_SCRIPTS.get(m, []):
            p = ROOT / s
            if p.is_file() and s not in seen:
                seen[s] = p
                todo += list(_imports(p, None))
    return seen


def code_hashes(module: str) -> dict[str, str]:
    return {Path(os.path.relpath(p, ROOT)).as_posix(): hashlib.blake2b(p.read_bytes(), digest_size=16).hexdigest()
            for p in code_files(module).values()}


# ---------------------------------------------------------------------------------------------------------- stamps

def stamp_path(step: str) -> Path:
    return STAMPS / f"{step}.json"


def load_stamp(step: str) -> dict | None:
    p = stamp_path(step)
    try:
        s = json.loads(p.read_text())
    except (OSError, ValueError):
        return None
    return s if s.get("version") == VERSION else None


def _rewrites(step: str) -> dict:
    """(file, as read, as left) of every other step that rewrote a file it read."""
    out = {}
    for p in STAMPS.glob("*.json"):
        if p.stem == step or p.name.startswith("_"):
            continue
        s = load_stamp(p.stem)
        for r in (s or {}).get("rewrites", []):
            if isinstance(r, list) and len(r) == 3:
                out[(r[0], r[1])] = r[2]
    return out


def _rewritten_since(rewrites: dict, key: str, fp: str, cur: str) -> bool:
    """Whether the file went from what this step saw to what is there now only by other steps rewriting it."""
    for _ in range(10):
        fp = rewrites.get((key, fp))
        if fp is None:
            return False
        if fp == cur:
            return True
    return False


def why_run(step: str, module: str) -> str | None:
    """None when the step can be skipped; otherwise the first reason it must run."""
    s = load_stamp(step)
    if s is None:
        return "no record of an earlier run"
    if not s.get("outputs") and not s.get("rewrites"):
        return "it writes nothing"
    code = code_hashes(module)
    for k in sorted(set(code) | set(s["code"])):
        if code.get(k) != s["code"].get(k):
            return f"code changed: {k}"
    later = _rewrites(step)
    for kind, key, fp in s["inputs"]:
        cur = fingerprint(kind, key)
        if cur != fp and not (kind == "read" and _rewritten_since(later, key, fp, cur)):
            return f"input changed: {key}" + (" (listing)" if kind == "list" else " (exists?)" if kind == "probe" else "")
    ofp = s.get("output_fps")
    for key in s["outputs"]:
        if not path_of(key).exists():
            return f"output missing: {key}"
        if ofp is not None:   # a record from before outputs were fingerprinted has none: see _backfill_outputs
            cur = fingerprint("read", key)
            if cur != ofp.get(key) and not _rewritten_since(later, key, ofp.get(key), cur):
                return f"output changed: {key}"
    return None


def _backfill_outputs(step: str, s: dict) -> None:
    """A record without output fingerprints is trusted once: the outputs as they are now become its fingerprints."""
    if "output_fps" in s:
        return
    s["output_fps"] = {k: fingerprint("read", k) for k in s["outputs"]}
    tmp = stamp_path(step).with_suffix(".tmp")
    tmp.write_text(json.dumps(s, indent=1))
    os.replace(tmp, stamp_path(step))


def _only_written(d: str, writes: set[str], reads: set[str]) -> bool:
    """Whether the step wrote files directly in folder d and read none there."""
    def inside(k):
        return Path(k).parent.as_posix() == d
    return any(inside(k) for k in writes) and not any(inside(k) for k in reads)


def _finish(rec: _Record, step: str, module: str, seconds: float) -> dict:
    def keys(paths):
        return {k for k in (key_of(p) for p in paths) if k}

    writes = keys(rec.writes)
    reads, lists = keys(rec.reads) - CARRIED_OVER.get(step, set()), keys(rec.lists)
    probes = keys(rec.probes) - reads - lists
    inputs = []
    for kind, ks in (("read", reads), ("list", lists), ("probe", probes)):
        for k in sorted(ks):
            if kind == "probe" and k in writes:
                continue   # checking for its own output (mkdir, exists before writing)
            if kind == "list" and (_only_written(k, writes, reads) or k in CLEARED.get(step, set())):
                continue   # listing a folder it only writes into (export clearing app/public/scene of stale files)
            if kind == "probe" and Path(k).parent.as_posix() in CLEARED.get(step, set()):
                continue   # checking a file in a folder it clears (export deciding what to copy or delete there)
            inputs.append([kind, k, fingerprint(kind, k)])
    outputs = sorted(k for k in writes - reads if path_of(k).exists() and not path_of(k).is_dir())
    fps = {(kind, k): fp for kind, k, fp in inputs}
    rewrites = [[k, rec.pre[k], fps[("read", k)]] for k in sorted(writes & reads)
                if k in rec.pre and path_of(k).exists() and not path_of(k).is_dir()]
    shared = [k for k in writes if Path(k).is_absolute() and _under(_norm(k), _RAW_N) and not _under(_RAW_N, _ROOT_N)]
    if shared:   # a git worktree's run writing into the main folder's downloads changes them for every worktree
        print(f"[incremental] note: {step} wrote {len(shared)} file(s) into the shared {RAW}: "
              f"{', '.join(Path(k).name for k in sorted(shared)[:5])}{' ...' if len(shared) > 5 else ''}")
    code = code_hashes(module)
    unknown = [s for s in rec.scripts if Path(s).resolve().is_relative_to(ROOT)
               and Path(os.path.relpath(Path(s).resolve(), ROOT)).as_posix() not in code]
    if unknown:
        print(f"[incremental] warning: {step} ran {', '.join(unknown)} in a subprocess; its reads are not tracked "
              f"(add it to SUBPROCESS_SCRIPTS in pipeline/incremental.py)")
    s = {"version": VERSION, "step": step, "module": module, "seconds": round(seconds, 2),
         "ran": time.strftime("%Y-%m-%d %H:%M:%S"), "code": code, "inputs": inputs, "outputs": outputs,
         "rewrites": rewrites, "output_fps": {k: fingerprint("read", k) for k in outputs}}
    STAMPS.mkdir(parents=True, exist_ok=True)
    tmp = stamp_path(step).with_suffix(".tmp")
    tmp.write_text(json.dumps(s, indent=1))
    os.replace(tmp, stamp_path(step))
    _h().save()
    return s


def _merge_into_parent(s: dict) -> None:
    """A skipped substep's record joins its parent's, as if it had run."""
    if not _stack:
        return
    top = _stack[-1]
    for kind, key, _ in s["inputs"]:
        {"read": top.reads, "list": top.lists, "probe": top.probes}[kind].add(str(path_of(key)))
    top.writes |= {str(path_of(k)) for k in s["outputs"]}


def run_step(step: str, module: str, fn, *, label: str | None = None):
    """Run fn() as `step` unless its record says nothing changed. Returns fn's result, or None when skipped."""
    label = label or step
    if not ENABLED:
        return fn()
    install()
    reason = "--force" if FORCE else why_run(step, module)
    if reason is None:
        s = load_stamp(step)
        _backfill_outputs(step, s)
        print(f"[incremental] {label}: skipped, unchanged since {s['ran']} (saves ~{s['seconds']:.0f} s)")
        _merge_into_parent(s)
        _h().save()
        return None
    print(f"[incremental] {label}: runs ({reason})")
    rec = _Record()
    _stack.append(rec)
    t0 = time.perf_counter()
    try:
        out = fn()
    except BaseException:
        _stack.pop()
        stamp_path(step).unlink(missing_ok=True)   # a failed run leaves no record, so the next run runs it
        raise
    _stack.pop()
    if _stack:   # the parent saw everything this substep did
        p = _stack[-1]
        p.reads |= rec.reads; p.writes |= rec.writes; p.lists |= rec.lists
        p.probes |= rec.probes; p.removed |= rec.removed; p.scripts += rec.scripts
    _finish(rec, step, module, time.perf_counter() - t0)
    return out


def substep(name: str, fn):
    """Within a step (export), run one part only when its own inputs or code changed."""
    return run_step(name, fn.__module__, fn, label=f"  {name}")


# ------------------------------------------------------------------------------------------------------------ graph

def print_graph() -> None:
    """`pipeline graph`: for each recorded step, the steps whose outputs it reads, what else it reads by area, and its
    outputs by area; then any file more than one step writes."""
    stamps = []
    for p in sorted(STAMPS.glob("*.json")):
        if p.name.startswith("_"):
            continue
        try:
            stamps.append(json.loads(p.read_text()))
        except ValueError:
            continue
    if not stamps:
        print("no records yet: run `uv run pipeline all` first")
        return
    writers: dict[str, list[str]] = {}
    for s in stamps:
        for k in s["outputs"]:
            writers.setdefault(k, []).append(s["step"])

    def area(k: str) -> str:
        if not Path(k).is_absolute():
            parts = k.split("/")
            return "/".join(parts[:2]) if parts[0] == "data" else parts[0]
        return "data/raw" if _under(_norm(k), _RAW_N) else "outside the repo"

    for s in stamps:
        ups, other = set(), {}
        for kind, k, _ in s["inputs"]:
            w = [x for x in writers.get(k, []) if x != s["step"] and not x.startswith(s["step"] + ".")
                 and not s["step"].startswith(x + ".")]
            if w and kind == "read":
                ups |= set(w)
            else:
                other[area(k)] = other.get(area(k), 0) + 1
        outs = {}
        for k in s["outputs"]:
            outs[area(k)] = outs.get(area(k), 0) + 1
        print(f"{s['step']}  ({s['seconds']:.0f} s, {s['ran']})")
        print(f"  after: {', '.join(sorted(ups)) or '-'}")
        print(f"  reads: {', '.join(f'{a} {n}' for a, n in sorted(other.items())) or '-'}")
        print(f"  writes: {', '.join(f'{a} {n}' for a, n in sorted(outs.items())) or '-'}")
    def apart(v):   # export and its parts write the same files: that is one writer
        v = sorted(set(v))
        return [a for a in v if not any(a.startswith(b + ".") for b in v)]
    shared = {k: apart(v) for k, v in writers.items() if len(apart(v)) > 1}
    if shared:
        print("\nwritten by more than one step (the last to run wins):")
        for k, v in sorted(shared.items()):
            print(f"  {k}: {', '.join(v)}")

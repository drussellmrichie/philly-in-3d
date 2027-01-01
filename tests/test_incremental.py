"""pipeline/incremental.py: a step is skipped only while its inputs, its code, and its outputs are as it left them."""
import json
import os
import time
from pathlib import Path

import pandas as pd
import pytest

from pipeline import incremental as inc


@pytest.fixture
def repo(tmp_path, monkeypatch):
    """A small repo: pipeline/step.py imports pipeline/helper.py; the step reads data/manual/in.txt and a parquet and
    writes data/scene/out.txt."""
    root = tmp_path / "repo"
    (root / "pipeline").mkdir(parents=True)
    (root / "pipeline" / "__init__.py").write_text("")
    (root / "pipeline" / "helper.py").write_text("K = 1\n")
    (root / "pipeline" / "step.py").write_text("from . import helper\n\ndef run():\n    pass\n")
    (root / "pipeline" / "other.py").write_text("X = 2\n")
    (root / "data" / "manual").mkdir(parents=True)
    (root / "data" / "scene").mkdir(parents=True)
    (root / "data" / "raw").mkdir(parents=True)
    (root / "data" / "manual" / "in.txt").write_text("hello")
    pd.DataFrame({"a": [1, 2]}).to_parquet(root / "data" / "raw" / "t.parquet")
    stamps = root / "data" / "scene" / ".stamps"
    for k, v in {"ROOT": root, "STAMPS": stamps, "HASHES": stamps / "_hashes.json", "_ROOT_N": inc._norm(str(root)),
                 "_RAW_N": inc._norm(str(root / "data" / "raw")), "_hashes": None, "ENABLED": True, "FORCE": False,
                 "_IGNORED": (inc._norm(str(root / "pipeline")), inc._norm(str(stamps)))}.items():
        monkeypatch.setattr(inc, k, v)
    return root


def make_step(root, calls):
    def run():
        calls.append(1)
        text = (root / "data" / "manual" / "in.txt").read_text()
        n = len(pd.read_parquet(root / "data" / "raw" / "t.parquet"))   # opened in C: recorded by the wrapper
        extra = root / "data" / "manual" / "optional.txt"
        if extra.exists():
            text += extra.read_text()
        (root / "data" / "scene" / "out.txt").write_text(f"{text} {n}")
    return run


def touch_later(p: Path, text: str | None = None) -> None:
    if text is not None:
        p.write_text(text)
    t = time.time() + 5
    os.utime(p, (t, t))


def test_skips_when_nothing_changed(repo):
    calls = []
    step = make_step(repo, calls)
    inc.run_step("s", "pipeline.step", step)
    out = (repo / "data" / "scene" / "out.txt").read_bytes()
    inc.run_step("s", "pipeline.step", step)
    assert calls == [1]
    assert (repo / "data" / "scene" / "out.txt").read_bytes() == out
    s = inc.load_stamp("s")
    keys = {k for _, k, _ in s["inputs"]}
    assert "data/manual/in.txt" in keys
    assert any(k.endswith("t.parquet") for k in keys)
    assert s["outputs"] == ["data/scene/out.txt"]
    assert set(s["code"]) == {"pipeline/step.py", "pipeline/helper.py", "pipeline/__init__.py"}


def test_input_edit_runs_again(repo):
    calls = []
    step = make_step(repo, calls)
    inc.run_step("s", "pipeline.step", step)
    (repo / "data" / "manual" / "in.txt").write_text("changed")
    assert inc.why_run("s", "pipeline.step") == "input changed: data/manual/in.txt"
    inc.run_step("s", "pipeline.step", step)
    assert len(calls) == 2
    assert (repo / "data" / "scene" / "out.txt").read_text().startswith("changed")


def test_same_bytes_newer_time_still_skips(repo):
    """Content is hashed inside the repo: a file rewritten with the same bytes does not make the step run."""
    calls = []
    step = make_step(repo, calls)
    inc.run_step("s", "pipeline.step", step)
    touch_later(repo / "data" / "manual" / "in.txt", "hello")
    inc.run_step("s", "pipeline.step", step)
    assert calls == [1]


def test_raw_files_compare_by_size_and_time(repo):
    calls = []
    step = make_step(repo, calls)
    inc.run_step("s", "pipeline.step", step)
    touch_later(repo / "data" / "raw" / "t.parquet")
    assert inc.why_run("s", "pipeline.step").startswith("input changed:")


def test_module_edit_runs_again(repo):
    calls = []
    step = make_step(repo, calls)
    inc.run_step("s", "pipeline.step", step)
    (repo / "pipeline" / "helper.py").write_text("K = 2\n")
    assert inc.why_run("s", "pipeline.step") == "code changed: pipeline/helper.py"
    inc.run_step("s", "pipeline.step", step)
    assert len(calls) == 2
    (repo / "pipeline" / "other.py").write_text("X = 3\n")   # not imported by the step
    inc.run_step("s", "pipeline.step", step)
    assert len(calls) == 2


def test_new_optional_input_runs_again(repo):
    """A file the step only checked for (and did not find) is recorded as missing; when it appears, the step runs."""
    calls = []
    step = make_step(repo, calls)
    inc.run_step("s", "pipeline.step", step)
    (repo / "data" / "manual" / "optional.txt").write_text("+")
    assert inc.why_run("s", "pipeline.step").startswith("input changed: data/manual/optional.txt")


def test_missing_output_and_force(repo):
    calls = []
    step = make_step(repo, calls)
    inc.run_step("s", "pipeline.step", step)
    (repo / "data" / "scene" / "out.txt").unlink()
    assert inc.why_run("s", "pipeline.step") == "output missing: data/scene/out.txt"
    inc.run_step("s", "pipeline.step", step)
    assert len(calls) == 2
    inc.FORCE = True
    inc.run_step("s", "pipeline.step", step)
    assert len(calls) == 3


def test_failed_run_leaves_no_record(repo):
    calls = []
    step = make_step(repo, calls)
    inc.run_step("s", "pipeline.step", step)

    def broken():
        raise RuntimeError("boom")
    inc.FORCE = True
    with pytest.raises(RuntimeError):
        inc.run_step("s", "pipeline.step", broken)
    inc.FORCE = False
    assert inc.why_run("s", "pipeline.step") == "no record of an earlier run"


def test_skipped_substep_counts_in_its_parent(repo):
    calls = []
    part = make_step(repo, calls)
    part.__module__ = "pipeline.step"

    def parent():
        inc.substep("p.part", part)
    inc.run_step("p", "pipeline.step", parent)
    inc.FORCE = False
    (repo / "data" / "scene" / ".stamps" / "p.json").unlink()
    inc.run_step("p", "pipeline.step", parent)   # the parent runs, the part is skipped
    assert calls == [1]
    s = inc.load_stamp("p")
    assert "data/manual/in.txt" in {k for _, k, _ in s["inputs"]}
    assert s["outputs"] == ["data/scene/out.txt"]


def test_disabled_just_calls(repo):
    inc.ENABLED = False
    calls = []
    step = make_step(repo, calls)
    inc.run_step("s", "pipeline.step", step)
    inc.run_step("s", "pipeline.step", step)
    assert calls == [1, 1]
    assert inc.load_stamp("s") is None


def test_real_steps_code_includes_config():
    """The real step modules import pipeline/config.py, so a config edit makes them run (population reads no setting)."""
    from pipeline.__main__ import INCREMENTAL, module_of
    for step in INCREMENTAL:
        files = set(inc.code_hashes(module_of(step)))
        assert f"{module_of(step).replace('.', '/')}.py" in files, step
        assert "pipeline/config.py" in files or step == "population", step


def test_duckdb_sql_reads_are_recorded(repo):
    duckdb = pytest.importorskip("duckdb")
    src = repo / "data" / "raw" / "t.parquet"

    def run():
        con = duckdb.connect()
        n = con.execute("SELECT count(*) FROM read_parquet(?)", [str(src)]).fetchone()[0]
        (repo / "data" / "scene" / "n.txt").write_text(str(n))
    inc.run_step("d", "pipeline.step", run)
    assert any(k.endswith("data/raw/t.parquet") for _, k, _ in inc.load_stamp("d")["inputs"])


def test_step_that_rewrites_what_it_read_can_skip(repo):
    """buildings reads its last output (to keep ids stable) and rewrites it: that file is its input as it left it."""
    out = repo / "data" / "scene" / "own.txt"
    out.write_text("0")
    calls = []

    def run():
        calls.append(1)
        out.write_text(str(int(out.read_text()) + 0))
    inc.run_step("r", "pipeline.step", run)
    inc.run_step("r", "pipeline.step", run)
    assert calls == [1]
    out.write_text("50")   # someone else changed it
    assert inc.why_run("r", "pipeline.step") == "input changed: data/scene/own.txt"


def test_carried_over_file_is_an_output(repo, monkeypatch):
    """A step that reads its own last output only to carry ids over does not run again when a later step rewrites it."""
    out = repo / "data" / "scene" / "joined.txt"
    monkeypatch.setitem(inc.CARRIED_OVER, "first", {"data/scene/joined.txt"})
    calls = []

    def first():
        calls.append(1)
        prev = out.read_text() if out.exists() else ""
        out.write_text("ids" + ("" if prev else ""))
    inc.run_step("first", "pipeline.step", first)

    def later():   # the step after it, rewriting what it read
        out.write_text(out.read_text() + "+first_built")
    inc.run_step("later", "pipeline.step", later)
    assert inc.why_run("first", "pipeline.step") is None
    assert inc.load_stamp("first")["outputs"] == ["data/scene/joined.txt"]
    out.unlink()
    assert inc.why_run("first", "pipeline.step") == "output missing: data/scene/joined.txt"


def test_a_later_steps_rewrite_is_not_an_input_change(repo):
    """vintages reads buildings_joined; extent, after it, rewrites that file. vintages stays skippable, extent does not
    when the file it read changes."""
    f = repo / "data" / "scene" / "joined.txt"
    f.write_text("buildings")
    runs = []

    def reader():   # vintages
        runs.append("reader")
        (repo / "data" / "scene" / "v.txt").write_text(f.read_text()[:9])

    def rewriter():   # extent
        runs.append("rewriter")
        f.write_text(f.read_text().split("+")[0] + "+first_built")
    inc.run_step("reader", "pipeline.step", reader)
    inc.run_step("rewriter", "pipeline.step", rewriter)
    inc.run_step("reader", "pipeline.step", reader)
    inc.run_step("rewriter", "pipeline.step", rewriter)
    assert runs == ["reader", "rewriter"]
    f.write_text("buildings v2")   # the upstream step changed it
    assert inc.why_run("reader", "pipeline.step") == "input changed: data/scene/joined.txt"
    assert inc.why_run("rewriter", "pipeline.step") == "input changed: data/scene/joined.txt"


def test_listing_a_folder_it_only_writes_is_not_an_input(repo):
    """export lists app/public/scene only to clear stale files from it; another step adding a file there is no change."""
    out = repo / "app" / "public" / "scene"
    out.mkdir(parents=True)

    def run():
        for p in out.iterdir():
            pass
        (out / "a.json").write_text((repo / "data" / "manual" / "in.txt").read_text())
    inc.run_step("e", "pipeline.step", run)
    (out / "other_x.json").write_text("{}")
    assert inc.why_run("e", "pipeline.step") is None


def test_a_cleared_folder_is_not_an_input_even_when_nothing_is_copied(repo, monkeypatch):
    """export's copy writes nothing when the bundle is unchanged; its listing of app/public/scene is still not an
    input, and a file shutil.copy2 writes there is recorded as its output."""
    import shutil
    out = repo / "app" / "public" / "scene"
    out.mkdir(parents=True)
    src = repo / "data" / "manual" / "in.txt"
    monkeypatch.setattr(inc, "CLEARED", {"e": {"app/public/scene"}})

    def run():
        for p in out.iterdir():
            p.stat()   # export checks each file there before deciding to copy or delete it
        if not (out / "in.txt").exists():
            shutil.copy2(src, out / "in.txt")
        (repo / "data" / "scene" / "manifest.json").write_text("{}")   # export writes its manifest every run
    inc.run_step("e", "pipeline.step", run)
    assert "app/public/scene/in.txt" in inc.load_stamp("e")["outputs"]
    (out / "other_x.json").write_text("{}")   # another step adds a layer
    monkeypatch.setattr(inc, "FORCE", True)   # a run that copies nothing and checks other_x.json
    inc.run_step("e", "pipeline.step", run, label="again")
    monkeypatch.setattr(inc, "FORCE", False)
    (out / "other_x.json").unlink()
    (out / "other_y.json").write_text("{}")
    assert inc.why_run("e", "pipeline.step") is None


def test_a_step_reading_a_later_steps_output_settles_in_two_runs(repo):
    """land (A) reads export's (B) buildings bundle, and runs before it. After B's input changes, the first pass runs
    B, the second runs A again (B's output changed) and B's part that reads A, and the third skips everything."""
    src = repo / "data" / "manual" / "in.txt"
    bundle, trees = repo / "data" / "scene" / "bundle.txt", repo / "data" / "scene" / "trees.txt"
    bundle.write_text("old")
    runs = []

    def land():
        runs.append("land")
        trees.write_text("trees on " + bundle.read_text())

    def export():
        runs.append("export")
        bundle.write_text(src.read_text())
        (repo / "data" / "scene" / "copy.txt").write_text(trees.read_text())

    def all_():
        inc.run_step("land", "pipeline.step", land)
        inc.run_step("export", "pipeline.step", export)
    for _ in range(3):
        all_()
    runs.clear()
    src.write_text("v2")
    all_()
    assert runs == ["export"]   # land drew from the old bundle
    runs.clear()
    all_()
    assert runs == ["land", "export"]
    runs.clear()
    all_()
    assert runs == []
    assert (repo / "data" / "scene" / "copy.txt").read_text() == "trees on v2"


def test_the_first_gettempdir_inside_a_step_does_not_deadlock(repo, monkeypatch):
    """tempfile.gettempdir() opens a test file under a lock; when its first call comes from key_of inside a step, the
    audit hook must not call it again (that waited forever in `pipeline all`)."""
    import tempfile
    import threading
    monkeypatch.setattr(tempfile, "tempdir", None)   # as in a process that has not asked yet
    monkeypatch.setattr(inc, "_IGNORED", None)
    done = threading.Event()

    def run():
        text = (repo / "data" / "manual" / "in.txt").read_text()   # a read recorded, so a write looks for it
        tempfile.gettempdir()   # a library's first call: opens a test file under tempfile's lock
        (repo / "data" / "scene" / "out.txt").write_text(text)
    t = threading.Thread(target=lambda: (inc.run_step("t", "pipeline.step", run), done.set()), daemon=True)
    t.start()
    assert done.wait(60), "run_step deadlocked in tempfile.gettempdir"


def _outputs_step(root):
    def run():
        (root / "data" / "scene" / "out.txt").write_text((root / "data" / "manual" / "in.txt").read_text())
    return run


def test_overwritten_output_runs_again(repo):
    calls = []
    inc.run_step("s", "pipeline.step", make_step(repo, calls))
    assert inc.why_run("s", "pipeline.step") is None
    touch_later(repo / "data" / "scene" / "out.txt", "someone else's file")
    assert inc.why_run("s", "pipeline.step") == "output changed: data/scene/out.txt"
    inc.run_step("s", "pipeline.step", make_step(repo, calls))
    assert len(calls) == 2
    assert inc.why_run("s", "pipeline.step") is None


def test_untouched_output_skips(repo):
    calls = []
    inc.run_step("s", "pipeline.step", make_step(repo, calls))
    inc.run_step("s", "pipeline.step", make_step(repo, calls))
    assert len(calls) == 1
    assert "output_fps" in inc.load_stamp("s")


def test_same_bytes_rewritten_output_still_skips(repo):
    calls = []
    inc.run_step("s", "pipeline.step", make_step(repo, calls))
    f = repo / "data" / "scene" / "out.txt"
    touch_later(f, f.read_text())
    assert inc.why_run("s", "pipeline.step") is None


def test_legacy_stamp_is_trusted_once_then_fingerprinted(repo):
    calls = []
    step = make_step(repo, calls)
    inc.run_step("s", "pipeline.step", step)
    s = inc.load_stamp("s")
    del s["output_fps"]
    inc.stamp_path("s").write_text(json.dumps(s))
    assert inc.why_run("s", "pipeline.step") is None          # no forced rebuild
    inc.run_step("s", "pipeline.step", step)                  # skips, and records the fingerprints
    assert len(calls) == 1
    assert set(inc.load_stamp("s")["output_fps"]) == {"data/scene/out.txt"}
    touch_later(repo / "data" / "scene" / "out.txt", "replaced")
    assert inc.why_run("s", "pipeline.step") == "output changed: data/scene/out.txt"


def test_output_rewritten_by_a_later_step_does_not_loop(repo):
    """first writes joined.txt; second reads and rewrites it. Neither runs again, however often the chain repeats."""
    f = repo / "data" / "scene" / "joined.txt"
    runs = []

    def first():
        runs.append("first")
        f.write_text("ids")

    def second():
        runs.append("second")
        f.write_text(f.read_text().split("+")[0] + "+extra")
    for _ in range(3):
        inc.run_step("first", "pipeline.step", first)
        inc.run_step("second", "pipeline.step", second)
    assert runs == ["first", "second"]
    f.write_text("replaced from outside")   # not by a recorded rewrite
    assert inc.why_run("first", "pipeline.step") == "output changed: data/scene/joined.txt"

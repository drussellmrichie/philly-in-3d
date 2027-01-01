"""The build inputs: one archive of what was measured once from surveys and photos (docs/build.md lists the files).

`pipeline fetch --only build_inputs` downloads the archive named in build_inputs.json, checks it, and unpacks it into
data/raw and data/scene. PIPELINE_BUILD_INPUTS names a copy already on this computer.

The tables that are keyed by building use the row numbers of the City's outlines on the day they were made
(`build_inputs_bins.parquet` says which building each was); `pipeline buildings` renumbers them for the outlines you have,
and writes that numbering to the same file, so an archive unpacked over an older build is renumbered too.
"""
from __future__ import annotations

import json
import os
import tarfile
from pathlib import Path

from .paths import DATA, RAW, SCENE

SPEC = Path(__file__).with_name("build_inputs.json")
MARK = RAW / "build_inputs.sha256"
BINS = SCENE / "build_inputs_bins.parquet"   # fid, bin: the numbering of the archive's tables


def fetch(download, sha256, force: bool = False) -> None:
    spec = json.loads(SPEC.read_text(encoding="utf-8"))
    if not force and MARK.exists() and MARK.read_text().strip() == spec["sha256"]:
        print("build_inputs: cached")
        return
    here = os.environ.get("PIPELINE_BUILD_INPUTS")
    path = Path(here) if here else RAW / "build_inputs.tar"
    if not here:
        print(f"build_inputs: downloading {spec['bytes'] / 1e6:.0f} MB")
        download(spec["url"], path)
    if sha256(path) != spec["sha256"]:
        raise SystemExit(f"build_inputs: {path} is not the file expected (its SHA-256 differs); delete it and fetch again")
    folders = {"raw": RAW, "scene": SCENE}
    with tarfile.open(path) as t:
        for member in t.getmembers():
            top, _, name = member.name.partition("/")
            if not member.isfile() or top not in folders or ".." in Path(name).parts:
                continue
            dest = folders[top] / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            with t.extractfile(member) as src, dest.open("wb") as out:
                while chunk := src.read(1 << 20):
                    out.write(chunk)
    MARK.write_text(spec["sha256"])
    if not here:
        path.unlink()
    print(f"build_inputs: unpacked into {DATA}")

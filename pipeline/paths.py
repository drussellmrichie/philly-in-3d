"""Repository paths. Everything is relative to the repo root so it works on Windows and Linux."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"
DATA = ROOT / "data"


def _shared_raw() -> Path:
    """Where downloads are cached. PIPELINE_RAW_DIR overrides. In a git worktree (`.git` is a file that points into the
    main checkout's .git/worktrees/), the main checkout's data/raw is used when it exists, so that downloads are made
    once and outlive the worktree."""
    env = os.environ.get("PIPELINE_RAW_DIR")
    if env:
        return Path(env)
    git = ROOT / ".git"
    if git.is_file():
        line = git.read_text().strip()
        if line.startswith("gitdir:"):
            gitdir = Path(line.split(":", 1)[1].strip())
            if gitdir.parent.name == "worktrees":
                main_raw = gitdir.parent.parent.parent / "data" / "raw"
                if main_raw.is_dir():
                    return main_raw
    return DATA / "raw"


RAW = _shared_raw()
MANUAL = DATA / "manual"
SCENE = DATA / "scene"
SAMPLE = DATA / "sample"
REPORTS = ROOT / "reports"
DOCS = ROOT / "docs"

for _p in (RAW, MANUAL, SCENE, REPORTS):
    _p.mkdir(parents=True, exist_ok=True)

"""Tests that read the downloads or a built scene are skipped where those aren't on this computer (docs/build.md)."""
import pytest

from pipeline.paths import RAW, SCENE

DATA = [str(p).replace("\\", "/") for p in (RAW, SCENE)]


@pytest.hookimpl(wrapper=True)
def pytest_runtest_call(item):
    try:
        return (yield)
    except Exception as e:  # noqa: BLE001
        said = str(e).replace("\\\\", "/").replace("\\", "/")
        if type(e).__name__ in ("FileNotFoundError", "DataSourceError", "RasterioIOError", "IOException") and any(p in said for p in DATA):
            pytest.skip(f"needs the data: {said[:120]}")
        raise

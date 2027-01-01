"""The app's structure sizes (app/src/scene/elevated.ts) mirror pipeline/config.py STRUCTURE and its rules."""
import re
from pathlib import Path

from pipeline import config

TS = Path(__file__).resolve().parents[1] / "app" / "src" / "scene" / "elevated.ts"


def _ts() -> str:
    return TS.read_text(encoding="utf-8")


def test_structure_table_matches_config():
    src = _ts()
    for name, sizes in config.STRUCTURE.items():
        m = re.search(rf"^\s*{name}: \{{([^}}]*)\}},", src, re.M)
        assert m, f"elevated.ts STRUCTURE has no {name}"
        got = {k: float(v) for k, v in re.findall(r"(\w+): ([\d.]+)", m.group(1))}
        assert got == {k: float(v) for k, v in sizes.items()}, name
    assert len(re.findall(r"^\s*(viaduct|steel|yard|el|expressway|ramp|bridge|street|footbridge): \{", src, re.M)) == len(config.STRUCTURE)


def test_rules_match_config():
    src = _ts()
    for ts_name, value in [("RAISED_M", config.STRUCTURE_RAISED_M), ("RAISED_MIN_RUN_M", config.STRUCTURE_RAISED_MIN_RUN_M),
                           ("SOLID_BELOW_M", config.STRUCTURE_SOLID_BELOW_M), ("SUPPORT_ZOOM", config.STRUCTURE_SUPPORT_ZOOM),
                           ("SOLID_BURY_M", config.STRUCTURE_SOLID_BURY_M), ("SOLID_PIECE_M", config.STRUCTURE_SOLID_PIECE_M),
                           ("SOLID_ACROSS_M", config.STRUCTURE_SOLID_ACROSS_M), ("SOLID_MIN_W_M", config.STRUCTURE_SOLID_MIN_W_M),
                           ("BRIDGE_MARGIN_M", config.STRUCTURE_BRIDGE_PIER_MARGIN_M),
                           ("STREET_RAISED_M", config.STRUCTURE_STREET_RAISED_M),
                           ("PARAPET_H_M", config.STRUCTURE_PARAPET_M[0]), ("PARAPET_W_M", config.STRUCTURE_PARAPET_M[1]),
                           ("RAILING_H_M", config.STRUCTURE_RAILING_M[0]), ("RAILING_W_M", config.STRUCTURE_RAILING_M[1]),
                           ("STRUCTURE_SHIFT_FRAC", config.STRUCTURE_SHIFT_FRAC), ("STRUCTURE_SHIFT_STEP_M", config.STRUCTURE_SHIFT_STEP_M),
                           ("CLASH_BELOW_M", config.STRUCTURE_CLASH_BELOW_M), ("CLASH_ABOVE_M", config.STRUCTURE_CLASH_ABOVE_M)]:
        m = re.search(rf"\b{ts_name} = ([\d.]+)", src)
        assert m and float(m.group(1)) == value, ts_name


def test_rail_river_matches_config():
    m = re.search(r"export const RAIL_RIVER = \{([^}]*)\};", _ts())
    assert m, "elevated.ts has no RAIL_RIVER"
    got = {k: float(v) for k, v in re.findall(r"(\w+): ([\d.]+)", m.group(1))}
    assert got == {k: float(v) for k, v in config.RAIL_RIVER.items()}

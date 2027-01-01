"""The scene has one sun (DESIGN.md 10.4): the relief (pipeline) and the app's light and shadows must agree."""
import re
from pathlib import Path

from pipeline import config

PALETTE = Path(__file__).resolve().parents[1] / "app" / "src" / "scene" / "palette.ts"


def test_sun_matches_app():
    text = PALETTE.read_text(encoding="utf-8")
    az = float(re.search(r"SUN_AZIMUTH_DEG = ([\d.]+)", text).group(1))
    alt = float(re.search(r"SUN_ALTITUDE_DEG = ([\d.]+)", text).group(1))
    assert (az, alt) == (config.SUN_AZIMUTH_DEG, config.SUN_ALTITUDE_DEG)

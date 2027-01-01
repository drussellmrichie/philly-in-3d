"""The population the page shows while its clock is on today (DESIGN.md section 2, rule 4).

Reads content/population.csv (the City's census counts, each with its source), writes data/scene/population.json:
  {"anchors": [{"year", "value", "regime", "secondary"}], "note"}
The page shows the latest anchor ("2020 census") (app/src/population.ts).
Rows marked needs_check never reach the screen.
"""
from __future__ import annotations

import json

import pandas as pd

from .paths import CONTENT, SCENE

CSV = CONTENT / "population.csv"
OUT = SCENE / "population.json"


def load() -> pd.DataFrame:
    df = pd.read_csv(CSV)
    df["year"] = df.year.astype(int)
    df["value"] = df.value.astype(int)
    df["unverified"] = df.note.astype("string").fillna("").str.contains("needs_check")
    return df.sort_values(["year", "scope"]).reset_index(drop=True)


def display_anchors(df: pd.DataFrame) -> pd.DataFrame:
    """The city's census counts the page may show, verified rows only."""
    c = df[(df.scope == "city") & (df.basis == "census") & ~df.unverified]
    return pd.DataFrame({"year": c.year.values, "value": c.value.values, "regime": "census", "secondary": None})


def run() -> None:
    anchors = display_anchors(load())
    if anchors.empty:
        raise SystemExit("population.csv: no verified city census row")
    out = {"anchors": [{"year": int(r.year), "value": int(r.value), "regime": r.regime, "secondary": None}
                       for r in anchors.itertuples()],
           "note": "The City of Philadelphia's census count (content/population.csv)."}
    OUT.write_text(json.dumps(out))
    print(f"wrote {OUT}: {len(anchors)} census counts, latest {int(anchors.year.iloc[-1])}")

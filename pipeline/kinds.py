"""Map OPA category/building descriptions to a small set of rendering kinds.

Kinds (keep in sync with app/src/scene/palette.ts):
  0 unknown, 1 row, 2 detached, 3 apartment, 4 commercial, 5 industrial, 6 institutional, 7 tower, 8 ghost
"""
from __future__ import annotations

import re

KIND_IDS = {
    "unknown": 0, "row": 1, "detached": 2, "apartment": 3, "commercial": 4,
    "industrial": 5, "institutional": 6, "tower": 7, "ghost": 8,
}
KIND_NAMES = {v: k for k, v in KIND_IDS.items()}

# Ordered rules: first match wins. Patterns are matched against
# f"{category_code_description} | {building_code_description}" upper-cased.
_RULES: list[tuple[str, str]] = [
    (r"\bVACANT\b", "unknown"),
    (r"\b(SCH|SCHOOL|CHURCH|HOSP|HOSPITAL|UNIV|COLLEGE|LIBRARY|MUSEUM|GOV|MUNICIPAL|FIRE|POLICE|RELIG|CEMETERY|PUBLIC)\b", "institutional"),
    (r"\b(IND|INDUSTRIAL|WAREHOUSE|WHSE|MFG|MANUFACTUR|FACTORY|PLANT|UTILITY|RAILROAD|TERMINAL|PIER)\b", "industrial"),
    (r"\b(APT|APARTMENT|APTS|CONDO|HI RISE|HI-RISE|HIGH RISE|MULTI FAMILY)\b", "apartment"),
    (r"\b(ROW|TWIN|SEMI|S/D|SEMI/DET)\b", "row"),
    (r"\b(DET|DETACHED|SINGLE FAMILY|BUNGALOW|RANCH)\b", "detached"),
    (r"\b(COMM|COMMERCIAL|OFFICE|STORE|RETAIL|HOTEL|MOTEL|GARAGE|PARKING|BANK|REST|RESTAURANT|THEATER|MIXED USE)\b", "commercial"),
]
_COMPILED = [(re.compile(p), k) for p, k in _RULES]


def kind_for(category_desc: str | None, building_desc: str | None) -> str:
    text = f"{category_desc or ''} | {building_desc or ''}".upper()
    for rx, k in _COMPILED:
        if rx.search(text):
            return k
    return "unknown"

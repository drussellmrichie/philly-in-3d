"""Credits card content generated from docs/sources.md (the page's sources link and the methodology page).

Each `##` section of sources.md becomes a credits group; its heading loses any parenthetical. A section whose heading
says "not on screen" or "left off the credits" (sources read only by reports and tools, or not credited) is left out. Each source in a section becomes one
short line (the same lines make the Sources section of the methodology page, `write_methodology`):

- Table rows: the first cell. Rows that point back to another section ("see Geodata", "see Dates", "see Landmarks")
  are skipped, since that source is already credited. A credit the license asks for (`credit "..."` in the last cell) is added in parentheses.
- Bullets: each bullet, except those still marked `needs_check` (not used on screen).
- A row or bullet that says "left off the credits" (a date from before 2026 that changes nothing drawn today) is left out.
- A row or bullet whose source itself is marked `needs_check` (a lead, not a source yet) is left out.
- Plain paragraphs count only in sections with no table and no bullets (Software).

A line is the text up to the end of its first emphasised or quoted name (`**...**`, `*...*`, "..."), with a short
"Label: " prefix dropped, cut at CREDIT_MAX_CHARS on the card only (the methodology page gives it whole, `parse(md, cut=False)`),
and without a parenthetical the name leaves open; with no such name, the text without parentheticals, one line
per `;`-separated part. The full list, with licenses, stays in docs/sources.md.

Some sections share one group on the card (`CREDIT_GROUP_FOLD`): the illustrative-detail sections (DESIGN.md section 2
rule 8) are one group, and the elevated railways' sources join Dates; both keep the card within its four
columns.

A few sections are a single line on the card (`CREDIT_CARD_SUMMARY`): "<label>: N sources (methodology)", in the
card group named; the card's footer points to the methodology page for the full list. A section whose license cells
ask for a credit line (`credit "..."`) cannot be summarised: its credit must be on the card word for word. A line the
card already shows (word for word, after trimming) is not shown again; its first place in card order stays. The
methodology page keeps every section whole.
"""
from __future__ import annotations

import html
import json
import re
from pathlib import Path

from .paths import ROOT

SOURCES_MD = ROOT / "docs" / "sources.md"
METHOD_PAGE = ROOT / "app" / "public" / "methodology.html"
METHOD_KEY = "sources"
_METHOD_BLOCK = re.compile(rf"(<!--AUTOGEN:{METHOD_KEY}-->\n).*?(<!--/AUTOGEN:{METHOD_KEY}-->)", re.S)
CREDIT_MAX_CHARS = 90
# Who made it : a person, no organisation, with the methodology page beside it.
CREDIT_MADE_BY = "Made by Russell Richie"
CREDIT_METHOD = "methodology.html"
# card group -> the sources.md section headings (parentheticals dropped) folded into it, in this order
CREDIT_GROUP_FOLD = {"Illustrative detail": ["Look", "Building surfaces", "Illustrative traffic"],
                     "Dates": ["Dates", "Elevated railways"]}
# sources.md section heading (parentheticals dropped) -> (card group it joins, its one line; {n} is its source count)
# Some sections are summarised so the card keeps within its four columns (smoke's creditsFit); none of them carries
# a credit line its license asks for (card_groups refuses one that does).
CREDIT_CARD_SUMMARY = {"Raised rail": ("Landmarks", "Steel rail viaducts: {n} sources (methodology)"),
                       # drawn only in close views (zoom 16.5 and up) or near the camera at street scale; the two
                       # share one line (the card shows a repeated line once)
                       "Road markings": ("Illustrative detail", "Road markings and parked cars: sources in the methodology"),
                       "Parked cars": ("Illustrative detail", "Road markings and parked cars: sources in the methodology"),
                       "Street layout and parking": ("Street layout and parking",
                                                     "Street widths, curbs, and legal parking: {n} sources (methodology)")}

_EMPH = re.compile(r'\*\*(.+?)\*\*|\*(.+?)\*|"(.+?)"|“(.+?)”')
_LICENSE_CREDIT = re.compile(r'credit\s+["“](.+?)["”]')


def _clean(s: str, cut: bool = True) -> str:
    s = re.sub(r"`([^`]*)`", r"\1", s).replace("**", "").replace("*", "")
    s = re.sub(r"\s+", " ", s).strip().rstrip(".,;:").strip()
    if cut and len(s) > CREDIT_MAX_CHARS:
        s = s[: s.rfind(" ", 0, CREDIT_MAX_CHARS - 1)].rstrip(",;: ") + "…"
    return s


def _close(s: str) -> str:
    """The text without a parenthetical it opens and never closes ("Reuters (via Hydrocarbon Processing" -> "Reuters")."""
    open_at: list[int] = []
    for i, ch in enumerate(s):
        if ch == "(":
            open_at.append(i)
        elif ch == ")" and open_at:
            open_at.pop()
    return s[: open_at[0]] if open_at else s


# a parenthetical that says where a file is or when a page was read, not what the source is
_WORKING = re.compile(r"\s*\((?=[^()]*(?:\.(?:py|ts|md|json|csv|yaml|geojson|parquet)\b|\bqueried\b|\bread 20\d\d-))[^()]*(?:\([^()]*\)[^()]*)*\)")


def credit_lines(text: str, cut: bool = True) -> list[str]:
    """The credit lines for one source entry (usually one; several for a `;`-separated list without names)."""
    m = _EMPH.search(text)
    if m:
        head = text[: m.end()]
        pre = text[: m.start()]
        if ":" in pre and len(pre.split(":")[0]) < 30:   # "Primary reference: *Title*" -> "Title"
            head = head[pre.index(":") + 1:]
        return [_clean(_close(head) if cut else _WORKING.sub("", _close(head)), cut)]
    plain = re.sub(r"\s*\([^)]*\)", "", text)
    return [c for c in (_clean(p, cut=False) for p in plain.split(";")) if c]


def _heading(line: str) -> str:
    h = re.sub(r"\(.*?\)", "", line.lstrip("#")).strip()
    return re.sub(r"\s+", " ", h)


def _cells(row: str) -> list[str]:
    r"""A table row's cells; a pipe escaped as `\|` stays inside its cell."""
    return [c.strip().replace(r"\|", "|") for c in re.split(r"(?<!\\)\|", row.strip().strip("|"))]


def parse(md: str, cut: bool = True) -> list[dict]:
    """[{heading, items}] in the order of docs/sources.md, sections with no credits left out. `cut`: long lines are
    shortened for the card; the methodology page has room for them whole."""
    sections: list[dict] = []
    cur = None
    for line in md.splitlines():
        if line.startswith("## "):
            cur = {"heading": _heading(line), "rows": [], "bullets": [], "paras": []}
            if not any(m in line.lower() for m in ("not on screen", "left off the credits")):
                sections.append(cur)
        elif cur is None or not line.strip():
            continue
        elif line.lstrip().startswith("|"):
            cur["rows"].append(line)
        elif line.lstrip().startswith("- "):
            cur["bullets"].append(line.lstrip()[2:])
        else:
            cur["paras"].append(line.strip())
    out = []
    for s in sections:
        items: list[str] = []
        rows = [r for r in s["rows"] if not re.fullmatch(r"[\s|:-]+", r)]
        for r in rows[1:] if rows else []:   # first row is the header
            cells = _cells(r)
            if any(re.search(r"see (Geodata|Dates|Landmarks)", c) for c in cells):
                continue
            if "needs_check" in cells[0] or "left off the credits" in r.lower():
                continue
            lines = credit_lines(cells[0], cut)
            lic = _LICENSE_CREDIT.search(cells[-1])
            if lic and lines:
                lines[-1] = f"{lines[-1]} ({lic.group(1)})"
            items += lines
        for b in s["bullets"]:
            if "needs_check" not in b and "left off the credits" not in b.lower():
                items += credit_lines(b, cut)
        if not s["rows"] and not s["bullets"]:
            for p in s["paras"]:
                items += credit_lines(p, cut) if _EMPH.search(p) else [_clean(re.sub(r"\s*\([^)]*\)", "", p), cut=False)]
        seen: set[str] = set()
        items = [i for i in items if not (i in seen or seen.add(i))]
        if items:
            out.append({"heading": s["heading"], "items": items})
    return fold(out)


def fold(groups: list[dict]) -> list[dict]:
    """Merge the groups named in CREDIT_GROUP_FOLD into one, placed where the first of them stood; duplicates dropped."""
    member = {h: g for g, hs in CREDIT_GROUP_FOLD.items() for h in hs}
    out: list[dict] = []
    folded: dict[str, dict] = {}
    for grp in groups:
        name = member.get(grp["heading"])
        if name is None:
            out.append(grp)
            continue
        if name not in folded:
            folded[name] = {"heading": name, "items": []}
            out.append(folded[name])
        folded[name]["items"] += [i for i in grp["items"] if i not in folded[name]["items"]]
    return out


def _section_text(md: str, heading: str) -> str:
    """The raw text of the sources.md section with this heading (parentheticals dropped), or ''."""
    for part in re.split(r"^(?=## )", md, flags=re.M):
        if part.startswith("## ") and _heading(part.splitlines()[0]) == heading:
            return part
    return ""


def card_groups(groups: list[dict], md: str) -> list[dict]:
    """The card's groups: `parse` output with each CREDIT_CARD_SUMMARY section cut to one line in its target group,
    and each line shown once (its first place in card order). Raises if a summarised section carries a credit line its
    license asks for."""
    out = [dict(g, items=list(g["items"])) for g in groups]
    for heading, (target, line) in CREDIT_CARD_SUMMARY.items():
        src = next((g for g in out if g["heading"] == heading), None)
        if src is None:
            continue
        if _LICENSE_CREDIT.search(_section_text(md, heading)):
            raise ValueError(f"credits: {heading} carries a required credit line; it cannot be summarised on the card")
        out.remove(src)
        text = line.format(n=len(src["items"]))
        dest = next((g for g in out if g["heading"] == target), None)
        if dest is None:
            out.append({"heading": target, "items": [text]})
        else:
            dest["items"].append(text)
    # a line the card already shows (the OSM credit in three sections) is shown once, where it first appears
    seen: set[str] = set()
    for g in out:
        g["items"] = [i for i in g["items"] if not (i.strip() in seen or seen.add(i.strip()))]
    return [g for g in out if g["items"]]


def write(path: Path) -> list[dict]:
    """credits.json for the card (summaries applied); returns the groups with every line whole, for the methodology page."""
    md = SOURCES_MD.read_text(encoding="utf-8")
    groups = parse(md)
    path.write_text(json.dumps({"title": "Sources", "groups": card_groups(groups, md),
                                "made_by": CREDIT_MADE_BY, "method": CREDIT_METHOD,
                                "footer": "Full list with licenses: the methodology page"}), encoding="utf-8")
    return parse(md, cut=False)


def methodology_html(groups: list[dict]) -> str:
    """The methodology page's Sources section: every source, its line whole, under the card's group headings."""
    e = html.escape
    out = ["<p>The sources behind what you see, by subject. Where a license asks for a "
           "credit line, it follows the source in parentheses. OpenStreetMap data is available under the Open Database "
           "License (<a href=\"https://www.openstreetmap.org/copyright\">openstreetmap.org/copyright</a>).</p>"]
    for g in groups:
        block = f"<h3>{e(g['heading'])}</h3>\n<ul>\n" + "\n".join(f"  <li>{e(i)}</li>" for i in g["items"]) + "\n</ul>"
        out.append(block)
    return "\n".join(out)


def write_methodology(groups: list[dict], page: Path = METHOD_PAGE) -> bool:
    """Fill the page's <!--AUTOGEN:sources--> block; False (and nothing written) if the page has no such block."""
    text = page.read_text(encoding="utf-8")
    if not _METHOD_BLOCK.search(text):
        print(f"credits: {page.name} has no AUTOGEN:{METHOD_KEY} block; not written")
        return False
    new = _METHOD_BLOCK.sub(lambda m: m.group(1) + methodology_html(groups) + "\n" + m.group(2), text)
    if new != text:
        page.write_text(new, encoding="utf-8", newline="")
    return True

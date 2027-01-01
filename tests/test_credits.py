"""Credits card lines from docs/sources.md (pipeline/credits.py)."""
from pipeline.credits import SOURCES_MD, credit_lines, parse

MD = """# Sources

Intro paragraph, not a credit.

## Geodata (fetched by `uv run pipeline fetch`)

| Source | Used for | License |
|---|---|---|
| City of Philadelphia, **Building Footprints** (`LI`), 546k polygons | Buildings | Public |
| **OpenStreetMap** ways 1 and 2 | Two footprints | ODbL 1.0: credit "© OpenStreetMap contributors"; a derivative |

## Landmarks

| Source | Used for | License |
|---|---|---|
| City of Philadelphia, **Building Footprints** (see Geodata) | Heights | as above |
| ASCE, *Historic Civil Engineering Landmark* | Height | Cited |

## Population

- Campbell Gibson, *Population of Cities* (1998). City counts.
- 2010 Census via the Inquirer, 10 March 2011; 2020 Census via Wikipedia (pointer; replace)
- Pre-1790 estimates: placeholders flagged `needs_check`; replace with *Nash*

## Dates

Primary reference: *The Encyclopedia of Greater Philadelphia* (Rutgers). Others: PennDOT.

## Software

deck.gl (MIT), Vite (MIT), ffmpeg (LGPL/GPL).
"""


def test_parse_groups_and_lines():
    g = {s["heading"]: s["items"] for s in parse(MD)}
    assert list(g) == ["Geodata", "Landmarks", "Population", "Dates", "Software"]
    assert g["Geodata"] == ["City of Philadelphia, Building Footprints", "OpenStreetMap (© OpenStreetMap contributors)"]
    assert g["Landmarks"] == ["ASCE, Historic Civil Engineering Landmark"]   # the "see Geodata" row is skipped
    assert g["Population"] == ["Campbell Gibson, Population of Cities", "2010 Census via the Inquirer, 10 March 2011",
                               "2020 Census via Wikipedia"]                    # needs_check bullet left out
    assert g["Dates"] == ["The Encyclopedia of Greater Philadelphia"]
    assert g["Software"] == ["deck.gl, Vite, ffmpeg"]


def test_long_titles_are_cut():
    line = credit_lines('A. Author, "' + "word " * 40 + '"')[0]
    assert len(line) <= 90 and line.endswith("…")


def test_methodology_lines_are_whole_and_readable():
    groups = parse(SOURCES_MD.read_text(encoding="utf-8"), cut=False)
    items = [i for g in groups for i in g["items"]]
    assert not [i for i in items if "…" in i]
    assert not [i for i in items if i.count("(") != i.count(")") or i.count('"') % 2]   # nothing opened and left open
    assert not [i for i in items if "needs_check" in i or "_" in i]                    # no working notes or field names
    assert credit_lines('Reuters (via *Hydrocarbon Processing*), "Refinery"') == ["Reuters"]
    assert credit_lines("PennDOT, bridges (queried 2026-12-10, tools/x.py fetch); *Title*", cut=False) == ["PennDOT, bridges; Title"]


def test_sources_of_past_dates_only_are_left_off():
    md = ("## Dates\n\n- *A*: x.\n- *B*: y. Left off the credits (dates only).\n\n## Population\n\n- *C*, 2020.\n\n"
          "## Traffic\n\n| Source | Used |\n|---|---|\n| *D* | Left off the credits (dates only). z |\n| *E* | w |\n")
    g = parse(md)
    assert [(x["heading"], x["items"]) for x in g] == [
        ("Dates", ["A"]), ("Population", ["C"]), ("Traffic", ["E"])]
    from pipeline.credits import methodology_html
    assert "<h3>Population</h3>" in methodology_html(g)
    real = " ".join(i for x in parse(SOURCES_MD.read_text(encoding="utf-8"), cut=False) for i in x["items"])
    for gone in ("Fitch", "Trolley Beginnings", "AARoads", "Penn Treaty", "Pavonia", "Bridgeport Chronicle", "Hopkins", "Bromley",
                 "Smedley", "Hexamer", "Barnes, map", "Direct Tax", "Free Library of Philadelphia, Map Collection"):
        assert gone not in real
    for kept in ("Sanborn", "Historic Streams", "T-sheets", "Philadelphia's Rapid Transit"):
        assert kept in real


def test_real_sources_file_parses():
    groups = parse(SOURCES_MD.read_text(encoding="utf-8"))
    items = [i for g in groups for i in g["items"]]
    assert len(groups) >= 5 and len(items) >= 20
    assert any("OpenStreetMap contributors" in i for i in items)   # ODbL attribution must be on the card


def test_section_not_on_screen_is_left_out():
    from pipeline.credits import parse
    md = ("## Geodata\n\n| Source | Used |\n|---|---|\n| **A** | x |\n\n"
          "## Checks (not on screen: reports only)\n\n| Source | Used |\n|---|---|\n| **B** | y |\n")
    groups = parse(md)
    assert [g["heading"] for g in groups] == ["Geodata"]
    assert groups[0]["items"] == ["A"]


def test_illustrative_sections_fold_into_one_group():
    md = ("## Geodata\n\n- **A**\n\n## Look (rule 8)\n\n- **B**\n\n## Building surfaces\n\n- **C**\n- **B**\n\n"
          "## Illustrative traffic\n\n- **D**\n\n## Software\n\ndeck.gl (MIT).\n")
    g = parse(md)
    assert [s["heading"] for s in g] == ["Geodata", "Illustrative detail", "Software"]
    assert g[1]["items"] == ["B", "C", "D"]


def test_card_names_its_maker_and_no_organisation(tmp_path):
    import json
    from pipeline.credits import write
    out = tmp_path / "credits.json"
    write(out)
    card = json.loads(out.read_text(encoding="utf-8"))
    assert card["made_by"] == "Made by Russell Richie"
    assert card["method"] == "methodology.html"
    assert card["footer"] == "Full list with licenses: the methodology page"   # no repository path on screen


def test_methodology_sources_carry_every_credit_line_and_no_repo_path(tmp_path):
    import html
    import re
    from pipeline.credits import SOURCES_MD, methodology_html, parse, write_methodology
    groups = parse(SOURCES_MD.read_text(encoding="utf-8"), cut=False)
    page = tmp_path / "m.html"
    page.write_text("<h2>Sources</h2>\n<!--AUTOGEN:sources-->\n<!--/AUTOGEN:sources-->\n", encoding="utf-8")
    assert write_methodology(groups, page)
    once = page.read_text(encoding="utf-8")
    assert write_methodology(groups, page) and page.read_text(encoding="utf-8") == once   # re-running changes nothing
    for g in groups:
        for item in g["items"]:
            assert f"<li>{html.escape(item)}</li>" in once
    assert "© OpenStreetMap contributors" in once
    assert "Free Library of Philadelphia, Map Collection" not in once   # credited only where used (config.ATLAS_DATES)
    assert not re.search(r"\b[\w/]+\.(md|py|yaml|json|parquet|geojson)\b", methodology_html(groups))


def test_summarised_section_is_one_card_line_and_stays_whole_in_the_methodology(monkeypatch):
    from pipeline import credits
    md = ("## Landmarks\n\n- **A**\n\n## Raised rail (prototype)\n\n| Source | Used | License |\n|---|---|---|\n"
          "| **B** | x | Public domain |\n| **C** | y | Public domain |\n\n## Software\n\ndeck.gl (MIT).\n")
    full = credits.parse(md)
    assert [g["heading"] for g in full] == ["Landmarks", "Raised rail", "Software"]
    card = credits.card_groups(full, md)
    assert [g["heading"] for g in card] == ["Landmarks", "Software"]
    assert card[0]["items"] == ["A", "Steel rail viaducts: 2 sources (methodology)"]
    assert full[1]["items"] == ["B", "C"]   # the full list is untouched, for the methodology page


def test_required_credit_line_is_never_summarised():
    import pytest
    from pipeline import credits
    md = ("## Raised rail\n\n| Source | Used | License |\n|---|---|---|\n"
          '| **B** | x | CC BY: credit "Someone" |\n')
    with pytest.raises(ValueError):
        credits.card_groups(credits.parse(md), md)


def test_real_card_keeps_required_credits_word_for_word(tmp_path):
    import json
    from pipeline.credits import write
    out = tmp_path / "credits.json"
    write(out)
    items = [i for g in json.loads(out.read_text(encoding="utf-8"))["groups"] for i in g["items"]]
    assert any("© OpenStreetMap contributors" in i for i in items)
    assert not any("Free Library of Philadelphia, Map Collection" in i for i in items)   # credited only where used
    assert any(i.startswith("Steel rail viaducts: ") for i in items)


def test_card_shows_each_line_once_where_it_first_appears():
    from pipeline import credits
    md = "## Geodata\n\n- **A**\n- **B**\n\n## Landmarks\n\n- **B**\n- **C**\n\n## Places\n\n- **A**\n"
    card = credits.card_groups(credits.parse(md), md)
    assert [(g["heading"], g["items"]) for g in card] == [("Geodata", ["A", "B"]), ("Landmarks", ["C"])]


def test_real_card_loses_no_source_and_repeats_none():
    from pipeline.credits import CREDIT_CARD_SUMMARY, SOURCES_MD, card_groups, parse
    md = SOURCES_MD.read_text(encoding="utf-8")
    full = parse(md)
    card = [i.strip() for g in card_groups(full, md) for i in g["items"]]
    assert len(card) == len(set(card))                                     # nothing twice
    expected = {i.strip() for g in full if g["heading"] not in CREDIT_CARD_SUMMARY for i in g["items"]}
    assert expected <= set(card)                                           # every source still on the card
    summaries = [i for i in card if i not in expected]
    # one line per summary line (sections may share one: the card shows it once)
    lines = {CREDIT_CARD_SUMMARY[g["heading"]][1].format(n=len(g["items"])) for g in full if g["heading"] in CREDIT_CARD_SUMMARY}
    assert len(summaries) == len(lines)


def test_escaped_pipe_stays_in_its_cell():
    from pipeline.credits import _cells
    assert _cells(r'| SEPTA, "Airport Line \| 25 Years" | Opening | url | Cited |') == [
        'SEPTA, "Airport Line | 25 Years"', "Opening", "url", "Cited"]

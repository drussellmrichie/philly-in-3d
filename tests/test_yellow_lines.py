"""pipeline/yellow_lines.py: which streets get a yellow line from what the 2025 photo shows; and paint_check's test of it."""
import numpy as np
import shapely
from shapely.geometry import LineString

from pipeline import config, markings, paint_check, yellow_lines
from pipeline.yellow_lines import Seen, settle, verdict

Y = config.YELLOW_READ
STRONG, NONE, FAINT = Y["seen_tint_off"] + 0.01, 0.0, (Y["none_tint"] + Y["seen_tint"]) / 2


def row(sid, tint, share=1.0, side=0, left=0.0, sun=1.0):
    return {"seg_id": sid, "side": side, "tint": tint, "share": share, "left_m": left, "sun": sun}


def test_a_quiet_street_needs_the_line_to_be_seen():
    assert verdict(STRONG, 1.0, 1.0, 0.2, main=False) is True
    assert verdict(NONE, 0.0, 1.0, 0.2, main=False) is False
    assert verdict(FAINT, 0.9, 1.0, 0.2, main=False) is None
    assert verdict(STRONG, 1.0, 0.0, 0.2, main=False) is None        # all in shade


def test_a_main_street_keeps_its_line_where_the_photo_cannot_tell():
    blocks = [(1, 10, 11, "A ST", 3), (2, 20, 21, "B ST", 5)]
    out = settle([row(1, FAINT, 0.9), row(2, FAINT, 0.9)], blocks)
    assert out[(1, 0)] == Seen(True) and out[(2, 0)] == Seen(False)


def test_a_quiet_street_that_cannot_be_told_takes_its_neighbours_word():
    blocks = [(1, 10, 11, "A ST", 5), (2, 11, 12, "A ST", 5), (3, 11, 13, "B ST", 5)]
    out = settle([row(1, STRONG, left=0.4), row(2, FAINT, 0.9), row(3, NONE, 0.0)], blocks)
    assert out[(1, 0)] == Seen(True, 0.4)
    assert out[(2, 0)] == Seen(True)             # from block 1, not from the cross street
    assert not out[(3, 0)].there


def test_the_line_beside_a_median_is_drawn_only_where_seen():
    out = settle([row(1, Y["edge_tint"] - 0.002, side=1), row(2, Y["edge_tint"] + 0.002, side=1)],
                 [(1, 1, 2, "A ST", 2), (2, 3, 4, "A ST", 2)])
    assert not out[(1, 1)].there and out[(2, 1)].there


def test_the_committed_readings_are_whole():
    rows = yellow_lines.read()
    assert len(rows) > 15000
    assert len({(r["seg_id"], r["side"]) for r in rows}) == len(rows)
    assert all(-1 <= r["tint"] < 1 and 0 <= r["share"] <= 1 and 0 <= r["sun"] <= 1 for r in rows)


def test_the_centre_line_stands_where_the_photo_has_it_or_not_at_all():
    none = (False, None, False, False)
    assert markings.directions(-5.0, 5.0, {"centre_at": 1.0})[2:] == (1.0, 1.0)
    assert markings.directions(-5.0, 5.0, {"centre_at": 4.9})[2:] == (0.0, 0.0)       # no lane fits beside it
    side = markings.Side(*none) if len(markings.Side._fields) == 4 else markings.Side(*none, *[None] * (len(markings.Side._fields) - 4))
    drawn = lambda osm: [ln for ln in markings.cross_section(5.0, 5.0, 3, "B", side, side, osm) if ln["kind"] == "centre"]   # noqa: E731
    assert drawn({}) and not drawn({"no_yellow": True})


def test_the_check_finds_a_yellow_line_on_a_street_without_one():
    streets = np.array([LineString([(0, 0), (100, 0)]), LineString([(0, 30), (100, 30)])], dtype=object)
    paths = np.array([LineString([(10, 1), (90, 1)]), LineString([(10, 30), (90, 30)]), LineString([(10, 15), (90, 15)])], dtype=object)
    assert paint_check.unseen_yellow(paths, streets, np.array([True, False])).tolist() == [True, False, False]
    assert shapely.length(paths[0]) == 80

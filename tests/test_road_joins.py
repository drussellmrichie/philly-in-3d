"""road_joins: what counts as an abrupt join, and the check that only lets the count fall."""
import numpy as np
import pandas as pd
from shapely.geometry import LineString

from pipeline import road_joins as rj, width_tapers


def joins(**k) -> pd.DataFrame:
    row = {"node": 1, "kind": "fork", "step": 0.0, "jump": 0.0, "gap": 0.0, "lost": 0}
    return pd.DataFrame([{**row, **k}])


def test_a_step_a_jump_and_a_gap_count_where_no_road_crosses():
    assert rj.counts(joins(step=1.4))["curb step, fork"] == 1
    assert rj.counts(joins(jump=0.8))["line jump"] == 1
    assert rj.counts(joins(gap=9.0))["line gap"] == 1
    assert sum(rj.counts(joins(kind="crossing", step=9.0, jump=9.0, gap=9.0)).values()) == 0


def test_the_check_fails_above_the_limit_and_asks_to_lower_it_below(tmp_path, monkeypatch):
    f = tmp_path / "j.parquet"
    monkeypatch.setattr(rj, "FILE", f)
    monkeypatch.setitem(rj.J, "most", {k: 0 for k in rj.J["most"]})
    joins(step=2.0).to_parquet(f)
    err, warn = [], []
    rj.check(err.append, warn.append)
    assert len(err) == 1 and "curb step, fork" in err[0]
    monkeypatch.setitem(rj.J, "most", {k: 2 for k in rj.J["most"]})
    err, warn = [], []
    rj.check(err.append, warn.append)
    assert not err and len(warn) == len(rj.J["most"])


def two(turn: float):
    """Two 10 m wide pieces of one road that meet at the origin, the second turned `turn` degrees."""
    t = np.radians(turn)
    pos = np.array([[-50, 0], [0, 0], [0, 0], [50 * np.cos(t), 50 * np.sin(t)]], float)
    return (pos, np.array([0, 2, 4]), np.array([10.0, 10.0]), np.array([3, 3]), np.ones(2, bool), np.array([1, 2]), np.array([2, 3]), np.array(["A ST", "A ST"]))


def test_ends_run_on_at_a_bend_by_as_much_as_the_crack_is_wide():
    rows = width_tapers.closed(*two(20))
    assert [r[:2] for r in rows] == [[0, 1], [1, 0]]
    assert all(abs(r[2] - 5 * np.tan(np.radians(10))) < 0.02 for r in rows)
    assert width_tapers.closed(*two(0)) == []


def test_a_branchs_line_is_carried_to_the_node_and_eased_over_to_the_trunks():
    """A trunk's lane line at the node, and the branch's 1.2 m to its left that stops 20 m short: they meet, and the trunk's stays."""
    pos = np.array([[-100.0, 0], [0, 0], [0, 0], [100, 0]])
    keep = pd.DataFrame({"fnode_": [1, 2], "tnode_": [2, 3], "stname": ["A ST", "A ST"], "oneway": ["FT", "FT"]})
    lines = [LineString([(-90, 0), (0, 0)]), LineString([(20, 1.2), (90, 1.2)])]
    rec = [(1, 0.1, 0, 0, 0, "lane", 0, 0), (1, 0.1, 0, 0, 0, "lane", 0, 1)]
    args = (pos, np.array([0, 2, 4]), np.array([12.0, 9.0]), np.array([1, 1]), np.array([True, True]), keep)
    assert rj.join_lines(lines, rec, *args) == (1, 1)
    assert lines[0].equals(LineString([(-90, 0), (0, 0)]))
    first = np.asarray(lines[1].coords)
    assert np.allclose(first[0], (0, 0), atol=0.3) and np.allclose(first[-1], (90, 1.2))
    assert np.abs(np.diff(first[:, 1]) / np.diff(first[:, 0])).max() < 0.2
    # a crosswalk in the way: the line stays short of it
    lines = [LineString([(-90, 0), (0, 0)]), LineString([(20, 0), (90, 0)]), LineString([(8, -5), (8, 5)])]
    assert rj.join_lines(lines, [*rec, (1, 3.0, 0, 0, 0, "crosswalk", 0, 1)], *args)[0] == 0

"""The buried streams as a network: joins, the length of stream above a point, rounded corners, and drawn width."""
import numpy as np
import shapely
from shapely.geometry import LineString, box

from pipeline import stream_net


def test_two_sources_join_and_the_stem_carries_both():
    # a stem running south to the water at y = 0, joined at its middle by a tributary whose end touches its interior
    stem = LineString([(0, 300), (0, 0)])
    trib = LineString([(100, 150), (0, 150)])
    noded = stream_net.node_lines([stem, trib], tol=1.0)
    assert sorted(round(p.length) for _, p in noded) == [100, 150, 150]      # the stem is cut where the tributary meets it
    water = box(-500, -50, 500, 0)
    flow = stream_net.upstream_lengths([p for _, p in noded], water, tol=1.0)
    above = {(round(ln.coords[0][0]), round(ln.coords[0][1])): a for ln, a in flow}
    assert above[(0, 300)] == 0 and above[(100, 150)] == 0                   # the two sources
    assert above[(0, 150)] == 250                                            # below the join: 150 of stem and 100 of tributary
    for ln, _ in flow:                                                       # every edge runs toward the water
        assert ln.coords[0][1] >= ln.coords[-1][1]


def test_a_network_that_never_reaches_the_water_is_walked_from_its_end_nearest_to_it():
    flow = stream_net.upstream_lengths([LineString([(0, 500), (0, 200)])], box(-10, -10, 10, 0), tol=1.0)
    (ln, above), = flow
    assert above == 0 and ln.coords[0] == (0.0, 500.0)


def test_rounding_keeps_the_ends_and_stays_near_the_line():
    ln = LineString([(0, 0), (100, 0), (100, 100)])
    r = stream_net.rounded(ln, cut_m=8.0)
    assert r.coords[0] == ln.coords[0] and r.coords[-1] == ln.coords[-1]
    assert shapely.hausdorff_distance(r, ln) < 8.0
    assert len(r.coords) > len(ln.coords)


def test_width_grows_with_the_stream_above_and_stops_at_the_cap():
    w = stream_net.width_m(np.array([0, 3000, 12000, 50000]), 1.5, 7.0, 12000)
    assert w[0] == 1.5 and w[2] == 7.0 and w[3] == 7.0 and w[0] < w[1] < w[2]

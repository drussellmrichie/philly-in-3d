"""pipeline/land.py: woods and crowns are painted only where the 2025 survey still finds trees."""
import numpy as np

from pipeline.land import treeless


def test_cleared_ground_is_treeless_and_woods_gaps_and_glades_are_not():
    d = 10.0
    covered = np.full((60, 60), d * d)
    trees = np.full((60, 60), 40.0)              # leaf-off woods: a net of branches
    trees[10:20, 10:20] = 0                      # a hectare cleared
    trees[40, 40] = 0                            # one bare cell in the wood
    covered[30:40, 5:15] = trees[30:40, 5:15] = 0    # a gap in the survey
    out = treeless(covered, trees, d, d)
    assert out[12:18, 12:18].all()
    assert not out[40, 40] and not out[28:42, 3:17].any()
    assert out.sum() <= 100

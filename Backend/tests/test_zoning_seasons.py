import numpy as np

from app.services.zoning import productivity_index


def test_season_composites_name_their_seasons_when_one_is_dropped():
    """A season whose scenes are all unusable gets no composite; `kept` says which seasons the composites are, so each
    season on the map keeps its own label (they used to shift by one, and their stalks would not open)."""
    ok = np.ones((4, 4), dtype=bool)
    a = (np.full((4, 4), 0.6), ok)
    dead = (np.zeros((4, 4)), ok)  # mean 0: unusable
    b = (np.full((4, 4), 0.7), ok)
    kept: list[int] = []
    _, _, comps = productivity_index([a, dead, b], 0.5, [0, 1, 2], kept)
    assert kept == [0, 2]
    assert len(comps) == 2

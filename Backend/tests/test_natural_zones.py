"""Natural soil-sampling zones follow the field's own patches instead of a grid."""

import numpy as np

from app.services.zoning import _natural_labels, _superpixel_labels


def _field(seed=3, n=120):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[:n, :n]
    valid = (yy - n / 2) ** 2 + (xx - n / 2) ** 2 < (n / 2 - 1) ** 2
    pi = np.zeros((n, n))
    for _ in range(9):  # a few irregular wet / dry patches
        cy, cx, r = rng.uniform(10, n - 10), rng.uniform(10, n - 10), rng.uniform(8, 26)
        pi += rng.choice([-1, 1]) * np.exp(-((yy - cy) ** 2 + (xx - cx) ** 2) / (2 * r * r))
    pi += rng.normal(0, 0.05, pi.shape)
    return pi, valid


def test_every_pixel_gets_a_zone_close_to_the_target_count():
    pi, valid = _field()
    lab = _natural_labels(pi, valid, 12, "medium")
    assert (lab[valid] > 0).all() and (lab[~valid] == 0).all()
    n = len(np.unique(lab[valid]))
    assert 6 <= n <= 24
    assert set(np.unique(lab[valid])) == set(range(1, n + 1))


def test_zones_are_less_regular_than_the_grid_split():
    """A zone's spread of values inside it is lower than with compact cells: borders follow the data."""
    pi, valid = _field()
    def inner_spread(lab):
        return np.mean([pi[(lab == z) & valid].std() for z in np.unique(lab[valid])])
    natural = _natural_labels(pi, valid, 12, "medium")
    compact = _superpixel_labels(pi, valid, 12, 0.12)
    assert inner_spread(natural) < inner_spread(compact)

"""Class shares use the legend's breaks: known pixels give known shares."""
import numpy as np

from app.services import index_classes, indices


def test_ndvi_class_shares_known_answer():
    sc = index_classes.scheme("ndvi")
    edges = [c["lo"] for c in sc["classes"][1:]]
    # one pixel in the middle of every class, plus three more in the top class
    mids = [edges[0] - 0.05] + [(a + b) / 2 for a, b in zip(edges, edges[1:])] + [edges[-1] + 0.05] * 4
    v = np.array(mids, dtype=np.float32)
    shares = indices.class_shares("ndvi", v)
    assert len(shares) == len(sc["classes"])
    assert abs(sum(shares) - 1) < 1e-3
    n = len(v)
    assert shares[:-1] == [round(1 / n, 4)] * (len(shares) - 1)
    assert shares[-1] == round(4 / n, 4)


def test_statistics_carries_shares_only_for_classified_indices():
    vals = np.full((4, 4), 0.6, dtype=np.float32)
    ok = np.ones((4, 4), dtype=bool)
    st = indices.statistics(vals, ok, ok, "ndvi")
    assert st["class_shares"] is not None and max(st["class_shares"]) == 1.0
    assert indices.statistics(vals, ok, ok)["class_shares"] is None  # no index given
    assert len(indices.statistics(vals, ok, ok, "reci")["class_shares"]) == 9  # every index has its ColorBrewer classes

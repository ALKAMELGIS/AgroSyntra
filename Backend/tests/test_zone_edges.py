from shapely.geometry import box

from app.services.zone_edges import edges


def _steps(fc):
    return {f["properties"]["step"]: f for f in fc["features"] if "step" in f["properties"]}


def test_boundaries_carry_how_many_classes_apart():
    # three strips side by side: classes 1 | 2 | 5, plus a class-2 square touching the first strip only at a corner
    d = 0.001
    zones = [(1, box(0, 0, d, d)), (2, box(d, 0, 2 * d, d)), (5, box(2 * d, 0, 3 * d, d)), (2, box(-d, d, 0, 2 * d))]
    s = _steps(edges(zones))
    assert set(s) == {1, 3}  # 1|2 is one class apart, 2|5 is three; the corner touch is no boundary
    assert abs(_len(s[1]) - d) < 1e-9 and abs(_len(s[3]) - d) < 1e-9


def test_same_class_neighbours_and_nearly_matching_edges():
    d = 0.001
    zones = [(3, box(0, 0, d, d)), (3, box(d, 0, 2 * d, d)), (1, box(2 * d + 2e-7, 0, 3 * d, d))]  # an edited edge, 2 cm off
    s = _steps(edges(zones))
    assert set(s) == {2}
    assert abs(_len(s[2]) - d) < 1e-6


def _len(f):
    from shapely.geometry import shape

    return shape(f["geometry"]).length


def test_each_zone_has_its_outline_with_the_zone_on_its_left():
    from shapely.geometry import shape

    d = 0.001
    zones = [(1, box(0, 0, d, d)), (2, box(d, 0, 2 * d, d)), (2, box(2 * d, 0, 3 * d, d))]
    outs = {f["properties"]["zone"]: shape(f["geometry"]) for f in edges(zones)["features"] if "zone" in f["properties"]}
    assert set(outs) == {1, 2}
    assert abs(outs[1].length - 4 * d) < 1e-9 and abs(outs[2].length - 6 * d) < 1e-9  # the two class-2 squares as one zone
    ring = list(outs[1].geoms[0].coords)
    area2 = sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(ring, ring[1:], strict=False))
    assert area2 > 0  # counter-clockwise: the zone is on the left

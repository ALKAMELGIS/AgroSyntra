"""Classes in more detail: 10 / 15 equal classes in the same colours as the 5 named ones."""
from app.services import live_tiles


def test_finer_classes_keep_the_colours():
    five = live_tiles._lut("ndvi", True, 5)
    for n in (10, 15):
        lut = live_tiles._lut("ndvi", True, n)
        assert len({tuple(r) for r in lut[:255]}) == n
        # the ends are the same colours as the 5 classes
        assert tuple(lut[0]) == tuple(five[0]) and tuple(lut[254]) == tuple(five[254])
    assert tuple(live_tiles._lut("ndvi", True, 5)[100]) == tuple(live_tiles._lut("ndvi", True)[100])

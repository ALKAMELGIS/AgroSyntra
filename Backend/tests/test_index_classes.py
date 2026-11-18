"""The index colour standard: one definition shared by the API and the web app, classes that cover every value."""

from pathlib import Path

from app.services import index_classes as ic
from app.services import indices


def test_the_web_app_uses_the_same_standard():
    web = Path(__file__).resolve().parents[2] / "Frontend" / "src" / "features" / "fields" / "index-classes.json"
    assert web.read_text(encoding="utf-8") == ic.PATH.read_text(encoding="utf-8")


def test_classes_cover_every_index_and_value():
    for k in indices.INDEX_DEFS:
        s = ic.scheme(k)
        assert s and s["smooth"], k
        if s["classes"]:
            lo, hi = s["range"]
            assert indices.ABS_RANGE[k] == s["range"]
            assert len(indices.abs_ramp(k)) == 255
            for v in (lo - 1, lo, (lo + hi) / 2, hi, hi + 1):
                assert ic.classify(k, v) is not None


def test_published_breaks():
    assert ic.classify("ndvi", -0.1)["en"].startswith("Water")
    assert ic.classify("ndvi", 0.05)["en"] == "Bare soil"
    assert ic.classify("ndvi", 0.3)["en"].startswith("Sparse")
    assert ic.classify("ndvi", 0.65)["en"] == "Healthy"
    assert ic.classify("ndvi", 0.85)["en"] == "Dense canopy"
    assert ic.classify("ndmi", 0.05)["en"] == "Water stress"
    assert ic.classify("ndmi", 0.5)["en"] == "Good"
    assert ic.classify("msi", 1.8)["en"].startswith("Very dry")  # MSI: higher is drier
    assert ic.classify("ndwi", 0.6)["en"] == "Open water"
    assert ic.classify("reci", 2.0) is None  # no published breaks: a smooth scale

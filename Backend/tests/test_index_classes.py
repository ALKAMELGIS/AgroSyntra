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
        assert s and s["smooth"] and s["classes"], k
        if s["classes"]:
            lo, hi = s["range"]
            assert indices.ABS_RANGE[k] == s["range"]
            assert len(indices.abs_ramp(k)) == 255
            for v in (lo - 1, lo, (lo + hi) / 2, hi, hi + 1):
                assert ic.classify(k, v) is not None


def test_published_breaks():
    # each ColorBrewer class is named by the published class its middle falls in
    # five classes per index (the zone colours): each named by the published class its middle falls in
    assert ic.classify("ndvi", -0.1)["en"] == "Very sparse"  # below the range: the first class (0–0.2)
    assert ic.classify("ndvi", 0.05)["en"] == "Very sparse"
    assert ic.classify("ndvi", 0.3)["en"].startswith("Sparse")
    # NDVI's classes sit over 0.1–0.85 (edges 0.25 · 0.4 · 0.55 · 0.7), narrow where crops differ
    assert ic.classify("ndvi", 0.5)["en"] == "Moderate"
    assert ic.classify("ndvi", 0.65)["en"] == "Healthy"
    assert ic.classify("ndvi", 0.85)["en"] == "Very healthy"
    assert ic.classify("ndmi", 0.05)["en"] == "Water stress"
    assert ic.classify("ndmi", 0.5)["en"] == "Very wet"
    assert ic.classify("msi", 1.5)["en"] == "High water stress"  # MSI: higher is drier
    assert ic.classify("ndwi", 0.6)["en"] == "Open water"
    assert ic.classify("reci", 2.0)["en"] == "1.2 – 2.4"  # no published names: the class's values

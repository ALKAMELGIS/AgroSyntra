"""Cut planner: intervals in days and degree-days, the next cut from the field's own regrowth, the dry window, PDF/Excel."""

import io
from datetime import date, timedelta

from pypdf import PdfReader

from app.services.records import cuts, cuts_pdf

TODAY = date(2026, 11, 22)
START = TODAY - timedelta(days=80)


def _gdd(per_day=15.0):
    days, cum = [], 0.0
    for i in range((TODAY - START).days):
        d = START + timedelta(days=i)
        if i:
            cum += per_day
        days.append({"date": d.isoformat(), "gdd_cum": cum})
    return days


def _fc(wet=()):
    return [{"date": (TODAY + timedelta(days=i)).isoformat(), "tmax": 25, "tmin": 15, "rain_mm": 5 if i in wet else 0, "rain_prob": 80 if i in wet else 5} for i in range(16)]


def _cuts():
    return [{"date": (START + timedelta(days=k)).isoformat(), "amount": 900, "unit": "bales", "area_ha": 30, "per_ha": 30.0, "unit_ha": "bales/ha"} for k in (0, 30, 60)]


def test_kind_and_units():
    assert cuts.forage_kind("Alfalfa") == "alfalfa" and cuts.forage_kind("lucerne") == "alfalfa" and cuts.forage_kind("Rhodes grass") == "rhodes grass"
    assert cuts.forage_kind("wheat, winter") is None
    assert cuts._per_ha(60, "t DM", 30) == (2.0, "t DM/ha") and cuts._per_ha(900, "bales", 30) == (30.0, "bales/ha") and cuts._per_ha(5, "kg", 30) == (None, "")


def test_next_cut_from_own_regrowth():
    ndvi = [{"date": (START + timedelta(days=k)).isoformat(), "mean": m} for k, m in ((55, 0.72), (62, 0.3), (70, 0.5), (78, 0.6))]
    p = cuts.plan(_cuts(), _gdd(), ndvi, _fc(), "alfalfa", TODAY)
    assert [c.get("interval_days") for c in p["cuts"]] == [None, 30, 30]
    assert [c.get("interval_gdd") for c in p["cuts"]] == [None, 450, 450]  # 30 days × 15 °C·d
    assert p["target"] == {"by": "own_gdd", "gdd": 450, "days": 30, "n": 2}
    assert p["since_days"] == 20 and p["since_gdd"] == 285  # up to yesterday: 19 days
    assert p["rate"] == 15.0 and p["eta"] == (TODAY + timedelta(days=11)).isoformat()  # (450 − 285) / 15
    assert p["regrowth"]["before_cut"] == 0.72 and p["regrowth"]["share"] == round(0.6 / 0.72, 2) and p["regrowth"]["low"] == 0.3
    assert p["dry"]["start"] == (TODAY + timedelta(days=8)).isoformat()  # from three days before the cut


def test_dry_window_skips_rain_and_falls_back():
    p = cuts.plan(_cuts(), _gdd(), [], _fc(wet=(8, 9, 12)), "alfalfa", TODAY)
    assert p["dry"]["start"] == (TODAY + timedelta(days=13)).isoformat()  # 10–11 is only two dry days
    p = cuts.plan(_cuts(), _gdd(), [], _fc(wet=range(16)), "alfalfa", TODAY)
    assert p["dry"] is None and p["dry_any"] is None


def test_usual_interval_without_history():
    one = _cuts()[-1:]
    p = cuts.plan(one, _gdd(), [], _fc(), "rhodes grass", TODAY)
    assert p["target"]["by"] == "usual" and p["target"]["days"] == 35 and p["eta"] == (START + timedelta(days=95)).isoformat()
    none = cuts.plan([], [], [], _fc(), "alfalfa", TODAY)
    assert none["eta"] is None and none["dry"]["start"] == TODAY.isoformat()


def _doc(p, extra=None):
    d = {"org": "Farm", "field": {"name": "Pivot 4", "area_ha": 30}, "crop": "alfalfa", "today": TODAY.isoformat(), "ndvi": [], "forecast": _fc(), "weather_provider": "open-meteo",
         "this_year": 3, "last_year_to_date": 2, "yield": None, **p}
    d.update(extra or {})
    return d


def test_pdf_and_excel():
    ndvi = [{"date": (START + timedelta(days=k)).isoformat(), "mean": 0.3 + 0.005 * (k % 30)} for k in range(0, 80, 5)]
    p = cuts.plan(_cuts(), _gdd(), ndvi, _fc(), "alfalfa", TODAY)
    for lang in ("en", "ar"):
        body = cuts_pdf.pdf(_doc(p, {"ndvi": ndvi, "yield": {"mean": 30.0, "unit": "bales/ha", "n": 3, "last": 30.0}}), lang)
        pages = PdfReader(io.BytesIO(body)).pages
        assert len(pages) == 1, lang
    text = PdfReader(io.BytesIO(cuts_pdf.pdf(_doc(p), "en"))).pages[0].extract_text()
    assert "Next cut around" in text and "450" in text
    due = cuts.plan(_cuts(), _gdd(), [], _fc(), "alfalfa", TODAY + timedelta(days=12))
    assert cuts_pdf.verdict(_doc(due, {"today": (TODAY + timedelta(days=12)).isoformat()}), "en")[1].startswith("Ready to cut — dry from")
    assert cuts_pdf.verdict(_doc(cuts.plan([], [], [], [], "alfalfa", TODAY)), "en")[0] == "nodata"
    assert cuts_pdf.xlsx(_doc(p), "ar")[:2] == b"PK"


def test_degree_days_from_temperatures():
    days = [{"date": f"2026-11-0{i}", "tmax": 30, "tmin": 10} for i in range(1, 5)]
    c = cuts._cumulate(days, 5.0)
    assert [x["gdd_cum"] for x in c] == [15, 30, 45, 60] and cuts._gdd_between(c, date(2026, 11, 1), date(2026, 11, 4)) == 45


def test_cut_beyond_the_forecast_is_not_a_warning():
    p = cuts.plan(_cuts()[-1:], _gdd(), [], _fc()[:5], "rhodes grass", TODAY)
    assert p["beyond_forecast"] and p["dry"] is None
    status, head, why = cuts_pdf.verdict(_doc(p, {"forecast": _fc()[:5]}), "en")
    assert status == "good" and "does not reach" in why

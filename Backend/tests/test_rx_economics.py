"""Variable-rate economics: margins per zone, rate response from the strip trial, advice for next season."""

import pytest

from app.services.rx_economics import economics

UREA = {"name": "Urea", "unit": "kg/ha", "standard_rate": 150, "min_rate": 80, "max_rate": 220, "price_per_unit": 2.0, "currency": "AED", "rates": {"1": 120, "2": 150, "3": 190}}


def _report(per_zone, reliable=True):
    return {
        "zones": [
            {"zone_class": 1, "name": "Low", "area_ha": 10, "mean_t_ha": 5.0},
            {"zone_class": 2, "name": "Mid", "area_ha": 20, "mean_t_ha": 6.5},
            {"zone_class": 3, "name": "High", "area_ha": 10, "mean_t_ha": 8.0},
        ],
        "trial": {"reliable": reliable, "per_zone": per_zone} if per_zone is not None else None,
    }


def test_margins_and_trial_response():
    # zone 1 got 30 kg less and lost almost nothing; zone 3 got 40 kg more and gained 0.4 t/ha
    r = economics(
        _report([{"zone_class": 1, "control_t_ha": 5.04, "vra_t_ha": 5.0}, {"zone_class": 2, "control_t_ha": 6.5, "vra_t_ha": 6.52}, {"zone_class": 3, "control_t_ha": 7.6, "vra_t_ha": 8.0}]),
        UREA,
        crop_price=1000,
    )
    z1, z2, z3 = r["zones"]
    assert z3["revenue_ha"] == 8000 and z3["input_cost_ha"] == 380 and z3["margin_ha"] == 7620
    t3 = z3["trial"]
    assert t3["d_rate"] == 40 and t3["d_yield_t_ha"] == pytest.approx(0.4) and t3["extra_cost_ha"] == 80 and t3["extra_revenue_ha"] == pytest.approx(400)
    assert t3["gain_ha"] == pytest.approx(320) and t3["return_ratio"] == 5.0 and t3["response_t_per_unit"] == pytest.approx(0.01)
    assert z3["advice"]["action"] == "increase" and z3["advice"]["suggested_rate"] == 210  # +half the step, within max 220
    # zone 1: −30 kg saved 60 AED/ha, lost 0.04 t = 40 AED → gain 20; loss within noise → cut a bit more (but not below min 80)
    assert z1["trial"]["gain_ha"] == pytest.approx(20) and z1["advice"]["action"] == "decrease" and z1["advice"]["suggested_rate"] == 105
    assert z2["advice"]["action"] == "test"  # same rate as the control strips
    tot = r["totals"]
    assert tot["vra_gain"] == pytest.approx(320 * 10 + 20 * 10 + 20 * 20) and tot["margin"] == pytest.approx(tot["revenue"] - tot["input_cost"])
    assert r["currency"] == "AED" and not r["notes"]


def test_extra_input_that_did_not_pay_and_clamps():
    p = {**UREA, "rates": {"1": 150, "2": 150, "3": 210}}
    r = economics(_report([{"zone_class": 3, "control_t_ha": 7.95, "vra_t_ha": 8.0}]), p, crop_price=800)
    z3 = r["zones"][2]
    assert z3["trial"]["return_ratio"] == pytest.approx(40 / 120, abs=0.01) and z3["advice"]["action"] == "decrease" and z3["advice"]["suggested_rate"] == 180
    # a reduced zone that lost real yield goes back towards the standard rate
    p = {**UREA, "rates": {"1": 90, "2": 150, "3": 150}}
    z1 = economics(_report([{"zone_class": 1, "control_t_ha": 5.6, "vra_t_ha": 5.0}]), p, crop_price=1000)["zones"][0]
    assert z1["trial"]["gain_ha"] < 0 and z1["advice"] == {"action": "increase", "suggested_rate": 120, "reason": z1["advice"]["reason"]}


def test_without_trial_or_price():
    r = economics(_report(None), {**UREA, "price_per_unit": None}, crop_price=900)
    assert all(z["advice"]["action"] == "test" and z["input_cost_ha"] is None for z in r["zones"])
    assert r["totals"]["vra_gain"] is None and r["totals"]["margin"] is None and r["totals"]["revenue"] == pytest.approx(900 * (50 + 130 + 80))
    assert len(r["notes"]) == 2
    weak = economics(_report([{"zone_class": 3, "control_t_ha": 7.6, "vra_t_ha": 8.0}], reliable=False), UREA, crop_price=1000)
    assert weak["zones"][2]["advice"]["action"] == "test" and "indicative" in weak["notes"][0]

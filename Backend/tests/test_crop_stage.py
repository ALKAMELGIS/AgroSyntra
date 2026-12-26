from datetime import date, timedelta

from app.api.v1.imagery import crop_stage


def s(*vals):
    d0 = date(2026, 10, 1)
    return [(d0 + timedelta(days=5 * i), v) for i, v in enumerate(vals)]


def test_stages():
    assert crop_stage(s(0.1, 0.12, 0.11))["stage"] == "bare"
    assert crop_stage(s(0.15, 0.22, 0.3))["stage"] == "emerging"
    assert crop_stage(s(0.4, 0.5, 0.6))["stage"] == "growing"
    assert crop_stage(s(0.6, 0.7, 0.72, 0.73))["stage"] == "peak"
    assert crop_stage(s(0.7, 0.65, 0.6))["stage"] == "declining"


def test_sudden_drop_is_check_unless_the_farm_fell_too():
    assert crop_stage(s(0.6, 0.64, 0.45), farm_change=0.01)["stage"] == "check"
    assert crop_stage(s(0.6, 0.64, 0.45), farm_change=-0.15)["stage"] != "check"


def test_days_since_cut():
    r = crop_stage(s(0.75, 0.35, 0.45, 0.6, 0.7))  # cut on the 2nd image, 3 images (15 days) ago
    assert r["days"] == 15


def test_a_whole_canopy_gone_is_a_cut():
    assert crop_stage(s(0.7, 0.75, 0.32), farm_change=0.0)["stage"] == "cut"

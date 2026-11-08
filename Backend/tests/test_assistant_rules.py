"""Built-in advisor rules: answer language, the field a question names, spraying windows."""
from app.services import weather
from app.services.assistant import _named_field, question_lang


def test_answer_language_follows_the_question():
    assert question_lang("ما هو أفضل وقت لرش المبيد في Pivot 2؟", "en") == "ar"
    assert question_lang("Which field needs water?", "ar") == "en"
    assert question_lang("2026", "ar") == "ar"


def test_named_field_prefers_the_longest_name():
    snap = {"fields": [{"id": "1", "name": "Pivot 1", "focus": False}, {"id": "12", "name": "Pivot 12", "focus": False}]}
    assert _named_field(snap, "how is pivot 12 doing")["id"] == "12"
    assert _named_field(snap, "how is pivot 1 doing")["id"] == "1"
    assert _named_field(snap, "rain tomorrow?") is None


def test_spray_windows_are_daylight_only():
    hours = [f"2026-11-09T{h:02d}:00" for h in range(24)]
    fc = {"hourly": {"time": hours, "wind_speed_10m": [5] * 24, "precipitation": [0] * 24,
                     "precipitation_probability": [0] * 24, "temperature_2m": [20] * 24}}
    ok = [w["time"][11:13] for w in weather.spray_windows(fc, 24) if w["suitable"]]
    assert ok[0] == "05" and ok[-1] == "19" and len(ok) == 15

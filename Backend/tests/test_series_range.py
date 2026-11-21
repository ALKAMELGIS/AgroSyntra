"""A long history request covers its whole range: windows for the search, an even spread when capped, gaps only."""
from datetime import date, timedelta

from app.services import jobs


def test_search_range_uses_windows(monkeypatch):
    calls = []

    def fake(g, a, b, max_cloud, limit):
        calls.append((a, b))
        return [{"id": f"S{a.isoformat()}", "date": a.isoformat()}]

    monkeypatch.setattr(jobs.sentinel, "search_scenes", fake)
    out = jobs._search_range(None, date(2025, 1, 1), date(2026, 11, 21), 60)
    assert calls[0][0] == date(2025, 1, 1) and calls[-1][1] == date(2026, 11, 21)
    assert all((b - a).days <= 119 for a, b in calls) and len(calls) == 6
    assert [s["date"] for s in out] == sorted(s["date"] for s in out)


def test_spread_keeps_first_and_last_and_covers_the_range():
    items = [({"date": (date(2025, 1, 1) + timedelta(days=3 * i)).isoformat()}, ["ndvi"]) for i in range(200)]
    picked = jobs._spread(items, 80)
    assert len(picked) == 80
    assert picked[0][0]["date"] == "2025-01-01" and picked[-1][0]["date"] == items[-1][0]["date"]
    gaps = [(date.fromisoformat(b[0]["date"]) - date.fromisoformat(a[0]["date"])).days for a, b in zip(picked, picked[1:])]
    assert max(gaps) <= 9  # no part of the range is left out
    assert jobs._spread(items[:10], 80) == items[:10]

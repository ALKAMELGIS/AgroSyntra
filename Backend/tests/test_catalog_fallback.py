"""The free catalogue out of reach: scene search goes to Sentinel Hub when its keys are set, and says how to fix it
when they are not; the settings are read from the repo's .env whatever folder the API starts in."""

from datetime import date

import pytest

from app.core import config
from app.core.errors import UpstreamError
from app.services import sentinel


def _down(*a, **k):
    raise UpstreamError("Sentinel-2 catalog unavailable (earth-search: HTTP 403)")


def test_falls_back_to_sentinel_hub(monkeypatch):
    from app.services import sentinel_hub

    monkeypatch.setattr(sentinel, "earth_search_scenes", _down)
    monkeypatch.setattr(sentinel.imagery_config, "sentinel_hub_first", lambda: False)
    monkeypatch.setattr(type(config.get_settings()), "sentinel_hub_enabled", property(lambda s: True))
    monkeypatch.setattr(sentinel_hub, "search_scenes", lambda *a, **k: [{"id": "S2A_X"}])
    assert sentinel._search_scenes(None, date(2026, 1, 1), date(2026, 2, 1)) == [{"id": "S2A_X"}]


def test_no_keys_keeps_the_error(monkeypatch):
    monkeypatch.setattr(sentinel, "earth_search_scenes", _down)
    monkeypatch.setattr(sentinel.imagery_config, "sentinel_hub_first", lambda: False)
    monkeypatch.setattr(type(config.get_settings()), "sentinel_hub_enabled", property(lambda s: False))
    with pytest.raises(UpstreamError, match="catalog unavailable"):
        sentinel._search_scenes(None, date(2026, 1, 1), date(2026, 2, 1))


def test_env_files_are_absolute():
    assert all(p.is_absolute() for p in config.ENV_FILES)
    assert config.ENV_FILES[0].name == ".env" and config.ENV_FILES[0].parent == config.ENV_FILES[1].parent.parent

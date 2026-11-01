"""Local filesystem object storage (mount a volume or swap for S3 in production)."""
import re
import uuid
from pathlib import Path

from app.core.config import get_settings
from app.core.errors import BadRequest, NotFound

_SAFE = re.compile(r"^[A-Za-z0-9/_.-]+$")


def _root() -> Path:
    p = Path(get_settings().storage_dir).resolve()
    p.mkdir(parents=True, exist_ok=True)
    return p


def _path(key: str) -> Path:
    if not _SAFE.match(key) or ".." in key:
        raise BadRequest("Invalid storage key")
    p = (_root() / key).resolve()
    if _root() not in p.parents:
        raise BadRequest("Invalid storage key")
    return p


def put(prefix: str, data: bytes, ext: str) -> str:
    key = f"{prefix}/{uuid.uuid4().hex}.{ext.lstrip('.')}"
    p = _path(key)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    return key


def get(key: str) -> bytes:
    p = _path(key)
    if not p.is_file():
        raise NotFound("File")
    return p.read_bytes()


def delete(key: str) -> None:
    p = _path(key)
    if p.is_file():
        p.unlink()


def exists(key: str) -> bool:
    return _path(key).is_file()


def sibling(key: str, tag: str) -> str:
    """Deterministic companion key (``a/b/x.png`` -> ``a/b/x.<tag>.png``) — e.g. an alternative rendering."""
    stem, dot, ext = key.rpartition(".")
    return f"{stem}.{tag}.{ext}" if dot else f"{key}.{tag}"


def put_at(key: str, data: bytes) -> str:
    p = _path(key)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    return key

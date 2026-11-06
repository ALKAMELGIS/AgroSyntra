"""Local filesystem object storage (mount a volume or swap for S3 in production)."""
import re
import os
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
    _write(_path(key), data)
    return key


def _write(p, data: bytes) -> None:
    """All or nothing: a full disk or a crash mid-write never leaves a truncated image behind under the real name."""
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(f".{p.name}.{uuid.uuid4().hex[:8]}.part")
    try:
        tmp.write_bytes(data)
        os.replace(tmp, p)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


def complete_png(key: str) -> bool:
    """The stored PNG exists and is whole (ends with its IEND chunk) — older versions could leave a cut-off file."""
    p = _path(key)
    try:
        if not p.is_file() or p.stat().st_size < 60:
            return False
        with open(p, "rb") as fh:
            fh.seek(-12, 2)
            return fh.read().startswith(b"\x00\x00\x00\x00IEND")
    except OSError:
        return False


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
    _write(_path(key), data)
    return key

"""Local filesystem object storage (mount a volume or swap for S3 in production)."""

import os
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


def with_png_tag(data: bytes, name: str, value: str) -> bytes:
    """The PNG with a text tag (tEXt chunk) added right after its header — readable by `png_tag` without decoding."""
    import struct
    import zlib

    if data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        return data
    end = 8 + 12 + struct.unpack(">I", data[8:12])[0]
    body = b"tEXt" + name.encode("latin-1") + b"\x00" + value.encode("latin-1")
    chunk = struct.pack(">I", len(body) - 4) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)
    return data[:end] + chunk + data[end:]


def png_tag(key: str, name: str) -> str | None:
    """A text tag written into a stored PNG's header (e.g. the renderer version), or None."""
    import struct

    try:
        with open(_path(key), "rb") as fh:
            head = fh.read(1024)
    except OSError:
        return None
    pos = 8
    while pos + 8 <= len(head):
        (n,), kind = struct.unpack(">I", head[pos : pos + 4]), head[pos + 4 : pos + 8]
        if kind == b"IDAT":
            break
        if kind == b"tEXt":
            k, _, v = head[pos + 8 : pos + 8 + n].partition(b"\x00")
            if k == name.encode():
                return v.decode("latin-1")
        pos += 12 + n
    return None


def get(key: str) -> bytes:
    p = _path(key)
    if not p.is_file():
        raise NotFound("File")
    return p.read_bytes()


def delete(key: str) -> None:
    p = _path(key)
    if p.is_file():
        p.unlink()


def delete_prefix(prefix: str) -> int:
    """Every file under a folder (an organisation's maps, uploads and reports when it is closed). Returns how many."""
    import shutil

    p = _path(prefix.rstrip("/"))
    if not p.is_dir():
        return 0
    n = sum(1 for f in p.rglob("*") if f.is_file())
    shutil.rmtree(p, ignore_errors=True)
    return n


def exists(key: str) -> bool:
    return _path(key).is_file()


def sibling(key: str, tag: str) -> str:
    """Deterministic companion key (``a/b/x.png`` -> ``a/b/x.<tag>.png``) — e.g. an alternative rendering."""
    stem, dot, ext = key.rpartition(".")
    return f"{stem}.{tag}.{ext}" if dot else f"{key}.{tag}"


def put_at(key: str, data: bytes) -> str:
    _write(_path(key), data)
    return key

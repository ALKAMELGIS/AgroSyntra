"""NDVI season chart drawn with Pillow — one picture for the PDF and Word versions (Excel gets a native chart)."""

from __future__ import annotations

import io
from datetime import date, timedelta

from PIL import Image, ImageDraw, ImageFont

from app.services.season_report import texts as stx
from app.services.season_report.pdf import visual

SCALE = 2  # draw at 2x, downsample for smooth lines


def _font(size: int, bold: bool = False):
    return ImageFont.truetype(str(stx.FONT_DIR / f"IBMPlexSansArabic-{'SemiBold' if bold else 'Regular'}.ttf"), size * SCALE)


def _txt(s: str, lang: str) -> str:
    return visual(s) if lang == "ar" else s


def _rgba(h: str, a: int = 255) -> tuple:
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4)) + (a,)


def ndvi_chart(series: list[dict], anomalies: list[dict], lang: str = "en", w: int = 720, h: int = 300) -> bytes | None:
    pts = [s for s in series if s.get("mean") is not None]
    if not pts:
        return None
    W, H = w * SCALE, h * SCALE
    im = Image.new("RGBA", (W, H), (255, 255, 255, 255))
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    dl = ImageDraw.Draw(layer)
    f_ax = _font(13)
    left, right, top, bottom = 44 * SCALE, 14 * SCALE, 22 * SCALE, 34 * SCALE
    pw, ph = W - left - right, H - top - bottom
    dates = [date.fromisoformat(p["date"]) for p in pts]
    d0, d1 = min(dates), max(dates)
    if (d1 - d0).days < 20:
        d0, d1 = d0 - timedelta(days=10), d1 + timedelta(days=10)
    span = (d1 - d0).days or 1
    lo, hi = 0.0, 1.0

    def X(dt: date) -> float:  # noqa: N802
        return left + (dt - d0).days / span * pw

    def Y(v: float) -> float:  # noqa: N802
        return top + (1 - (max(lo, min(hi, v)) - lo) / (hi - lo)) * ph

    # grid + y labels
    for i in range(6):
        v = i * 0.2
        y = Y(v)
        d.line([(left, y), (W - right, y)], fill=_rgba(stx.LINE), width=SCALE)
        lab = f"{v:.1f}"
        tw = d.textlength(lab, font=f_ax)
        d.text((left - 8 * SCALE - tw, y - 9 * SCALE), lab, font=f_ax, fill=_rgba(stx.MUTED))
    # month ticks
    m = date(d0.year, d0.month, 1)
    months = stx.MONTHS["ar" if lang == "ar" else "en"]
    step = 1 if span <= 200 else 2
    first = True
    while m <= d1:
        if m >= d0:
            x = X(m)
            d.line([(x, top + ph), (x, top + ph + 6 * SCALE)], fill=_rgba(stx.MUTED), width=SCALE)
            lab = _txt(months[m.month - 1] + (f" {m.year}" if first or m.month == 1 else ""), lang)
            first = False
            tw = d.textlength(lab, font=f_ax)
            d.text((x - tw / 2, top + ph + 10 * SCALE), lab, font=f_ax, fill=_rgba(stx.MUTED))
        for _ in range(step):
            m = date(m.year + (m.month == 12), m.month % 12 + 1, 1)
    # p10–p90 band
    band = [(X(dt), Y(p["p90"])) for dt, p in zip(dates, pts, strict=True) if p.get("p90") is not None]
    band += [(X(dt), Y(p["p10"])) for dt, p in reversed(list(zip(dates, pts, strict=True))) if p.get("p10") is not None]
    if len(band) >= 4:
        dl.polygon(band, fill=_rgba(stx.GREEN, 46))
    im.alpha_composite(layer)
    d = ImageDraw.Draw(im)
    line = [(X(dt), Y(p["mean"])) for dt, p in zip(dates, pts, strict=True)]
    if len(line) > 1:
        d.line(line, fill=_rgba("#039855"), width=3 * SCALE, joint="curve")
    flagged = {a["date"] for a in anomalies}
    for (x, y), p in zip(line, pts, strict=True):
        r = 4 * SCALE
        if p["date"] in flagged:
            d.ellipse([x - r - 2 * SCALE, y - r - 2 * SCALE, x + r + 2 * SCALE, y + r + 2 * SCALE], fill=_rgba(stx.AMBER))
        else:
            d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255, 255), outline=_rgba("#039855"), width=2 * SCALE)
    # latest value label
    x, y = line[-1]
    lab = f"{pts[-1]['mean']:.2f}"
    fb = _font(14, True)
    tw = d.textlength(lab, font=fb)
    lx = min(x + 8 * SCALE, W - right - tw)
    d.text((lx, y - 30 * SCALE), lab, font=fb, fill=_rgba("#039855"))
    out = im.convert("RGB").resize((w, h), Image.LANCZOS)
    b = io.BytesIO()
    out.save(b, "PNG", optimize=True)
    return b.getvalue()

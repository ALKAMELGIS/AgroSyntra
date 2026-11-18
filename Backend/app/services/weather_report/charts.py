"""One chart per weather element, drawn with Pillow (the same picture goes into the PDF and the Word file).

Short periods show every day; longer ones a point per week (over 120 days) or per month (over two years), so a chart
stays readable. Forecast days sit on a grey band.
"""

from __future__ import annotations

import io
import math
from datetime import date, timedelta

from PIL import Image, ImageDraw, ImageFont

from app.services.season_report import texts as stx
from app.services.season_report.pdf import visual
from app.services.weather_report.catalog import ELEMENTS, SERIES_NAMES

SCALE = 2


def _font(size: int, bold: bool = False):
    return ImageFont.truetype(str(stx.FONT_DIR / f"IBMPlexSansArabic-{'SemiBold' if bold else 'Regular'}.ttf"), size * SCALE)


def _rgba(h: str, a: int = 255) -> tuple:
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4)) + (a,)


def _mix(h: str, t: float) -> str:
    """The colour ``t`` of the way to white."""
    r, g, b, _ = _rgba(h)
    return "#" + "".join(f"{round(c + (255 - c) * t):02x}" for c in (r, g, b))


def step_of(n_days: int) -> str:
    return "day" if n_days <= 120 else "week" if n_days <= 731 else "month"


def bins(days: list[dict], keys: list[str], agg: str, kind: str) -> list[dict]:
    """Days folded into the chart's points: {start, end, forecast, key: value}."""
    step = step_of(len(days))
    if step == "day":
        return [{"start": date.fromisoformat(d["date"]), "end": date.fromisoformat(d["date"]), "forecast": d["forecast"], **{k: d.get(k) for k in keys}} for d in days]
    groups: dict[str, list[dict]] = {}
    for d in days:
        dd = date.fromisoformat(d["date"])
        key = (dd - timedelta(days=dd.weekday())).isoformat() if step == "week" else d["date"][:7]
        groups.setdefault(key, []).append(d)
    out = []
    for g in groups.values():
        row = {"start": date.fromisoformat(g[0]["date"]), "end": date.fromisoformat(g[-1]["date"]), "forecast": all(x["forecast"] for x in g)}
        for k in keys:
            v = [x[k] for x in g if x.get(k) is not None]
            if not v:
                row[k] = None
            elif kind == "cum":
                row[k] = v[-1]  # a running total: where it stands at the end of the week or month
            elif kind == "band" and k.endswith("max"):
                row[k] = sum(v) / len(v)
            else:
                row[k] = sum(v) if agg == "sum" else max(v) if agg == "max" else min(v) if agg == "min" else sum(v) / len(v)
        out.append(row)
    return out


def _nice(lo: float, hi: float, n: int = 5) -> list[float]:
    if hi - lo < 1e-9:
        hi = lo + 1
    raw = (hi - lo) / n
    mag = 10 ** math.floor(math.log10(raw))
    step = next(m * mag for m in (1, 2, 2.5, 5, 10) if m * mag >= raw)
    a = math.floor(lo / step) * step
    b = math.ceil(hi / step) * step
    return [round(a + i * step, 6) for i in range(int(round((b - a) / step)) + 1)]


def _fmt(v: float) -> str:
    return f"{v:,.0f}" if abs(v) >= 10 or v == int(v) else f"{v:.1f}" if abs(v) >= 1 else f"{v:.2f}"


def chart(element: str, days: list[dict], lang: str = "en", w: int = 760, h: int = 250) -> bytes | None:
    e = ELEMENTS[element]
    keys, kind, col = e["keys"], e["kind"], e["color"]
    pts = bins(days, keys, e["agg"], kind)
    vals = [p[k] for p in pts for k in keys if p.get(k) is not None]
    if not vals or not pts:
        return None
    ar = lang == "ar"
    W, H = w * SCALE, h * SCALE
    im = Image.new("RGBA", (W, H), (255, 255, 255, 255))
    d = ImageDraw.Draw(im)
    f_ax, f_lab = _font(11), _font(11, True)
    left, right, top, bottom = 52 * SCALE, 14 * SCALE, 30 * SCALE, 30 * SCALE
    pw, ph = W - left - right, H - top - bottom
    lo, hi = min(vals), max(vals)
    if kind in ("bars",) or (kind == "cum" and lo >= 0):
        lo = 0.0
    if element == "humidity":
        lo, hi = max(0.0, lo), min(100.0, max(hi, lo + 10))
    ticks = _nice(lo, hi)
    lo, hi = ticks[0], ticks[-1]
    d0, d1 = pts[0]["start"], pts[-1]["end"]
    span = max(1, (d1 - d0).days + 1)

    def X(dt: date, frac: float = 0.5) -> float:  # noqa: N802 - position of a day (its middle by default)
        return left + ((dt - d0).days + frac) / span * pw

    def Y(v: float) -> float:  # noqa: N802
        return top + (1 - (v - lo) / (hi - lo)) * ph

    # forecast band
    fc = [p for p in pts if p["forecast"]]
    if fc:
        x0 = X(fc[0]["start"], 0)
        d.rectangle([x0, top, left + pw, top + ph], fill=_rgba("#F2F4F7"))
        lab = visual("توقعات") if ar else "Forecast"
        lw = d.textlength(lab, font=f_ax)
        lx = x0 + 6 * SCALE if left + pw - x0 > lw + 12 * SCALE else left + pw - lw - 4 * SCALE  # a narrow band: the label ends at the edge
        d.text((lx, top + 4 * SCALE), lab, font=f_ax, fill=_rgba(stx.MUTED))
    # grid and y labels
    for v in ticks:
        y = Y(v)
        d.line([(left, y), (left + pw, y)], fill=_rgba("#EAECF0" if v else "#98A2B3"), width=SCALE)
        lab = _fmt(v)
        tw = d.textlength(lab, font=f_ax)
        d.text((left - 8 * SCALE - tw, y - 8 * SCALE), lab, font=f_ax, fill=_rgba(stx.MUTED))
    unit = e["unit_ar"] if ar else e["unit"]
    d.text((left - 8 * SCALE - d.textlength(visual(unit) if ar else unit, font=f_lab), 6 * SCALE), visual(unit) if ar else unit, font=f_lab, fill=_rgba(stx.INK))
    # x ticks: days for a short period, months otherwise
    months = stx.MONTHS["ar" if ar else "en"]
    ticks_x: list[tuple[date, str]] = []
    if span <= 62:
        every = 1 if span <= 10 else 3 if span <= 25 else 7
        dd = d0
        while dd <= d1:
            ticks_x.append((dd, f"{dd.day} {months[dd.month - 1]}"))
            dd += timedelta(days=every)
    else:
        m = date(d0.year, d0.month, 1)
        every = 1 if span <= 240 else 2 if span <= 500 else 3 if span <= 800 else 6 if span <= 1500 else 12
        first = True
        while m <= d1:
            if m >= d0 and (m.month - 1) % every == 0:
                ticks_x.append((m, months[m.month - 1] + (f" {m.year}" if first or m.month == 1 else "")))
                first = False
            m = date(m.year + (m.month == 12), m.month % 12 + 1, 1)
    last_end = -1e9
    for dt_, lab in ticks_x:
        x = X(dt_, 0 if span > 62 else 0.5)
        lab = visual(lab) if ar else lab
        tw = d.textlength(lab, font=f_ax)
        if x - tw / 2 < last_end + 6 * SCALE:
            continue
        d.line([(x, top + ph), (x, top + ph + 5 * SCALE)], fill=_rgba("#98A2B3"), width=SCALE)
        d.text((x - tw / 2, top + ph + 8 * SCALE), lab, font=f_ax, fill=_rgba(stx.MUTED))
        last_end = x + tw / 2

    def line(k: str, colour: str, width: float):
        seg: list[tuple[float, float]] = []
        for p in pts:
            if p.get(k) is None:
                if len(seg) > 1:
                    d.line(seg, fill=_rgba(colour), width=round(width * SCALE), joint="curve")
                seg = []
                continue
            seg.append((X(p["start"], (p["end"] - p["start"]).days / 2 + 0.5), Y(p[k])))
        if len(seg) > 1:
            d.line(seg, fill=_rgba(colour), width=round(width * SCALE), joint="curve")
        elif len(seg) == 1:
            x, y = seg[0]
            d.ellipse([x - 3 * SCALE, y - 3 * SCALE, x + 3 * SCALE, y + 3 * SCALE], fill=_rgba(colour))

    legend: list[tuple[str, str]] = []
    if kind == "bars":
        k = keys[0]
        for p in pts:
            if not p.get(k):
                continue
            x0, x1 = X(p["start"], 0), X(p["end"], 1)
            gap = min(2 * SCALE, (x1 - x0) * 0.2)
            y = Y(p[k])
            d.rectangle([x0 + gap, min(y, Y(0) - SCALE), x1 - gap, Y(0)], fill=_rgba(_mix(col, 0.45) if p["forecast"] else col))
    elif kind == "band":
        k_hi, k_lo, k_mid = keys
        layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        dl = ImageDraw.Draw(layer)
        up = [(X(p["start"], (p["end"] - p["start"]).days / 2 + 0.5), Y(p[k_hi])) for p in pts if p.get(k_hi) is not None and p.get(k_lo) is not None]
        dn = [(X(p["start"], (p["end"] - p["start"]).days / 2 + 0.5), Y(p[k_lo])) for p in pts if p.get(k_hi) is not None and p.get(k_lo) is not None]
        if len(up) >= 2:
            dl.polygon(up + dn[::-1], fill=_rgba(col, 38))
        im.alpha_composite(layer)
        d = ImageDraw.Draw(im)
        line(k_hi, _mix(col, 0.35), 1.2)
        line(k_lo, _mix(col, 0.35), 1.2)
        line(k_mid, col, 2.2)
        legend = [(SERIES_NAMES[k_hi][1 if ar else 0], _mix(col, 0.35)), (SERIES_NAMES[k_mid][1 if ar else 0], col), (SERIES_NAMES[k_lo][1 if ar else 0], _mix(col, 0.35))]
    elif kind == "line" and len(keys) == 2:
        line(keys[1], _mix(col, 0.5), 1.4)
        line(keys[0], col, 2.2)
        legend = [(SERIES_NAMES[keys[0]][1 if ar else 0], col), (SERIES_NAMES[keys[1]][1 if ar else 0], _mix(col, 0.5))]
    else:
        line(keys[0], col, 2.2)
    if kind == "cum" and lo < 0 < hi:
        d.line([(left, Y(0)), (left + pw, Y(0))], fill=_rgba("#667085"), width=SCALE)
    # legend, top right
    x = left + pw
    for name, c in reversed(legend):
        name = visual(name) if ar else name
        tw = d.textlength(name, font=f_ax)
        x -= tw
        d.text((x, 6 * SCALE), name, font=f_ax, fill=_rgba(stx.MUTED))
        x -= 6 * SCALE + 14 * SCALE
        d.line([(x, 14 * SCALE), (x + 14 * SCALE, 14 * SCALE)], fill=_rgba(c), width=3 * SCALE)
        x -= 14 * SCALE
    out = im.convert("RGB").resize((w, h), Image.LANCZOS)
    b = io.BytesIO()
    out.save(b, "PNG", optimize=True)
    return b.getvalue()

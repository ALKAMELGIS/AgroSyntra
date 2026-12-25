"""WhatsApp alerts and the daily weather brief.

Alerts: every warning / critical alert goes to the members who linked a verified WhatsApp number, filtered by their alert
types and minimum severity, worded in their language. The daily weather brief tells each farm what today and tomorrow bring
(heat, wind, rain, when spraying is possible) by WhatsApp and / or e-mail at the hour each person chose.
"""

from __future__ import annotations

import html as _html
import logging
import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Alert, AlertPreference, Farm, Field, Membership, Organization, User
from app.services import geo, locks, mailer, monitoring, weather, whatsapp
from app.services.season_report import texts as stx

log = logging.getLogger("agrosyntra.notify")
SEV = {"info": 0, "warning": 1, "critical": 2}
MAX_PER_RUN = 8  # per person; anything beyond is summarised in one message
DAYS = {"en": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], "ar": ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"]}

A = {  # (heading, details) per alert kind — Arabic; English uses the alert's own title and body
    "heat": ("حر شديد {when}: {v} °م", "{fields}. اسقِ في الصباح الباكر أو ليلاً، وتجنّب الرش والعمل في الحقل وقت الظهيرة."),
    "frost": ("خطر صقيع {when}: {v} °م", "{fields}. احمِ المحاصيل الحساسة، وفكّر في الري قبل الفجر."),
    "wind": ("رياح قوية {when}: {v} كم/س", "{fields}. أجّل الرش، وتفقّد المحاور وشباك التظليل."),
    "rain": ("أمطار غزيرة {when}: {v} مم", "{fields}. أوقف الري مؤقتاً، وأجّل التسميد والرش."),
    "vegetation_drop": ("تراجع النمو في {field}", "انخفض NDVI بمقدار {d} على {area} هكتار ({share}% من الحقل) في صورة {date}. افحص المنطقة ميدانياً."),
    "moisture_drop": ("تراجع رطوبة الأوراق في {field}", "انخفض NDMI بمقدار {d} على {area} هكتار ({share}% من الحقل) في صورة {date}. راجع الري."),
    "irrigation": ("اسقِ {field} الآن — ماء التربة {pct}%", "استهلكت منطقة الجذور {dep} من {taw} مم. هذا الأسبوع: {gross} مم ({vol} م³)."),
    "irrigation_critical": ("إجهاد مائي في {field} — ماء التربة {pct}%", "استهلكت منطقة الجذور {dep} من {taw} مم. هذا الأسبوع: {gross} مم ({vol} م³)."),
    "fleet_geofence": ("{asset} خرج من المزرعة", "افتح التطبيق لتتبعه مباشرة."),
    "fleet_idle": ("{asset} متوقف والمحرك يعمل", "{where} — تحقق إن كان يمكن إطفاء المحرك."),
    "fleet_fuel": ("وقود {asset} منخفض", "خطّط لإعادة التزود قبل أن يتوقف في الحقل."),
    "fleet_offline": ("{asset} توقف عن الإرسال أثناء العمل", "{where} — قد يكون المتتبع مفصولاً أو لا توجد تغطية."),
    "fleet_after_hours": ("{asset} يتحرك خارج ساعات العمل", "{where}. تحقق من سبب الاستخدام."),
    "fleet_work": ("{asset} أنهى عملاً في {field}", "سجّله كعملية في التطبيق."),
}
T = {
    "more": {"en": "{n} more alerts", "ar": "{n} تنبيهات أخرى"},
    "more_d": {"en": "Open AgroSyntra to see them all: {url}", "ar": "افتح AgroSyntra لرؤيتها كلها: {url}"},
    "open": {"en": "Open: {url}", "ar": "افتح: {url}"},
    "today": {"en": "today", "ar": "اليوم"},
    "tomorrow": {"en": "tomorrow", "ar": "غداً"},
    "code_h": {"en": "AgroSyntra verification code", "ar": "رمز التحقق من AgroSyntra"},
    "code_d": {"en": "Your code is {code}. It is valid for 10 minutes.", "ar": "رمزك هو {code}. صالح لمدة 10 دقائق."},
    "brief_h": {"en": "Weather today — {org}", "ar": "طقس اليوم — {org}"},
    "brief_h_first": {"en": "Your farm today — {org}", "ar": "مزرعتك اليوم — {org}"},
    "first": {"en": "First today", "ar": "أولويات اليوم"},
    "confirm_in_app": {"en": "Confirm each in the Advisor with one tap.", "ar": "أكّد كل واحدة من المستشار بضغطة."},
    "day_line": {"en": "{day}: high {tmax}° · low {tmin}° · wind up to {wind} km/h · rain {rain} mm", "ar": "{day}: العظمى {tmax}° · الصغرى {tmin}° · رياح حتى {wind} كم/س · مطر {rain} مم"},
    "spray": {"en": "Spraying possible {w}", "ar": "الرش ممكن {w}"},
    "no_spray": {"en": "No good spraying window today", "ar": "لا توجد نافذة مناسبة للرش اليوم"},
    "watch": {"en": "Watch", "ar": "انتبه"},
    "w_heat": {"en": "extreme heat", "ar": "حر شديد"},
    "w_frost": {"en": "frost risk", "ar": "خطر صقيع"},
    "w_wind": {"en": "strong wind", "ar": "رياح قوية"},
    "w_rain": {"en": "heavy rain", "ar": "أمطار غزيرة"},
    "fields": {"en": "Fields", "ar": "الحقول"},
    "unavailable": {"en": "forecast unavailable", "ar": "التوقعات غير متاحة"},
    "outside": {"en": "Outside your fields", "ar": "خارج حقولك"},
    "in": {"en": "In {f}", "ar": "في {f}"},
}


def t(key: str, lang: str, **kw) -> str:
    s = T[key].get(lang) or T[key]["en"]
    return s.format(**kw) if kw else s


def _when(day: str | None, created: datetime, lang: str, tz=None) -> str:
    """'today' / 'tomorrow' as the farm reads it: relative to the farm's local date when the message goes out."""
    if not day:
        return ""
    d = date.fromisoformat(day)
    ref = datetime.now(tz).date() if tz is not None else created.date()
    if d == ref:
        return t("today", lang)
    if d == ref + timedelta(days=1):
        return t("tomorrow", lang)
    return DAYS["ar" if lang == "ar" else "en"][d.weekday()]


def alert_message(a: Alert, lang: str, field_name: str = "", tz=None) -> tuple[str, str]:
    """(heading, details) of one alert in the person's language, with a link to the app."""
    web = get_settings().public_web_url.rstrip("/")
    url = f"{web}/fields/{a.field_id}?open=1" if a.field_id else f"{web}/fields"
    if lang != "ar" or a.kind not in A:
        return a.title, f"{a.body}\n{t('open', lang, url=url)}"
    d = a.data or {}
    soil, week = d.get("soil") or {}, d.get("week") or {}
    fname = field_name or d.get("field_name") or ""
    kw = {
        "when": _when(d.get("date"), a.created_at, lang, tz),
        "v": stx.n(d.get("value"), 0),
        "fields": d.get("fields") or fname,
        "field": fname,
        "d": stx.n(abs(d.get("mean_delta") or 0), 2),
        "area": stx.n(d.get("area_ha"), 1),
        "share": stx.n(d.get("share_pct"), 0),
        "date": stx.date(d.get("date"), "ar"),
        "pct": stx.n(soil.get("soil_water_pct"), 0),
        "dep": stx.n(soil.get("depletion_mm"), 0),
        "taw": stx.n(soil.get("taw_mm"), 0),
        "gross": stx.n(week.get("gross_mm"), 0),
        "vol": stx.n(week.get("volume_m3"), 0),
        "asset": d.get("asset") or "",
        "where": t("in", lang, f=d["field_name"]) if d.get("field_name") else t("outside", lang),
    }
    key = "irrigation_critical" if a.kind == "irrigation" and a.severity == "critical" else a.kind
    h, body = A[key]
    try:
        return h.format(**kw), f"{body.format(**kw)}\n{t('open', lang, url=url)}"
    except (KeyError, ValueError):
        return a.title, f"{a.body}\n{t('open', lang, url=url)}"


def _members(db: Session, org_id: uuid.UUID) -> list[tuple[User, dict, AlertPreference | None]]:
    rows = db.execute(
        select(User, AlertPreference)
        .join(Membership, Membership.user_id == User.id)
        .outerjoin(AlertPreference, (AlertPreference.user_id == User.id) & (AlertPreference.org_id == org_id))
        .where(Membership.org_id == org_id, User.is_active.is_(True))
    ).all()
    return [(u, {**monitoring.DEFAULT_PREFS, **((ap.prefs if ap else None) or {})}, ap) for u, ap in rows]


def _remember(ap: AlertPreference | None, **kw) -> None:
    if ap is not None:
        ap.prefs = {**(ap.prefs or {}), **kw}


# ------------------------------------------------------------------ alerts → WhatsApp
def dispatch_alerts(db: Session) -> dict:
    """Send new warning / critical alerts of the last 24 h to WhatsApp subscribers (one server at a time)."""
    if not whatsapp.configured(db):
        return {"skipped": "whatsapp not configured"}
    lock = locks.acquire(db, 727306)
    if lock is None:
        return {"skipped": "locked"}
    sent = failed = 0
    try:
        since = datetime.now(UTC) - timedelta(hours=24)
        pending = list(db.scalars(select(Alert).where(Alert.whatsapp_at.is_(None), Alert.created_at >= since, Alert.severity != "info").order_by(Alert.created_at)))
        by_org: dict = defaultdict(list)
        for a in pending:
            by_org[a.org_id].append(a)
        now = datetime.now(UTC)
        from app.services.fleet.alerts import org_timezone

        for org_id, alerts in by_org.items():
            tz = org_timezone(db, org_id)
            names = dict(db.execute(select(Field.id, Field.name).where(Field.org_id == org_id)).all())
            for user, p, ap in _members(db, org_id):
                to = p.get("whatsapp_phone")
                if not (p.get("whatsapp") and to):
                    continue
                lang = "ar" if p.get("lang") == "ar" else "en"
                mine = [a for a in alerts if p.get(monitoring.KIND_FOR_PREF.get(a.kind, a.kind), True) and SEV.get(a.severity, 0) >= SEV.get(p.get("whatsapp_min") or "warning", 1)]
                try:
                    for a in mine[:MAX_PER_RUN]:
                        h, body = alert_message(a, lang, names.get(a.field_id, ""), tz)
                        whatsapp.send(db, to, h, body, lang)
                        sent += 1
                    if len(mine) > MAX_PER_RUN:
                        whatsapp.send(db, to, t("more", lang, n=len(mine) - MAX_PER_RUN), t("more_d", lang, url=get_settings().public_web_url.rstrip("/") + "/fields"), lang)
                    if mine:
                        _remember(ap, whatsapp_error=None, whatsapp_last=now.isoformat())
                except whatsapp.WhatsAppError as e:
                    failed += 1
                    _remember(ap, whatsapp_error=str(e)[:300])
                    log.warning("whatsapp to user %s failed: %s", user.id, e)
            for a in alerts:
                a.whatsapp_at = now
            db.commit()
    finally:
        db.commit()
        locks.release(lock)
    return {"sent": sent, "failed": failed}


# ------------------------------------------------------------------ daily weather brief
def _windows(fc: dict, day: str) -> list[str]:
    """Spraying windows of one local day as 'hh:00–hh:00' ranges (daylight only)."""
    ok = {w["time"][11:13]: w["suitable"] for w in weather.spray_windows(fc, horizon_hours=72) if w["time"].startswith(day)}
    out, start, prev = [], None, None
    for h in range(5, 20):
        good = ok.get(f"{h:02d}", False)
        if good and start is None:
            start = h
        if not good and start is not None:
            out.append((start, h))
            start = None
        prev = h
    if start is not None:
        out.append((start, (prev or 19) + 1))
    return [f"{a:02d}:00–{b:02d}:00" for a, b in out if b - a >= 2][:3]


def build_brief(db: Session, org_id: uuid.UUID, lang: str, th: dict | None = None) -> dict:
    """Today / tomorrow per farm: temperatures, wind, rain, spraying windows and what to watch."""
    lang = "ar" if lang == "ar" else "en"
    org = db.get(Organization, org_id)
    th = th or monitoring.org_thresholds(db, org_id)
    fields = list(db.scalars(select(Field).where(Field.org_id == org_id, Field.status == "active")))
    farms = dict(db.execute(select(Farm.id, Farm.name).where(Farm.org_id == org_id)).all())
    groups: dict = defaultdict(list)
    for f in fields:
        groups[farms.get(f.farm_id) or t("fields", lang)].append(f)
    out = []
    for name, fs in sorted(groups.items())[:6]:
        cs = [geo.from_db(f.geom).centroid for f in fs]
        lat, lon = sum(c.y for c in cs) / len(cs), sum(c.x for c in cs) / len(cs)
        try:
            fc = weather.forecast(db, lat, lon)
        except Exception as e:  # noqa: BLE001 - provider down: say so instead of failing the whole brief
            log.info("brief forecast %s unavailable: %s", name, e)
            out.append({"farm": name, "lines": [t("unavailable", lang)], "watch": [], "spray": None})
            continue
        d = fc.get("daily") or {}
        days = (d.get("time") or [])[:2]
        lines, watch = [], []
        for i in range(len(days)):
            tmax, tmin, wind, rain = (((d.get(k) or []) + [None] * 7)[i] for k in ("temperature_2m_max", "temperature_2m_min", "wind_speed_10m_max", "precipitation_sum"))
            label = t("today" if i == 0 else "tomorrow", lang)
            lines.append(t("day_line", lang, day=label[:1].upper() + label[1:] if lang == "en" else label, tmax=stx.n(tmax, 0), tmin=stx.n(tmin, 0), wind=stx.n(wind, 0), rain=stx.n(rain, 0)))
            for k, hit in (
                ("heat", tmax is not None and tmax >= th["heat_c"]),
                ("frost", tmin is not None and tmin <= th["frost_c"]),
                ("wind", wind is not None and wind >= th["wind_kmh"]),
                ("rain", rain is not None and rain >= th["rain_mm"]),
            ):
                if hit:
                    watch.append(f"{t('w_' + k, lang)} {label}")
        win = _windows(fc, days[0]) if days else []
        out.append({"farm": name, "lines": lines, "watch": watch, "spray": t("spray", lang, w=("، " if lang == "ar" else ", ").join(win)) if win else t("no_spray", lang)})
    heading = t("brief_h", lang, org=org.name if org else "")
    try:
        from app.services.agent_actions import priorities_text

        first = priorities_text(db, org_id, lang)
    except Exception:  # noqa: BLE001 - the weather part still goes out
        db.rollback()
        log.info("brief priorities failed", exc_info=True)
        first = []
    if first:
        heading = t("brief_h_first", lang, org=org.name if org else "")
    parts = [f"{t('first', lang)}:\n" + "\n".join(f"{i}. {x}" for i, x in enumerate(first, 1)) + f"\n{t('confirm_in_app', lang)}"] if first else []
    for f in out:
        seg = [f"{f['farm']}:"] + f["lines"] + ([f["spray"]] if f["spray"] else []) + ([f"{t('watch', lang)}: " + ("، " if lang == "ar" else ", ").join(f["watch"])] if f["watch"] else [])
        parts.append("\n".join(seg))
    return {"heading": heading, "text": "\n\n".join(parts), "farms": out, "lang": lang, "first": first}


def brief_html(b: dict) -> str:
    rtl = b["lang"] == "ar"
    e = _html.escape
    al = "right" if rtl else "left"
    blocks = []
    for f in b["farms"]:
        watch = (
            (
                f'<div style="margin-top:6px;padding:6px 10px;border-radius:8px;background:{stx.AMBER_BG};color:#93370D;font-size:13px">'
                f"{e(t('watch', b['lang']))}: {e(('، ' if rtl else ', ').join(f['watch']))}</div>"
            )
            if f["watch"]
            else ""
        )
        spray = f'<div style="margin-top:4px;font-size:13px;color:{stx.GREEN}">{e(f["spray"])}</div>' if f["spray"] else ""
        blocks.append(
            f'<div style="padding:12px 0;border-bottom:1px solid {stx.LINE}"><div style="font-weight:700;font-size:15px">{e(f["farm"])}</div>'
            + "".join(f'<div style="font-size:14px;margin-top:3px">{e(x)}</div>' for x in f["lines"])
            + spray
            + watch
            + "</div>"
        )
    if b.get("first"):
        items = "".join(f'<li style="margin:4px 0">{e(x)}</li>' for x in b["first"])
        blocks.insert(
            0,
            f'<div style="padding:12px 0;border-bottom:1px solid {stx.LINE}"><div style="font-weight:700;font-size:15px">{e(t("first", b["lang"]))}</div>'
            f'<ol style="margin:6px 0 0;padding-{"right" if rtl else "left"}:20px;font-size:14px">{items}</ol>'
            f'<div style="margin-top:4px;font-size:12px;color:{stx.MUTED}">{e(t("confirm_in_app", b["lang"]))}</div></div>',
        )
    return (
        f'<!doctype html><html lang="{b["lang"]}" dir="{"rtl" if rtl else "ltr"}"><head><meta charset="utf-8"></head>'
        f'<body style="margin:0;background:#F2F4F7;font-family:Segoe UI,Tahoma,Arial,sans-serif;color:{stx.INK}">'
        f'<table role="presentation" width="100%"><tr><td align="center" style="padding:20px 10px">'
        f'<table role="presentation" width="600" style="max-width:600px;width:100%;background:#fff;text-align:{al}">'
        f'<tr><td style="background:{stx.BRAND};color:#fff;padding:18px 22px;font-size:20px;font-weight:700">{e(b["heading"])}</td></tr>'
        f'<tr><td style="padding:8px 22px 18px">{"".join(blocks)}</td></tr></table></td></tr></table></body></html>'
    )


def send_briefs(db: Session, now: datetime | None = None, *, only_user: uuid.UUID | None = None, force: bool = False) -> dict:
    """Send the weather brief to everyone whose chosen hour has come today (local time of the organisation)."""
    from app.services.fleet.alerts import org_timezone

    now = now or datetime.now(UTC)
    lock = None if force else locks.acquire(db, 727307)
    if not force and lock is None:
        return {"skipped": "locked"}
    sent = failed = 0
    try:
        q = select(AlertPreference).where(AlertPreference.prefs["weather_brief"].as_boolean().is_(True))
        if only_user:
            q = select(AlertPreference).where(AlertPreference.user_id == only_user)
        cache: dict = {}
        for ap in list(db.scalars(q)):
            p = {**monitoring.DEFAULT_PREFS, **(ap.prefs or {})}
            local = now.astimezone(org_timezone(db, ap.org_id))
            today = local.date().isoformat()
            hour = float(p.get("weather_brief_hour") or 6)
            if not force and (p.get("weather_brief_last") == today or not hour <= local.hour + local.minute / 60 < hour + 3):
                continue
            user = db.get(User, ap.user_id)
            if user is None or not user.is_active:
                continue
            lang = "ar" if p.get("lang") == "ar" else "en"
            key = (ap.org_id, lang)
            if key not in cache:
                cache[key] = build_brief(db, ap.org_id, lang)
            b = cache[key]
            errors = []
            if p.get("weather_brief_whatsapp") and p.get("whatsapp_phone") and whatsapp.configured(db):
                try:
                    whatsapp.send(db, p["whatsapp_phone"], b["heading"], b["text"], lang)
                    sent += 1
                except whatsapp.WhatsAppError as e:
                    errors.append(str(e))
            if p.get("weather_brief_email") and mailer.configured(db):
                try:
                    mailer.send(db, [user.email], b["heading"], b["text"], brief_html(b))
                    sent += 1
                except Exception as e:  # noqa: BLE001 - recorded for the person to see
                    errors.append(str(e))
            failed += bool(errors)
            ap.prefs = {**(ap.prefs or {}), "weather_brief_last": today, "weather_brief_error": "; ".join(errors)[:300] or None}
            db.commit()
    finally:
        if not force:
            db.commit()
            locks.release(lock)
    return {"sent": sent, "failed": failed}

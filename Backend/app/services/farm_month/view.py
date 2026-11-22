"""Farm month — the fields ranked by how much they need the owner, each with one reason; worded once for PDF and Excel."""

from __future__ import annotations

from app.services.farm_month.data import WATER_SCORE
from app.services.season_report import texts as stx

n = stx.n
MONTHS = {"en": stx.MONTHS["en"], "ar": stx.MONTHS["ar"]}
T: dict[str, dict[str, str]] = {
    "title": {"en": "Farm month", "ar": "شهر المزرعة"},
    "subtitle": {"en": "{org} · {m} {y}", "ar": "{org} · {m} {y}"},
    "running": {"en": "Farm month · {m} {y}", "ar": "شهر المزرعة · {m} {y}"},
    "footer": {"en": "AgroSyntra · {org} · prepared {d}", "ar": "AgroSyntra · {org} · أُعدّ في {d}"},
    "lead_ok": {"en": "No field needs special attention this month.", "ar": "لا يحتاج أي حقل اهتماماً خاصاً هذا الشهر."},
    "lead_n": {"en": "{k} of {n} fields need you first; they are at the top of the list.", "ar": "{k} من {n} حقول تحتاجك أولاً؛ هي في أعلى القائمة."},
    "k_fields": {"en": "Fields", "ar": "الحقول"},
    "k_attention": {"en": "Need attention", "ar": "تحتاج اهتماماً"},
    "k_alerts": {"en": "Alerts this month", "ar": "تنبيهات الشهر"},
    "k_water": {"en": "Water applied", "ar": "الماء المضاف"},
    "k_water_sub": {"en": "logged irrigations", "ar": "الري المسجّل"},
    "k_alerts_sub": {"en": "{c} urgent", "ar": "{c} عاجلة"},
    "fields": {"en": "Fields, the most urgent first", "ar": "الحقول، الأكثر إلحاحاً أولاً"},
    "col_field": {"en": "Field", "ar": "الحقل"},
    "col_crop": {"en": "Crop", "ar": "المحصول"},
    "col_ndvi": {"en": "NDVI · change", "ar": "NDVI · التغير"},
    "col_water": {"en": "Soil water", "ar": "رطوبة التربة"},
    "col_alerts": {"en": "Alerts", "ar": "تنبيهات"},
    "col_work": {"en": "Work done · planned", "ar": "أعمال منجزة · مخططة"},
    "col_why": {"en": "Why it is here", "ar": "سبب الترتيب"},
    "r_stress": {"en": "Water stress now", "ar": "إجهاد مائي الآن"},
    "r_irrigate_now": {"en": "Needs irrigation now", "ar": "يحتاج رياً الآن"},
    "r_irrigate_soon": {"en": "Irrigation due in 2 days", "ar": "الري خلال يومين"},
    "r_critical": {"en": "{k} urgent drop alert(s)", "ar": "تنبيهات تراجع عاجلة: {k}"},
    "r_warning": {"en": "{k} drop alert(s) to check", "ar": "تنبيهات تراجع للفحص: {k}"},
    "r_ndvi": {"en": "Vegetation fell {d} this month", "ar": "تراجع النمو {d} هذا الشهر"},
    "r_noimg": {"en": "No clear image this month", "ar": "لا صورة صافية هذا الشهر"},
    "r_ok": {"en": "On track", "ar": "على المسار"},
    "weather": {"en": "The month's weather", "ar": "طقس الشهر"},
    "wx_line": {
        "en": "Rain {r} mm (normal {rn} mm) · average high {tx} °C (normal {txn} °C) · average low {tn} °C · {h} days at 40 °C or more",
        "ar": "المطر {r} مم (المعتاد {rn} مم) · متوسط العظمى {tx} °م (المعتاد {txn} °م) · متوسط الصغرى {tn} °م · {h} أيام بلغت 40 °م أو أكثر",
    },
    "wx_none": {"en": "Weather unavailable for this month", "ar": "الطقس غير متاح لهذا الشهر"},
    "sources": {
        "en": "Sources: Sentinel-2 clear images · alerts of AgroSyntra monitoring · FAO-56 soil water model · ERA5 weather, normal = same month of the last 5 years.",
        "ar": "المصادر: صور Sentinel-2 صافية · تنبيهات مراقبة AgroSyntra · نموذج رطوبة التربة FAO-56 · طقس ERA5، والمعتاد = نفس الشهر في آخر 5 سنوات.",
    },
    "w_stress": {"en": "stress", "ar": "إجهاد"},
    "w_irrigate_now": {"en": "irrigate now", "ar": "ري الآن"},
    "w_irrigate_soon": {"en": "irrigate soon", "ar": "ري قريباً"},
    "w_ok": {"en": "ok", "ar": "جيد"},
}


def t(key: str, lang: str, **kw) -> str:
    s = T[key].get(lang) or T[key]["en"]
    return s.format(**kw) if kw else s


def build(d: dict, lang: str = "en") -> dict:
    ar = lang == "ar"
    y, m = (int(x) for x in d["month"]["first"].split("-")[:2])
    mname = MONTHS["ar" if ar else "en"][m - 1]
    rows = []
    for f in d["fields"]:
        a, w, n0, n1 = f["alerts"], f["water"], f["ndvi_start"], f["ndvi_end"]
        delta = n1["mean"] - n0["mean"] if n0 and n1 else None
        score, why = 0.0, []
        if w and w["status"] in WATER_SCORE:
            score += WATER_SCORE[w["status"]]
            why.append(t(f"r_{w['status']}", lang))
        if a["critical"]:
            score += 3 * a["critical"]
            why.append(t("r_critical", lang, k=a["critical"]))
        if a["warning"]:
            score += a["warning"]
            why.append(t("r_warning", lang, k=a["warning"]))
        if delta is not None and delta <= -0.05:
            score += 2 + abs(delta) * 10
            why.append(t("r_ndvi", lang, d=n(delta, 2)))
        if not n1:
            score += 0.5
            why.append(t("r_noimg", lang))
        status = "alert" if score >= 4 else "watch" if score >= 1 else "good"
        rows.append(
            {
                **f,
                "crop_label": stx.crop(f["crop"], lang) if f["crop"] else "—",
                "ndvi_text": "—" if not n1 else f"{n(n1['mean'], 2)} · {n(delta, 2, sign=True)}" if delta is not None else n(n1["mean"], 2),
                "water_text": "—" if not w else f"{n(w['soil_water_pct'], 0)} % · {t('w_' + (w['status'] if w['status'] in WATER_SCORE else 'ok'), lang)}",
                "alerts_text": str(a["critical"] + a["warning"]) if a["critical"] + a["warning"] else "—",
                "work_text": f"{f['ops_done']} · {f['ops_planned']}",
                "why": " · ".join(why[:2]) if why else t("r_ok", lang),
                "score": round(score, 2),
                "status": status,
            }
        )
    rows.sort(key=lambda r: (-r["score"], r["name"]))
    need = sum(1 for r in rows if r["status"] != "good")
    crit = sum(r["alerts"]["critical"] for r in rows)
    total_alerts = sum(r["alerts"]["critical"] + r["alerts"]["warning"] for r in rows)
    m3 = sum(r["applied_m3"] for r in rows)
    ha = "هكتار" if ar else "ha"
    kpis = [
        {"label": t("k_fields", lang), "value": str(len(rows)), "sub": f"{n(sum(r['area_ha'] for r in rows), 0)} {ha}", "tone": None},
        {"label": t("k_attention", lang), "value": str(need), "sub": " ", "tone": "watch" if need else "good"},
        {"label": t("k_alerts", lang), "value": str(total_alerts), "sub": t("k_alerts_sub", lang, c=crit), "tone": "watch" if crit else None},
        {"label": t("k_water", lang), "value": f"{n(m3, 0)} {'م³' if ar else 'm³'}", "sub": t("k_water_sub", lang), "tone": None},
    ]
    wx = d["weather"]
    wline = t("wx_none", lang)
    if wx:
        nm = wx.get("normal") or {}
        wline = t("wx_line", lang, r=n(wx["rain_mm"], 0), rn=n(nm.get("rain_mm"), 0), tx=n(wx["tmax_c"], 1), txn=n(nm.get("tmax_c"), 1), tn=n(wx["tmin_c"], 1), h=wx["hot_days"])
    return {
        "title": t("title", lang),
        "subtitle": t("subtitle", lang, org=d["org"], m=mname, y=y),
        "running": t("running", lang, m=mname, y=y),
        "footer": t("footer", lang, org=d["org"], d=stx.date(d["today"], lang)),
        "lead": t("lead_n", lang, k=need, n=len(rows)) if need else t("lead_ok", lang),
        "status": "alert" if crit else "watch" if need else "good",
        "kpis": kpis,
        "rows": rows,
        "weather": wline,
        "sources": t("sources", lang),
        "h": {k: t(k, lang) for k in ("fields", "weather", "col_field", "col_crop", "col_ndvi", "col_water", "col_alerts", "col_work", "col_why")},
    }

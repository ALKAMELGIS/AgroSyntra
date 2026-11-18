"""Field report — what is shown, worded once for PDF, Word and Excel."""

from __future__ import annotations

from datetime import date

from app.services.field_report.chart import ndvi_chart
from app.services.field_report.texts import T, advice, t
from app.services.season_report import texts as stx

SEV_STATUS = {"critical": "alert", "warning": "watch", "info": "good"}
SOIL = [("ph", "pH", "pH", ""), ("om", "Organic matter", "المادة العضوية", "%"), ("p", "Phosphorus", "الفوسفور", "mg/kg"), ("k", "Potassium", "البوتاسيوم", "mg/kg"), ("n", "Nitrate-N", "النترات", "mg/kg")]


def build(d: dict, lang: str = "en") -> dict:
    ar = lang == "ar"
    ha = "هكتار" if ar else "ha"
    dt = stx.date
    f, crop = d["field"], d["crop"]
    period = d["season"] or t("all_seasons", lang)

    # ---- verdict: a sudden drop only calls for action while it is recent (30 days before the latest image)
    recs, past = [], []
    last = date.fromisoformat(d["latest"]["date"]) if d["latest"] else None
    for r in d["advice"]:
        if r.get("topic") == "vegetation_drop" and last and (last - date.fromisoformat(r["params"]["date"])).days > 30:
            past.append(r["params"]["date"])
        else:
            recs.append(r)
    if past:
        dates = ("، " if ar else ", ").join(dt(x, lang) for x in past[:4])
        recs.append({"severity": "info", "topic": "past_drops", "message": t("past_drops" if len(past) > 1 else "past_drop", lang, k=len(past), dates=dates)})
    sev = {r.get("severity") for r in recs}
    status = "nodata" if not d["latest"] else "alert" if "critical" in sev else "watch" if "warning" in sev else "good"
    problems = [r for r in recs if r.get("severity") in ("critical", "warning")]
    lead = advice(problems[0], lang, dt) if problems else t("lead_nodata" if status == "nodata" else "lead_ok", lang)

    # ---- tiles
    lt, tr = d["latest"], d["trend"]
    trend_txt = (t("rising", lang, v=stx.n(tr, 3, sign=True)) if tr > 0.01 else t("falling", lang, v=stx.n(tr, 3)) if tr < -0.01 else t("steady", lang)) if tr is not None else ""
    nd = d["latest_ndmi"]
    wx = d["weather"]
    tiles = [
        {
            "label": t("ndvi_tile", lang),
            "value": stx.n(lt["mean"], 2) if lt else "—",
            "sub": " · ".join(x for x in [t("on_date", lang, d=dt(lt["date"], lang)) if lt else "", trend_txt] if x) or " ",
            "tone": None if not lt else "watch" if (tr is not None and tr < -0.03) or lt["mean"] < 0.3 else "good",
        },
        {
            "label": t("ndmi_tile", lang),
            "value": stx.n(nd["mean"], 2) if nd else "—",
            "sub": t("on_date", lang, d=dt(nd["date"], lang)) if nd else " ",
            "tone": None if not nd else "watch" if nd["mean"] < 0 else None,
        },
        {
            "label": t("rain_tile", lang),
            "value": f"{stx.n(wx['precipitation_mm'], 0)} {'مم' if ar else 'mm'}" if wx else "—",
            "sub": t("since", lang, d=dt(wx["start"], lang)) if wx else t("no_weather", lang),
            "tone": None,
        },
        {"label": t("gdd_tile", lang), "value": stx.n(wx["gdd"], 0) if wx else "—", "sub": t("base", lang, t=stx.n(wx["base_temp"], 0)) if wx else " ", "tone": None},
    ]

    # ---- advice list
    todo = [{"status": SEV_STATUS.get(r.get("severity"), "good"), "label": t(f"sev_{r.get('severity', 'info')}", lang), "text": advice(r, lang, dt)} for r in recs]

    # ---- zones
    total = sum(z["area_ha"] for z in d["zones"]) or 1
    nz = len(d["zones"])
    zones, has_uniform = [], any(z.get("homogeneity_pct") is not None for z in d["zones"])
    for z in d["zones"]:
        k = z["zone_class"]
        tag = f" ({t('lowest', lang)})" if k == 1 and nz > 1 else f" ({t('highest', lang)})" if k == nz and nz > 1 else ""
        zones.append(
            {
                "name": t("zone_name", lang, k=k) + tag,
                "area": stx.n(z["area_ha"], 1),
                "share": f"{stx.n(z['area_ha'] / total * 100, 0)}%",
                "level": stx.n(z["mean_value"], 2),
                "uniform": f"{stx.n(z['homogeneity_pct'], 0)}%" if z.get("homogeneity_pct") is not None else "—",
                "k": k,
            }
        )

    # ---- soil
    soil = []
    if d["soil"]:
        for key, en, a, u in SOIL:
            if key in d["soil"]["means"]:
                soil.append(
                    {
                        "label": a if ar else en,
                        "value": f"{stx.n(d['soil']['means'][key], 1)}{(' ' + stx.unit(u, lang)) if u and u != '%' else u}",
                        "sub": t("soil_sub", lang, k=d["soil"]["samples"]),
                        "tone": None,
                    }
                )
        soil = soil[:5]

    # ---- operations
    ops = []
    for o in d["operations"]:
        inputs = ("، " if ar else ", ").join(
            f"{i.get('product') or ''} {stx.n(i.get('rate'), 0) if isinstance(i.get('rate'), (int, float)) else (i.get('rate') or '')} {stx.unit(i.get('unit') or '', lang)}".strip()
            for i in o["inputs"]
            if i.get("product")
        ) or "—"
        ops.append(
            {
                "date": dt(o["date"], lang) or "—",
                "kind": stx.op(o["kind"], lang),
                "status": o["status"],
                "status_label": t(f"op_{o['status']}", lang) if f"op_{o['status']}" in T else o["status"],
                "area": stx.n(o["area_ha"], 1) if o.get("area_ha") else "—",
                "inputs": inputs,
                "cost": stx.money(o["cost"], o.get("currency") or "", lang) if o.get("cost") else "—",
            }
        )

    meta = " · ".join(
        x
        for x in [
            stx.crop(crop["crop"], lang) if crop and crop.get("crop") else "",
            (crop or {}).get("variety") or "",
            f"{stx.n(f['area_ha'], 1)} {ha}",
            t("sown", lang, d=dt(crop["sowing_date"], lang)) if crop and crop.get("sowing_date") else "",
        ]
        if x
    )
    lg = {"weak": t("weak", lang), "strong": t("strong", lang)}
    return {
        "lang": lang,
        "rtl": ar,
        "title": t("title", lang),
        "org": d["org"],
        "field": f["name"],
        "period": period,
        "subtitle": f"{d['org']} · {f['name']} · {period} · {t('generated', lang, d=dt(d['generated'], lang))}",
        "running": f"{t('title', lang)} · {f['name']} · {period}",
        "footer": stx.t("footer", lang),
        "status": status,
        "status_label": t(f"status_{status}", lang),
        "meta": meta,
        "lead": lead,
        "tiles": tiles,
        "chart": ndvi_chart(d["ndvi"], d["anomalies"], lang),
        "chart_key": t("chart_key", lang),
        "latest_image": d["latest_image"]["png"] if d["latest_image"] else None,
        "latest_caption": t("latest_map", lang, d=dt(d["latest_image"]["date"], lang)) if d["latest_image"] else "",
        "legend": lg,
        "todo": todo,
        "zones": zones,
        "zone_image": d["zone_image"],
        "soil": soil,
        "ops": ops,
        "notes": [t(k, lang) for k in ("note_1", "note_2", "note_3", "note_4")],
        "h": {k: t(k, lang) for k in ("at_a_glance", "condition", "chart_title", "todo", "zones", "zones_none", "soil", "ops", "ops_none", "how_to_read", "todo_none", "comment")},
        "cols_zones": [t("col_zone", lang), t("col_area", lang), t("col_share", lang), t("col_level", lang)] + ([t("col_uniform", lang)] if has_uniform else []),
        "cols_ops": [t("col_date", lang), t("col_op", lang), t("col_status", lang), t("col_area", lang), t("col_inputs", lang), t("col_cost", lang)],
    }

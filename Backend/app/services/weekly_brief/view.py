"""Weekly field brief — what the page says, worded once for the PDF, Excel, the e-mail, WhatsApp and the app."""

from __future__ import annotations

from datetime import date

from app.services.field_report.texts import advice
from app.services.season_report import texts as stx
from app.services.weekly_brief.texts import t

WD = {"en": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "ar": ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"]}
n = stx.n


def _day(iso: str, lang: str, with_date: bool = True) -> str:
    d = date.fromisoformat(iso[:10])
    wd = WD["ar" if lang == "ar" else "en"][d.weekday()]
    return f"{wd} {d.day}" if with_date else wd


def ltr(s: str) -> str:
    """A time range or a value with its unit, kept left-to-right inside Arabic text."""
    return f"\u2066{s}\u2069"


def _signed(v: float | None) -> str:
    return "—" if v is None else n(v, 2, sign=True)


def build(d: dict, lang: str = "en") -> dict:
    ar = lang == "ar"
    mm = "مم" if ar else "mm"
    dt = stx.date
    f, crop, w, days, nd, st = d["field"], d["crop"], d["water"], d["days"], d["ndvi"], d["stage"]
    today = date.fromisoformat(d["today"])
    tasks: list[dict] = []

    # ---- water
    refill_line = None
    if w:
        soil = w["soil"]
        refill_line = round(100 * (1 - soil["raw_mm"] / soil["taw_mm"])) if soil.get("taw_mm") else None
        wk, sch = w["week"], w["schedule"]
        if w["status"] in ("stress", "irrigate_now", "irrigate_soon") and wk["gross_mm"] > 0:
            if sch.get("type") == "pivot":
                speed = t("t_speed", lang, s=n(sch["speed_pct"], 0)) if sch.get("speed_pct") else ""
                k = sch.get("passes") or 1
                passes = t("passes_1", lang) if k == 1 else t("passes_2", lang) if k == 2 else t("passes_n", lang, n=k)
                text = t("t_irrigate_pivot", lang, mm=n(wk["gross_mm"], 0), passes=passes, speed=speed)
            else:
                hours = t("t_hours", lang, h=n(sch["hours_per_day"], 1)) if sch.get("hours_per_day") else ""
                text = t("t_irrigate_daily", lang, mm=n(sch.get("gross_mm_per_day"), 1), hours=hours)
            when = t("when_now", lang) if w["status"] != "irrigate_soon" else _day(w["next_irrigation"], lang)
            tasks.append(
                {
                    "when": when,
                    "text": text,
                    "why": t("t_irrigate_why", lang, etc=n(wk["etc_mm"], 0), rain=n(wk["eff_rain_mm"], 0), refill=n(wk["refill_mm"], 0)),
                    "figure": f"≈ {n(wk['volume_m3'], 0)} {'م³' if ar else 'm³'}",
                    "tone": "water",
                }
            )
        else:
            nxt = w.get("next_irrigation")
            tasks.append(
                {
                    "when": t("when_week", lang),
                    "text": t("t_no_irrigation", lang, d=_day(nxt, lang) if nxt else dt(d["week"]["end"], lang)),
                    "why": t("t_no_irrigation_why", lang, p=n(soil["soil_water_pct"], 0), r=refill_line if refill_line is not None else "—"),
                    "figure": "",
                    "tone": "ok",
                }
            )

    # ---- spraying
    good = [x for x in days if (x.get("spray") or {}).get("start")]
    if days:
        hours = sum((x.get("spray") or {}).get("hours", 0) for x in days)
        if good:
            g = good[0]
            a, b = (ltr(g["spray"]["start"]), ltr(g["spray"]["end"])) if ar else (g["spray"]["start"], g["spray"]["end"])
            tasks.append({"when": _day(g["date"], lang), "text": t("t_spray", lang, day=_day(g["date"], lang, False), a=a, b=b), "why": t("t_spray_why", lang, n=hours), "figure": "", "tone": "ok"})
        else:
            tasks.append({"when": t("when_week", lang), "text": t("t_no_spray", lang), "why": t("t_no_spray_why", lang), "figure": "", "tone": None})

    # ---- what the images flag (a sudden drop counts while it is recent)
    last = date.fromisoformat(nd["latest"]["date"]) if nd["latest"] else None
    flags = [r for r in d["advice"] if r.get("severity") in ("critical", "warning") and not (r.get("topic") == "vegetation_drop" and last and (last - date.fromisoformat(r["params"]["date"])).days > 30)]
    for r in flags[:2]:
        tasks.append({"when": t("when_week", lang), "text": t("t_scout", lang), "why": advice(r, lang, dt), "figure": "", "tone": "risk" if r["severity"] == "critical" else "watch"})

    # ---- the next crop stage, when it is close
    if st and st.get("next") and st.get("next_eta") and (date.fromisoformat(st["next_eta"]) - today).days <= 21:
        name = st["next"][2] if ar else st["next"][1]
        tasks.append({"when": _day(st["next_eta"], lang), "text": t("t_stage", lang, stage=name), "why": t("t_stage_why", lang, d=dt(st["next_eta"], lang), gdd=n(st["next"][3], 0)), "figure": "", "tone": None})
    if nd.get("age_days") is not None and nd["age_days"] > 14:
        tasks.append({"when": t("when_week", lang), "text": t("t_image", lang), "why": t("t_image_why", lang, n=nd["age_days"]), "figure": "", "tone": None})

    # ---- verdict: water first (it cannot wait), then what the images show
    ws = w["status"] if w else None
    crit = any(r["severity"] == "critical" for r in flags)
    if ws == "stress":
        status, head, why = "alert", t("v_water_stress", lang), t("why_water_stress", lang)
    elif ws == "irrigate_now":
        status, head, why = "watch", t("v_water_now", lang), t("why_water_now", lang, etc=n(w["week"]["etc_mm"], 0))
    elif crit:
        status, head, why = "alert", t("v_check", lang), advice(flags[0], lang, dt)
    elif ws == "irrigate_soon":
        status, head, why = "watch", t("v_water_soon", lang), t("why_water_soon", lang, d=_day(w["next_irrigation"], lang))
    elif flags:
        status, head, why = "watch", t("v_check", lang), advice(flags[0], lang, dt)
    elif not nd["latest"]:
        status, head, why = "nodata", t("v_nodata", lang), t("why_nodata", lang)
    else:
        status, head, why = "good", t("v_ok", lang), t("why_ok", lang)

    # ---- the field now
    tiles = []
    if st and st.get("table"):
        done = st.get("done")
        value = (done[2] if ar else done[1]) if done else t("before_stage", lang, s=(st["next"][2] if ar else st["next"][1])) if st.get("next") else t("sown", lang)
        sub = [t("gdd_since", lang, g=n(st.get("gdd"), 0))]
        if st.get("next") and st.get("next_eta"):
            sub.append(t("next_eta", lang, s=st["next"][2] if ar else st["next"][1], d=_day(st["next_eta"], lang)))
        tiles.append({"label": t("k_stage", lang), "value": value, "sub": " · ".join(sub), "tone": None})
    elif st:
        tiles.append({"label": t("k_stage", lang), "value": stx.crop(crop["crop"], lang) if crop else "—", "sub": t("sown_days", lang, n=st["days"]), "tone": None})
    else:
        tiles.append({"label": t("k_stage", lang), "value": stx.crop(crop["crop"], lang) if crop and crop.get("crop") else "—", "sub": t("no_crop", lang), "tone": None})
    lt = nd["latest"]
    if lt:
        dw = lt["mean"] - nd["prev"]["mean"] if nd["prev"] else None
        dy = lt["mean"] - nd["last_year"]["mean"] if nd["last_year"] else None
        sub = [x for x in [t("vs_week", lang, v=_signed(dw)) if dw is not None else "", t("vs_year", lang, v=_signed(dy), y=nd["last_year"]["date"][:4]) if dy is not None else ""] if x]
        tiles.append(
            {
                "label": t("k_ndvi", lang),
                "value": n(lt["mean"], 2),
                "sub": " · ".join(sub) or t("img_date", lang, d=dt(lt["date"], lang)),
                "tone": "watch" if (dw is not None and dw < -0.05) else "good" if (dw is not None and dw > 0.02) else None,
            }
        )
    else:
        tiles.append({"label": t("k_ndvi", lang), "value": "—", "sub": t("no_image", lang), "tone": None})
    if w:
        p = w["soil"]["soil_water_pct"]
        tiles.append(
            {
                "label": t("k_soil", lang),
                "value": f"{n(p, 0)} %",
                "sub": t("refill_at", lang, r=refill_line) if refill_line is not None else " ",
                "tone": "watch" if refill_line is not None and p is not None and p <= refill_line else "good",
            }
        )
    if days:
        rain = sum(x.get("rain_mm") or 0 for x in days)
        et0 = sum(x.get("et0_mm") or 0 for x in days)
        wet = sum(1 for x in days if (x.get("rain_mm") or 0) >= 1)
        tiles.append({"label": t("k_week", lang), "value": f"{n(rain, 0)} · {n(et0, 0)} {mm}", "sub": t("wet_week", lang, n=wet) if wet else t("dry_week", lang), "tone": None})

    week_rows = [
        {
            "date": x["date"],
            "day": _day(x["date"], lang, False),
            "dom": date.fromisoformat(x["date"]).day,
            "tmax": x.get("tmax"),
            "tmin": x.get("tmin"),
            "rain": x.get("rain_mm"),
            "rain_prob": x.get("rain_prob"),
            "et0": x.get("et0_mm"),
            "wind": x.get("wind_max_kmh"),
            "spray_hours": (x.get("spray") or {}).get("hours", 0),
            "spray": (x.get("spray") or {}).get("start"),
            "soil_water_pct": x.get("soil_water_pct"),
        }
        for x in days
    ]

    src_stage = st["table"]["source"] if st and st.get("table") else "—"
    sources = t("src", lang, img=dt(lt["date"], lang) if lt else "—", wx=(d.get("weather_provider") or "—").replace("open-meteo", "Open-Meteo / ERA5"), kc=(w or {}).get("kc_source", "—"), st=src_stage)
    wk = d["week"]
    numbered = [{**x, "n": i} for i, x in enumerate(tasks, 1)]
    whatsapp = "\n".join([t("wa_head", lang, field=f["name"], verdict=head)] + [f"{x['n']}. {x['text']} — {x['when']}" for x in numbered[:4]]).replace("\u2066", "").replace("\u2069", "")
    return {
        "title": t("title", lang),
        "subtitle": t("subtitle", lang, field=f["name"], w=wk["iso"], a=dt(wk["start"], lang), b=dt(wk["end"], lang)),
        "running": t("running", lang, field=f["name"]),
        "footer": t("footer", lang, org=d["org"], d=dt(d["today"], lang)),
        "field": f["name"],
        "meta": " · ".join(x for x in [d["org"], stx.crop(crop["crop"], lang) if crop and crop.get("crop") else "", f"{n(f['area_ha'], 1)} {'هكتار' if ar else 'ha'}"] if x),
        "status": status,
        "status_label": t(f"st_{status}", lang),
        "headline": head,
        "why": why,
        "tasks": numbered,
        "tiles": tiles,
        "week_rows": week_rows,
        "latest_image": d.get("latest_image"),
        "image_caption": f"{t('where', lang)} · {dt(lt['date'], lang)}" if lt else t("no_image", lang),
        "sources": sources,
        "whatsapp": whatsapp,
        "h": {k: t(k, lang) for k in ("this_week", "the_field", "where", "next7", "sources", "legend", "no_forecast", "spray_ok")},
    }

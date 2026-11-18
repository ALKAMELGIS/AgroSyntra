"""Season report — what is shown, worded once for every format.

PDF, Word and Excel only style this structure, so the three files always say exactly the same thing in the same order.
"""

from __future__ import annotations

import re

from app.services.season_report import texts as tx
from app.services.season_report.texts import t


def _tone(v, good_if=lambda x: x >= 0):
    return None if v is None else "good" if good_if(v) else "watch"


def _actions(d: dict, lang: str) -> list[str]:
    out, groups = [], {"trial": [], "upload": []}
    for a in d["actions"]:
        if a["action"] in groups:
            groups[a["action"]].append(a["field"])
        else:
            out.append(tx.action_text(a, lang))
    sep = "، " if lang == "ar" else ", "
    for k in ("trial", "upload"):  # one line per kind of chore, listing the fields, instead of the same sentence per field
        names = groups[k]
        if len(names) == 1:
            out.append(t(f"act_{k}", lang, field=names[0]))
        elif names:
            out.append(t(f"act_{k}_many", lang, fields=sep.join(names)))
    return out or [t("act_none", lang)]


def _zone_name(z: dict, lang: str) -> str:
    nm = z.get("name") or ""
    return f"{t('col_zone', lang)} {z['zone_class']}" if not nm or re.fullmatch(r"Zone \d+", nm) else nm


def build(d: dict, lang: str = "en") -> dict:
    tot = d["totals"]
    cur = tot.get("currency") or ""
    ha = "هكتار" if lang == "ar" else "ha"
    season = d["season"]["name"] if d["season"] else t("all_seasons", lang)

    # ---- headline figures
    saved = tot["inputs_saved"]
    if saved:
        money = sum(x["money"] for x in saved)
        flat = sum(x.get("flat") or 0 for x in saved)
        qty = sum(x["saved"] for x in saved)
        pct = qty / flat * 100 if flat and len({x["quantity_unit"] for x in saved}) == 1 else saved[0].get("pct")
        if money and abs(money) >= 100:
            sv, tone = tx.money(money, saved[0]["currency"], lang, sign=True), _tone(money)
        else:
            sv, tone = (f"{tx.n(pct, 1, sign=True)}%" if pct is not None else "—"), (_tone(pct, lambda x: x >= 0.5) if pct is not None and abs(pct) >= 0.5 else None)
        x0 = saved[0]
        ss = (
            t("same_as_uniform", lang, p=x0["name"])
            if abs(x0["saved"]) < 0.005 * max(x0.get("flat") or 1, 1)
            else t("of_flat", lang, p=x0["name"], s=tx.n(x0["saved"], 0, sign=True), f=tx.n(x0.get("flat"), 0), u=tx.unit(x0["quantity_unit"] or "", lang))
        )
    else:
        sv, ss, tone = "—", t("no_rx", lang), None
    gain = tot.get("vra_gain")
    kpis = [
        {
            "label": t("production", lang),
            "value": f"{tx.n(tot['production_t'], 0)} {tx.unit('t', lang)}",
            "sub": t("harvested_of", lang, h=tot["harvested_fields"], n=tot["fields"], a=tx.n(tot["harvested_ha"], 0)),
            "tone": None,
        },
        {"label": t("avg_yield", lang), "value": f"{tx.n(tot['mean_t_ha'], 2)} {tx.unit('t/ha', lang)}" if tot["mean_t_ha"] is not None else "—", "sub": t("across_harvested", lang), "tone": None},
        {"label": t("input_saved", lang), "value": sv, "sub": ss, "tone": tone},
        {
            "label": t("vra_earned", lang),
            "value": tx.money(gain, cur, lang, sign=True) if gain is not None else "—",
            "sub": t("per_ha", lang, v=tx.money(tot["vra_gain_ha"], cur, lang, sign=True)) if gain is not None else t("needs_trial", lang),
            "tone": _tone(gain),
        },
    ]

    # ---- results by field
    results = [
        {
            "status": f["status"],
            "status_label": t(f"status_{f['status']}", lang),
            "name": f["name"],
            "crop": tx.crop(f["crop"], lang) or "—",
            "area": tx.n(f["area_ha"], 1),
            "yield": tx.n(f["harvest"]["mean_t_ha"], 2) if f["harvest"] else "—",
            "message": tx.message(f, lang),
        }
        for f in d["fields"]
    ]

    # ---- work done
    ops = tot.get("operations") or {}
    ops_sub = " · ".join(f"{tx.op(k, lang)} {v}" for k, v in sorted(ops.items(), key=lambda kv: -kv[1])[:3]) or t("none_recorded", lang)
    work = [
        {"label": t("ops_tile", lang), "value": tx.n(tot["operations_total"], 0), "sub": ops_sub, "tone": None},
        {"label": t("hours_tile", lang), "value": tx.n(tot["machine_hours"], 0) if tot["machine_hours"] else "—", "sub": t("from_tracks", lang), "tone": None},
        {"label": t("covered_tile", lang), "value": f"{tx.n(tot['machine_ha'], 0)} {ha}" if tot["machine_ha"] else "—", "sub": t("from_tracks", lang), "tone": None},
    ]

    # ---- one page per harvested field
    pages = []
    for f in d["fields"]:
        h = f["harvest"]
        if not h:
            continue
        e, tr = f["economics"], f["trial"]
        vs = h.get("vs_expected_pct")
        g = e["totals"]["vra_gain_ha"] if e else None
        ecur = e["currency"] if e else cur
        figures = [
            {
                "label": t("avg_yield", lang),
                "value": f"{tx.n(h['mean_t_ha'], 2)} {tx.unit('t/ha', lang)}",
                "sub": f"{tx.n(vs, 0, sign=True)}% · {t('col_expected', lang)}" if vs is not None else " ",
                "tone": _tone(vs, lambda x: x >= -5),
            },
            {"label": t("production", lang), "value": f"{tx.n(h['total_t'], 0)} {tx.unit('t', lang)}", "sub": f"{tx.n(f['area_ha'], 1)} {ha}", "tone": None},
            {
                "label": t("vra_earned", lang),
                "value": tx.money(g, ecur, lang, sign=True) if g is not None else "—",
                "sub": t("per_ha", lang, v="").strip() if g is not None else t("needs_trial", lang),
                "tone": _tone(g),
            },
            {
                "label": t("col_trial", lang),
                "value": f"{tx.n(tr['diff_t_ha'], 2, sign=True)} {tx.unit('t/ha', lang)}" if tr else "—",
                "sub": (t("indicative", lang) if not tr["reliable"] else t("vs_uniform", lang)) if tr else t("needs_trial", lang),
                "tone": None,
            },
        ]
        rx_title, rx_lines = None, []
        if f["rx"]:
            rx_title = f"{t('prescription', lang)}: {f['rx']['name']}" + ("" if f["rx"]["linked"] else f" {t('guessed', lang)}")
            for p in f["rx"]["products"]:
                if p.get("total") is not None:
                    rx_lines.append(t("used_vs_flat", lang, p=p["name"], u=tx.n(p["total"], 0), q=tx.unit(p.get("quantity_unit") or "", lang), d=tx.n(-(p.get("difference_pct") or 0), 1, sign=True)))
        else:
            rx_title = t("uniform", lang)
        if tr:
            rx_lines.append(t("trial_result", lang, s=tx.n(tr["diff_t_ha"], 2, sign=True)) + (f" {t('indicative', lang)}" if not tr["reliable"] else ""))
        ez = {z["zone_class"]: z for z in (e["zones"] if e else [])}
        u = e["product"]["unit"] if e else ""
        zones, reasons = [], []
        for z in f["zones"]:
            x = ez.get(z["zone_class"])
            zones.append(
                {
                    "name": _zone_name(z, lang),
                    "area": tx.n(z["area_ha"], 1),
                    "yield": tx.n(z["mean_t_ha"], 2),
                    "vs": f"{tx.n(z.get('vs_field_pct'), 0, sign=True)}%" if z.get("vs_field_pct") is not None else "—",
                    "rate": f"{tx.n(x['rate'], 0)} {tx.unit(u, lang)}" if x else "—",
                    "margin": tx.money(x["margin_ha"], ecur, lang) if x and x["margin_ha"] is not None else "—",
                    "next": tx.advice_text(x["advice"], u, lang) if x else "—",
                    "action": x["advice"]["action"] if x else None,
                }
            )
            if x and x["advice"]["action"] in ("increase", "decrease", "keep") and x["advice"].get("reason"):
                reasons.append(f"{_zone_name(z, lang)}: {tx.reason(x['advice']['reason'], lang)}")
        rng = h.get("range") or [h.get("p10"), h.get("p90")]
        pages.append(
            {
                "name": f["name"],
                "status": f["status"],
                "status_label": t(f"status_{f['status']}", lang),
                "meta": " · ".join(x for x in [tx.crop(f["crop"], lang), f"{tx.n(f['area_ha'], 1)} {ha}", t("harvested_on", lang, d=tx.date(h["date"], lang)) if h["date"] else ""] if x),
                "lead": tx.message(f, lang),
                "figures": figures,
                "rx_title": rx_title,
                "rx_lines": rx_lines,
                "image": f["image"],
                "legend": (
                    {"low": f"{tx.n(rng[0], 1)}", "high": f"{tx.n(rng[1], 1)}", "low_l": t("low", lang), "high_l": t("high", lang), "unit": tx.unit("t/ha", lang)} if rng and rng[0] is not None else None
                ),
                "zones": zones,
                "reasons": reasons,
            }
        )

    prices = ", ".join(f"{tx.crop(k.title(), lang) if lang != 'ar' else tx.crop(k, lang)} {tx.money(v, cur, lang) if cur else tx.n(v, 0)}" for k, v in (d.get("prices") or {}).items())
    return {
        "lang": lang,
        "rtl": lang == "ar",
        "title": t("title", lang),
        "org": d["org"],
        "season": season,
        "subtitle": f"{d['org']} · {season} · {t('generated', lang, d=tx.date(d['generated'], lang))}",
        "kpis": kpis,
        "results": results,
        "actions": _actions(d, lang),
        "work": work,
        "pages": pages,
        "notes": [t(k, lang) for k in ("note_1", "note_2", "note_3")] + [t("prices_used", lang, p=prices) if prices else t("no_prices", lang)],
        "h": {k: t(k, lang) for k in ("at_a_glance", "field_results", "next_season", "activity", "zones_title", "how_to_read", "yield_map", "advice_title", "col_message", "contents_fields")},
        "cols_results": [t("col_status", lang), t("col_field", lang), t("col_crop", lang), t("col_area", lang), t("col_yield", lang), t("col_result", lang)],
        "cols_zones": [t("col_zone", lang), t("col_area", lang), t("col_yield", lang), t("col_vs_field", lang), t("col_rate", lang), t("col_margin", lang), t("col_next", lang)],
        "footer": t("footer", lang),
    }

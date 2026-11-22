"""Season close in words: the verdict, the figures that back it and three changes for next season (each only when the
season's own numbers show it)."""

from __future__ import annotations

from statistics import median

from app.services.season_report import texts as stx

n = stx.n

T: dict[str, dict[str, str]] = {
    "title": {"en": "Season close", "ar": "إغلاق الموسم"},
    "sub": {"en": "{field} · {crop} · {a} – {b}", "ar": "{field} · {crop} · {a} – {b}"},
    "run": {"en": "Season close · {field}", "ar": "إغلاق الموسم · {field}"},
    "footer": {"en": "AgroSyntra · {org} · prepared {d}", "ar": "AgroSyntra · {org} · أُعدّ في {d}"},
    "v_none": {"en": "No yield recorded for this season yet", "ar": "لم يُسجَّل إنتاج لهذا الموسم بعد"},
    "v_none_why": {
        "en": "Upload the yield map, type the yield on the crop, or log the harvest in tonnes; the comparisons below fill in from it.",
        "ar": "ارفع خريطة الإنتاجية، أو اكتب الإنتاج في بيانات المحصول، أو سجّل الحصاد بالأطنان؛ وتكتمل المقارنات أدناه منه.",
    },
    "v_good": {"en": "{y} t/ha — {p} on the target of {t}", "ar": "{y} طن/هكتار — {p} عن الهدف {t}"},
    "v_low": {"en": "{y} t/ha — {p} below the target of {t}", "ar": "{y} طن/هكتار — {p} دون الهدف {t}"},
    "v_plain": {"en": "{y} t/ha this season", "ar": "{y} طن/هكتار هذا الموسم"},
    "v_why_hist": {"en": "{p} against this field's average of {h} t/ha in {k} earlier season{s} of {crop}.", "ar": "{p} مقارنة بمتوسط هذا الحقل {h} طن/هكتار في {k} مواسم سابقة من {crop}."},
    "v_why_peers": {"en": "{r} of {m} {crop} fields on the farm this season.", "ar": "الترتيب {r} من {m} حقول {crop} في المزرعة هذا الموسم."},
    "v_why_src": {"en": "Yield from {s}.", "ar": "الإنتاج من {s}."},
    "src_yield_map": {"en": "the yield map", "ar": "خريطة الإنتاجية"},
    "src_entered": {"en": "the yield typed on the crop", "ar": "الإنتاج المدخل للمحصول"},
    "src_logged": {"en": "the harvests logged on the farm", "ar": "الحصاد المسجّل في المزرعة"},
    "k_yield": {"en": "Yield", "ar": "الإنتاج"},
    "k_yield_sub": {"en": "{t} t from {a} ha", "ar": "{t} طن من {a} هكتار"},
    "k_vs": {"en": "Against target", "ar": "مقابل الهدف"},
    "k_vs_hist": {"en": "Against earlier seasons", "ar": "مقابل المواسم السابقة"},
    "k_water": {"en": "Water per tonne", "ar": "الماء لكل طن"},
    "k_water_sub": {"en": "{m} m³ pumped · {p} % of need", "ar": "{m} م³ مضخوخة · {p} % من الحاجة"},
    "k_cost": {"en": "Cost per tonne", "ar": "التكلفة لكل طن"},
    "k_cost_sub": {"en": "{c} per ha", "ar": "{c} للهكتار"},
    "k_cost_none": {"en": "no costs entered", "ar": "لم تُدخل تكاليف"},
    "h_compare": {"en": "Against other seasons and fields", "ar": "مقارنة بالمواسم والحقول الأخرى"},
    "this": {"en": "This season", "ar": "هذا الموسم"},
    "target": {"en": "Target", "ar": "الهدف"},
    "h_curve": {"en": "The season's canopy (NDVI)", "ar": "غطاء المحصول خلال الموسم (NDVI)"},
    "curve_line": {"en": "Peak NDVI {a} on {d}; last year {b}.", "ar": "ذروة NDVI {a} في {d}؛ والعام الماضي {b}."},
    "curve_line1": {"en": "Peak NDVI {a} on {d}.", "ar": "ذروة NDVI {a} في {d}."},
    "curve_key": {"en": "Green: this season · grey: the same weeks last year", "ar": "الأخضر: هذا الموسم · الرمادي: الأسابيع نفسها العام الماضي"},
    "h_inputs": {"en": "What went in", "ar": "ما أُضيف للحقل"},
    "c_input": {"en": "Input", "ar": "المُدخل"},
    "c_passes": {"en": "Passes", "ar": "مرات"},
    "c_total": {"en": "Total", "ar": "الإجمالي"},
    "c_ha": {"en": "Per ha", "ar": "للهكتار"},
    "c_t": {"en": "Per tonne", "ar": "لكل طن"},
    "water_row": {"en": "Irrigation water", "ar": "مياه الري"},
    "h_zones": {"en": "Zones that held across seasons", "ar": "المناطق التي ثبتت عبر المواسم"},
    "h_changes": {"en": "Three changes for next season", "ar": "ثلاثة تغييرات للموسم القادم"},
    "ch_record": {"en": "Record the harvest", "ar": "سجّل الحصاد"},
    "ch_record_why": {
        "en": "Without a yield the season cannot be measured: a yield map, the yield on the crop, or the tonnes logged.",
        "ar": "بدون إنتاج لا يمكن قياس الموسم: خريطة إنتاجية، أو الإنتاج في بيانات المحصول، أو الأطنان المسجّلة.",
    },
    "ch_under": {"en": "Give more water in the peak weeks", "ar": "زِد الماء في أسابيع الذروة"},
    "ch_under_why": {"en": "Irrigation covered {p} % of the crop's need ({gap} mm short over the season).", "ar": "غطّى الري {p} % من حاجة المحصول (نقص {gap} مم خلال الموسم)."},
    "ch_over": {"en": "Cut the water", "ar": "قلّل الماء"},
    "ch_over_why": {"en": "Irrigation was {p} % of the crop's need: about {m} m³ more than it used.", "ar": "كان الري {p} % من حاجة المحصول: نحو {m} م³ أكثر مما استهلك."},
    "ch_zones": {"en": "Rates by zone", "ar": "معدلات حسب المنطقة"},
    "ch_zones_why": {
        "en": "Zone {lo} ({a} ha) stayed the lowest in {s} % of its area across seasons: lower seed and fertiliser there; zone {hi} ({b} ha) stayed the highest: that is where extra nitrogen pays.",
        "ar": "بقيت المنطقة {lo} ({a} هكتار) الأضعف في {s} % من مساحتها عبر المواسم: خفّض البذار والسماد فيها؛ وبقيت المنطقة {hi} ({b} هكتار) الأقوى: هناك تُجدي زيادة النيتروجين.",
    },
    "ch_canopy": {"en": "Check stand and sowing date", "ar": "راجع كثافة النبات وموعد الزراعة"},
    "ch_canopy_why": {"en": "The crop peaked at NDVI {a}, against {b} last year: the canopy never closed as well.", "ar": "بلغت الذروة NDVI {a} مقابل {b} العام الماضي: لم يكتمل الغطاء بالقدر نفسه."},
    "ch_peers": {"en": "Learn from the farm's best {crop} field", "ar": "تعلّم من أفضل حقل {crop} في المزرعة"},
    "ch_peers_why": {"en": "{best} gave {b} t/ha, {d} t/ha more: compare its sowing date, water and nitrogen.", "ar": "أعطى {best} {b} طن/هكتار، أي {d} طن/هكتار أكثر: قارن موعد زراعته وريّه ونيتروجينه."},
    "ch_costs": {"en": "Enter the costs of each operation", "ar": "أدخل تكلفة كل عملية"},
    "ch_costs_why": {"en": "Next season's close will then show the cost per tonne and which inputs paid.", "ar": "عندها يُظهر إغلاق الموسم القادم التكلفة لكل طن وأي المدخلات أجدت."},
    "ch_target": {"en": "Set a yield target", "ar": "حدّد هدفاً للإنتاج"},
    "ch_target_why": {"en": "A target on the crop lets the season be judged; this field's average is {h} t/ha.", "ar": "الهدف في بيانات المحصول يسمح بالحكم على الموسم؛ ومتوسط هذا الحقل {h} طن/هكتار."},
    "src": {
        "en": "Yield: {y}. Water: crop need from FAO-56 (ET₀ × Kc) and the irrigations logged, at {e} % efficiency. Inputs and costs as logged on the farm. Zones: {z}.",
        "ar": "الإنتاج: {y}. الماء: حاجة المحصول وفق FAO-56 (ET₀ × Kc) والريات المسجّلة، بكفاءة {e} %. المدخلات والتكاليف كما سُجّلت في المزرعة. المناطق: {z}.",
    },
}


def t(key: str, lang: str, **kw) -> str:
    s = T[key].get(lang) or T[key]["en"]
    return s.format(**kw) if kw else s


def pct(v: float, lang: str) -> str:
    return f"{n(v, 0, sign=True)} %"


def build(d: dict, lang: str = "en") -> dict:
    ar = lang == "ar"
    crop = stx.crop(d["crop"], lang) if d.get("crop") else "—"
    p = d.get("production")
    y = p["t_ha"] if p else None
    total_t = (p.get("total_t") or (y * d["field"]["area_ha"])) if p else None
    tgt = d.get("target_t_ha")
    same = [h["t_ha"] for h in d.get("history") or [] if h.get("same_crop")]
    hist = round(sum(same) / len(same), 2) if same else None
    peers = d.get("peers") or []
    w = d.get("water")
    cost = sum((d.get("costs") or {}).values())
    cur = d.get("currency") or ""

    # verdict
    if not p:
        status, head, why = "nodata", t("v_none", lang), t("v_none_why", lang)
    else:
        lines = []
        if tgt:
            dv = (y / tgt - 1) * 100
            status = "good" if dv >= -5 else "watch"
            head = t("v_good" if dv >= 0 else "v_low", lang, y=n(y, 1), p=f"{n(abs(dv), 0)} %" if dv < 0 else f"{n(dv, 0, sign=True)} %", t=n(tgt, 1))
        else:
            status, head = ("good" if not hist or y >= hist * 0.95 else "watch"), t("v_plain", lang, y=n(y, 1))
        if hist:
            lines.append(t("v_why_hist", lang, p=pct((y / hist - 1) * 100, lang), h=n(hist, 1), k=len(same), s="" if len(same) == 1 else "s", crop=crop))
        if peers:
            allv = sorted([x["t_ha"] for x in peers] + [y], reverse=True)
            lines.append(t("v_why_peers", lang, r=allv.index(y) + 1, m=len(allv), crop=crop))
        lines.append(t("v_why_src", lang, s=t("src_" + p["source"], lang)))
        why = " ".join(lines)

    # tiles
    tiles = [
        {
            "label": t("k_yield", lang),
            "value": f"{n(y, 1)} {'طن/هكتار' if ar else 't/ha'}" if y else "—",
            "sub": t("k_yield_sub", lang, t=n(total_t, 0), a=n(d["field"]["area_ha"], 1)) if y else "",
            "tone": None,
        },
    ]
    if tgt and y:
        tiles.append({"label": t("k_vs", lang), "value": pct((y / tgt - 1) * 100, lang), "sub": f"{t('target', lang)} {n(tgt, 1)}", "tone": "good" if y >= tgt * 0.95 else "watch"})
    else:
        tiles.append({"label": t("k_vs_hist", lang), "value": pct((y / hist - 1) * 100, lang) if y and hist else "—", "sub": f"{n(hist, 1)}" if hist else "", "tone": None})
    m3_t = w["gross_m3"] / total_t if w and w.get("gross_m3") and total_t else None
    tiles.append(
        {
            "label": t("k_water", lang),
            "value": f"{n(m3_t, 0)} {'م³' if ar else 'm³'}" if m3_t else "—",
            "sub": t("k_water_sub", lang, m=n(w["gross_m3"], 0), p=n((w["ratio"] or 0) * 100, 0)) if w and w.get("irrigations") else "",
            "tone": None,
        }
    )
    tiles.append(
        {
            "label": t("k_cost", lang),
            "value": f"{n(cost / total_t, 0)} {cur}".strip() if cost and total_t else "—",
            "sub": t("k_cost_sub", lang, c=f"{n(cost / d['field']['area_ha'], 0)} {cur}".strip()) if cost else t("k_cost_none", lang),
            "tone": None,
        }
    )

    # inputs per ha and per tonne
    rows = []
    for x in d.get("inputs") or []:
        u = ("لتر" if x["unit"] == "l" else "كغ") if ar else x["unit"]
        rows.append(
            {
                "name": x["product"],
                "kind": x["kind"],
                "passes": x["passes"],
                "total": f"{n(x['total'], 0)} {u}" if x["total"] else "—",
                "per_ha": f"{n(x['per_ha'], 1)} {u}" if x["per_ha"] else "—",
                "per_t": f"{n(x['total'] / total_t, 1)} {u}" if x["total"] and total_t else "—",
            }
        )
    if w and w.get("irrigations"):
        m3 = "م³" if ar else "m³"
        rows.insert(
            0,
            {
                "name": t("water_row", lang),
                "kind": "irrigation",
                "passes": w["irrigations"],
                "total": f"{n(w['gross_m3'], 0)} {m3}",
                "per_ha": f"{n(w['gross_m3'] / d['field']['area_ha'], 0)} {m3}",
                "per_t": f"{n(m3_t, 0)} {m3}" if m3_t else "—",
            },
        )

    # NDVI peaks
    def peak(c):
        return max(c, key=lambda x: x["mean"]) if c else None

    pk, pk_ly = peak(d.get("ndvi") or []), peak(d.get("ndvi_last_year") or [])

    # changes, in order of weight; three at most
    ch: list[tuple[str, str]] = []
    if not p:
        ch.append((t("ch_record", lang), t("ch_record_why", lang)))
    if w and w.get("irrigations") and w.get("ratio") is not None:
        if w["ratio"] < 0.85:
            ch.append((t("ch_under", lang), t("ch_under_why", lang, p=n(w["ratio"] * 100, 0), gap=n(w["need_mm"] - w["applied_mm"], 0))))
        elif w["ratio"] > 1.15:
            extra = (w["applied_mm"] - w["need_mm"]) * d["field"]["area_ha"] * 10 / max(w.get("efficiency") or 0.8, 0.01)
            ch.append((t("ch_over", lang), t("ch_over_why", lang, p=n(w["ratio"] * 100, 0), m=n(extra, -1))))
    z = d.get("zones")
    if z and len(z["rows"]) >= 2:
        lo, hi = z["rows"][0], z["rows"][-1]
        if (lo.get("stable_pct") or 0) >= 60 and (hi.get("stable_pct") or 0) >= 60:
            ch.append((t("ch_zones", lang), t("ch_zones_why", lang, lo=lo["zone"], a=n(lo["area_ha"], 1), s=n(lo["stable_pct"], 0), hi=hi["zone"], b=n(hi["area_ha"], 1))))
    if pk and pk_ly and pk_ly["mean"] - pk["mean"] >= 0.05 and (not tgt or not y or y < tgt):
        ch.append((t("ch_canopy", lang), t("ch_canopy_why", lang, a=n(pk["mean"], 2), b=n(pk_ly["mean"], 2))))
    if y and peers:
        best = max(peers, key=lambda x: x["t_ha"])
        if best["t_ha"] > y * 1.1 and y < median([x["t_ha"] for x in peers] + [y]) * 1.0001:
            ch.append((t("ch_peers", lang, crop=crop), t("ch_peers_why", lang, best=best["name"], b=n(best["t_ha"], 1), d=n(best["t_ha"] - y, 1))))
    if not cost:
        ch.append((t("ch_costs", lang), t("ch_costs_why", lang)))
    if not tgt and hist:
        ch.append((t("ch_target", lang), t("ch_target_why", lang, h=n(hist, 1))))

    compare = []
    if y:
        compare.append({"label": t("this", lang), "t_ha": y, "kind": "this"})
    if tgt:
        compare.append({"label": t("target", lang), "t_ha": tgt, "kind": "target"})
    compare += [{"label": f"{h['season']}", "t_ha": h["t_ha"], "kind": "history"} for h in (d.get("history") or []) if h.get("same_crop")]
    compare += [{"label": x["name"], "t_ha": x["t_ha"], "kind": "peer"} for x in sorted(peers, key=lambda x: -x["t_ha"])]
    dt = stx.date
    return {
        "title": t("title", lang),
        "subtitle": t("sub", lang, field=d["field"]["name"], crop=crop[:1].upper() + crop[1:], a=dt(d["start"], lang), b=dt(d["end"], lang)),
        "running": t("run", lang, field=d["field"]["name"]),
        "footer": t("footer", lang, org=d["org"], d=dt(d["today"], lang)),
        "status": status,
        "headline": head,
        "why": why,
        "tiles": tiles,
        "inputs": rows,
        "compare": compare,
        "curve": t("curve_line", lang, a=n(pk["mean"], 2), d=dt(pk["date"], lang), b=n(pk_ly["mean"], 2)) if pk and pk_ly else t("curve_line1", lang, a=n(pk["mean"], 2), d=dt(pk["date"], lang)) if pk else "",
        "changes": [{"title": a, "why": b} for a, b in ch[:3]],
        "sources": t("src", lang, y=t("src_" + p["source"], lang) if p else "—", e=n((w or {}).get("efficiency", 0.8) * 100, 0), z=(z or {}).get("name") or "—"),
        "h": {k: t(k, lang) for k in ("h_compare", "h_curve", "curve_key", "h_inputs", "c_input", "c_passes", "c_total", "c_ha", "c_t", "h_zones", "h_changes")},
    }

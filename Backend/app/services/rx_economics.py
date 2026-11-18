"""Did the variable rate pay? Revenue, input cost and margin per zone, and the rate to use next season.

The yield difference between zones mixes two things — the zone's own potential and the rate it received — so the
response to the input is measured only where both rates sit side by side inside the same zone: the strip trial
(control strips get the standard rate, the rest the zone rate). Per zone:

    response   = (yield_vra − yield_control) / (rate_zone − rate_standard)        [t per unit of input]
    gain / ha  = Δyield · crop price − Δrate · input price                         [what the VRA earned vs uniform]
    return     = Δyield · crop price / (Δrate · input price)                       [money back per money spent on the extra input]

Advice follows the marginal return with a half-step (diminishing returns), clamped to the product's min/max rate.
"""

from __future__ import annotations

from app.services.exports import quantity_unit

NOISE_T_HA = 0.08  # yield differences below this are within the noise of one season's yield map


def _step_round(x: float) -> float:
    a = abs(x)
    s = 1000 if a >= 20_000 else 5 if a >= 200 else 1 if a >= 20 else 0.5 if a >= 5 else 0.1
    return round(round(x / s) * s, 3)


def _advice(rate: float, std: float, d_yield: float | None, ret: float | None, gain: float | None, lo: float | None, hi: float | None, reliable: bool) -> dict:
    d_rate = rate - std
    if d_yield is None or not reliable:
        return {"action": "test", "suggested_rate": rate, "reason": "Not enough trial data in this zone to measure the response"}
    if abs(d_rate) < 1e-9:
        return {"action": "test", "suggested_rate": rate, "reason": "Same rate as the control strips — vary it next season to measure the response"}
    step = abs(d_rate) / 2
    if d_rate > 0:  # the zone got more than the standard rate
        if ret is not None and ret >= 1.5:
            sug, act, why = rate + step, "increase", "Each extra unit paid back well — try a little more"
        elif ret is not None and ret >= 1.0:
            sug, act, why = rate, "keep", "The extra input paid for itself — keep this rate"
        else:
            sug, act, why = max(std, rate - step), "decrease", "The extra input did not pay back — go back towards the standard rate"
    else:  # the zone got less than the standard rate
        if abs(d_yield) < NOISE_T_HA and (gain or 0) >= 0:
            sug, act, why = rate - step, "decrease", "Cutting the rate cost no measurable yield — try cutting a little more"
        elif (gain or 0) >= 0:
            sug, act, why = rate, "keep", "The saving was worth more than the yield lost — keep this rate"
        else:
            sug, act, why = min(std, rate + step), "increase", "The yield lost cost more than the input saved — go back towards the standard rate"
    if lo is not None:
        sug = max(sug, float(lo))
    if hi is not None:
        sug = min(sug, float(hi))
    sug = max(0.0, _step_round(sug))
    if act != "keep" and abs(sug - rate) < 1e-9:
        act = "keep"
    return {"action": act, "suggested_rate": sug, "reason": why}


def economics(report: dict, product: dict, crop_price: float, currency: str | None = None) -> dict:
    std = float(product.get("standard_rate") or 0)
    price = product.get("price_per_unit")
    price = float(price) if isinstance(price, (int, float)) else None
    _, factor = quantity_unit(product.get("unit", ""))
    lo, hi = product.get("min_rate"), product.get("max_rate")
    rates = product.get("rates") or {}
    trial_rows = {z["zone_class"]: z for z in ((report.get("trial") or {}).get("per_zone") or [])}
    reliable_trial = bool((report.get("trial") or {}).get("reliable"))
    zones, tot = [], {"revenue": 0.0, "input_cost": 0.0, "margin": 0.0, "vra_gain": 0.0, "measured_ha": 0.0, "area_ha": 0.0}
    for z in report.get("zones") or []:
        r = rates.get(str(z["zone_class"]))
        rate = float(r) if isinstance(r, (int, float)) else std
        y = z.get("mean_t_ha")
        cost_ha = rate * factor * price if price is not None else None
        rev_ha = y * crop_price if y is not None else None
        row = {
            "zone_class": z["zone_class"],
            "name": z.get("name"),
            "area_ha": z["area_ha"],
            "rate": rate,
            "yield_t_ha": y,
            "revenue_ha": round(rev_ha, 2) if rev_ha is not None else None,
            "input_cost_ha": round(cost_ha, 2) if cost_ha is not None else None,
            "margin_ha": round(rev_ha - cost_ha, 2) if rev_ha is not None and cost_ha is not None else None,
            "trial": None,
        }
        if rev_ha is not None:
            tot["revenue"] += rev_ha * z["area_ha"]
            tot["area_ha"] += z["area_ha"]
            if cost_ha is not None:
                tot["input_cost"] += cost_ha * z["area_ha"]
                tot["margin"] += (rev_ha - cost_ha) * z["area_ha"]
        t = trial_rows.get(z["zone_class"])
        d_yield = ret = gain = None
        if t:
            d_yield = t["vra_t_ha"] - t["control_t_ha"]
            d_rate = rate - std
            extra_rev = d_yield * crop_price
            extra_cost = d_rate * factor * price if price is not None else None
            gain = extra_rev - extra_cost if extra_cost is not None else None
            ret = (extra_rev / extra_cost) if extra_cost and extra_cost > 0 else None
            row["trial"] = {
                "control_t_ha": t["control_t_ha"],
                "vra_t_ha": t["vra_t_ha"],
                "d_yield_t_ha": round(d_yield, 3),
                "d_rate": round(d_rate, 3),
                "response_t_per_unit": round(d_yield / d_rate, 6) if abs(d_rate) > 1e-9 else None,
                "extra_revenue_ha": round(extra_rev, 2),
                "extra_cost_ha": round(extra_cost, 2) if extra_cost is not None else None,
                "gain_ha": round(gain, 2) if gain is not None else None,
                "return_ratio": round(ret, 2) if ret is not None else None,
            }
            if gain is not None:
                tot["vra_gain"] += gain * z["area_ha"]
                tot["measured_ha"] += z["area_ha"]
        row["advice"] = _advice(rate, std, d_yield, ret, gain, lo, hi, reliable_trial and t is not None)
        zones.append(row)
    notes = []
    if price is None:
        notes.append("Add the product price in the prescription to see input costs and margins")
    if not report.get("trial"):
        notes.append("No strip trial in this prescription: zone differences mix soil potential and rate, so the rate response can't be measured")
    elif not reliable_trial:
        notes.append("The trial strips have few yield cells — treat the response as indicative")
    return {
        "crop_price": crop_price,
        "currency": currency or product.get("currency") or "",
        "product": {"name": product.get("name", ""), "unit": product.get("unit", ""), "price_per_unit": price, "standard_rate": std, "min_rate": lo, "max_rate": hi},
        "zones": zones,
        "notes": notes,
        "totals": {
            "revenue": round(tot["revenue"], 2),
            "input_cost": round(tot["input_cost"], 2) if price is not None else None,
            "margin": round(tot["margin"], 2) if price is not None else None,
            "area_ha": round(tot["area_ha"], 2),
            "vra_gain": round(tot["vra_gain"], 2) if tot["measured_ha"] else None,
            "vra_gain_ha": round(tot["vra_gain"] / tot["measured_ha"], 2) if tot["measured_ha"] else None,
        },
    }

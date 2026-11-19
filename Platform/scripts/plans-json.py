"""Writes the default public plans (Backend/app/services/billing.py DEFAULT_PLANS) as the landing page's plans.json:
the prices it shows when it has no server to ask, as inside the Android app. Needs only Python, not the backend's
packages. Usage: python Platform/scripts/plans-json.py <out.json>"""

import ast
import json
import sys
from pathlib import Path

src = Path(__file__).resolve().parents[2] / "Backend" / "app" / "services" / "billing.py"
tree = ast.parse(src.read_text(encoding="utf-8"))
plans = next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign) and any(getattr(t, "id", "") == "DEFAULT_PLANS" for t in n.targets))
out = [
    {"id": p["code"], "description": "", "currency": "USD", "price_yearly_cents": 0, "monthly_credits": 0, "limits": {}, "features": [], "is_public": True, "is_active": True, "sort_order": i, **p}
    for i, p in enumerate(plans)
    if p.get("is_public", True) and p.get("is_active", True)
]
out.sort(key=lambda p: p["sort_order"])
Path(sys.argv[1]).write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
print(f"{len(out)} plans")

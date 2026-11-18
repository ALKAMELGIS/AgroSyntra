"""Reading the files a user attaches to the assistant, and what they say about the farm.

``extract`` turns a file into plain data — text (Word, PDF, text) and tables (Excel sheets, CSV, Word tables) — with hard
limits so a large upload never exhausts memory. ``analyze`` reads that data the way an agronomist would: it recognises
columns such as pH, EC, organic matter, N-P-K, yield, NDVI, moisture or rainfall (English and Arabic headings), gives
their range, flags values outside common agronomic thresholds, and links rows to the organization's fields by name.
Everything here is deterministic: numbers come from the file, never from a model.
"""

from __future__ import annotations

import csv
import io
import re
import statistics
import zipfile
from typing import Any

MAX_BYTES = 15 * 1024 * 1024
MAX_ROWS = 2000  # rows read per table
MAX_TABLES = 12
MAX_TEXT = 60_000  # characters of text kept
KEEP_ROWS = 60  # rows stored with the extract (the analysis uses all read rows)

KINDS = {
    "xlsx": "xlsx",
    "xlsm": "xlsx",
    "csv": "csv",
    "tsv": "csv",
    "docx": "docx",
    "pdf": "pdf",
    "txt": "text",
    "md": "text",
    "json": "text",
    "png": "image",
    "jpg": "image",
    "jpeg": "image",
    "webp": "image",
}


class FileError(Exception):
    pass


def kind_of(name: str) -> str:
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    k = KINDS.get(ext)
    if not k:
        raise FileError("This file type is not supported. Use Excel, CSV, Word, PDF, text or an image.")
    return k


# ------------------------------------------------------------------ extraction


def _cell(v: Any) -> Any:
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return v
    if hasattr(v, "isoformat"):
        return v.isoformat()[:10]
    s = str(v).strip()
    return s or None


def _table(name: str, rows: list[list[Any]]) -> dict | None:
    rows = [[_cell(c) for c in r] for r in rows]
    rows = [r for r in rows if any(c is not None for c in r)]
    if len(rows) < 2:
        return None

    # header: among the first rows, the one with the most text cells (a title line above the table has just one)
    def texts(r):
        return sum(isinstance(c, str) for c in r)

    cand = [i for i, r in enumerate(rows[:10]) if len([c for c in r if c is not None]) >= 2] or [0]
    hi = max(cand, key=lambda i: (texts(rows[i]), -i))
    head = rows[hi]
    width = max(len(r) for r in rows[hi:])
    cols = [str(head[i]).strip() if i < len(head) and head[i] is not None else f"Column {i + 1}" for i in range(width)]
    body = [r + [None] * (width - len(r)) for r in rows[hi + 1 :]]
    keep = [i for i in range(width) if any(r[i] is not None for r in body) or not cols[i].startswith("Column ")]
    cols = [cols[i] for i in keep]
    body = [[r[i] for i in keep] for r in body][:MAX_ROWS]
    return {"name": name, "columns": cols, "rows": body, "n_rows": len(body)} if cols and body else None


def _xlsx(data: bytes) -> dict:
    from openpyxl import load_workbook

    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except (zipfile.BadZipFile, KeyError, ValueError, OSError) as e:
        raise FileError("The Excel file could not be read.") from e
    tables = []
    for ws in wb.worksheets[:MAX_TABLES]:
        rows = []
        for r in ws.iter_rows(values_only=True):
            rows.append(list(r)[:60])
            if len(rows) > MAX_ROWS + 10:
                break
        t = _table(ws.title, rows)
        if t:
            tables.append(t)
    wb.close()
    return {"text": "", "tables": tables}


def _csv(data: bytes) -> dict:
    text = data.decode("utf-8-sig", errors="replace")
    try:
        dialect = csv.Sniffer().sniff(text[:4000], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    rows = []
    for r in csv.reader(io.StringIO(text), dialect):
        rows.append([_num(c) for c in r[:60]])
        if len(rows) > MAX_ROWS + 10:
            break
    t = _table("Table", rows)
    return {"text": "", "tables": [t] if t else []}


def _docx(data: bytes) -> dict:
    try:
        import docx  # python-docx

        d = docx.Document(io.BytesIO(data))
    except Exception as e:  # noqa: BLE001 - corrupt or not a Word file
        raise FileError("The Word file could not be read.") from e
    text = "\n".join(p.text for p in d.paragraphs if p.text.strip())
    tables = []
    for i, tb in enumerate(d.tables[:MAX_TABLES]):
        t = _table(f"Table {i + 1}", [[_num(c.text) for c in row.cells] for row in tb.rows[: MAX_ROWS + 10]])
        if t:
            tables.append(t)
    return {"text": text[:MAX_TEXT], "tables": tables}


def _pdf(data: bytes) -> dict:
    try:
        from pypdf import PdfReader

        r = PdfReader(io.BytesIO(data))
        pages = [(p.extract_text() or "") for p in r.pages[:80]]
    except Exception as e:  # noqa: BLE001
        raise FileError("The PDF could not be read.") from e
    text = "\n\n".join(p.strip() for p in pages if p.strip())
    out = {"text": text[:MAX_TEXT], "tables": [], "pages": len(r.pages)}
    if not text.strip():
        out["note"] = "This PDF has no text layer (a scan); only typed PDFs can be read."
    return out


def _num(s: Any) -> Any:
    if not isinstance(s, str):
        return s
    t = s.strip().replace("٫", ".").replace("٬", "")
    t = t.translate(str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789"))
    if re.fullmatch(r"[-+]?\d{1,3}(,\d{3})+(\.\d+)?", t):
        t = t.replace(",", "")
    try:
        return float(t) if re.fullmatch(r"[-+]?\d+(\.\d+)?", t) else s.strip()
    except ValueError:
        return s.strip()


def extract(name: str, data: bytes) -> dict:
    if len(data) > MAX_BYTES:
        raise FileError("The file is larger than 15 MB.")
    k = kind_of(name)
    if k == "xlsx":
        out = _xlsx(data)
    elif k == "csv":
        out = _csv(data)
    elif k == "docx":
        out = _docx(data)
    elif k == "pdf":
        out = _pdf(data)
    elif k == "text":
        out = {"text": data.decode("utf-8", errors="replace")[:MAX_TEXT], "tables": []}
    else:
        out = {"text": "", "tables": []}
    out["kind"] = k
    return out


def stored(ex: dict) -> dict:
    """What is kept in the database: the text and the first rows of each table."""
    return {**ex, "tables": [{**t, "rows": t["rows"][:KEEP_ROWS]} for t in ex.get("tables", [])]}


# ------------------------------------------------------------------ agronomic reading

# measure → (heading patterns, unit, low, high, low message, high message)
MEASURES: dict[str, dict] = {
    "ph": {
        "re": r"\bph\b|حموضة|الرقم الهيدروجيني",
        "unit": "",
        "label": "Soil pH",
        "low": 5.5,
        "high": 8.2,
        "lo": "acidic — check liming needs",
        "hi": "alkaline — phosphorus and micronutrients (Fe, Zn, Mn) are less available",
    },
    "ec": {
        "re": r"\bec\b|electrical conductivity|salinity|ملوحة|التوصيل الكهربائي",
        "unit": "dS/m",
        "label": "Salinity (EC)",
        "high": 4.0,
        "hi": "saline — plan leaching irrigation and prefer salt-tolerant crops",
    },
    "om": {"re": r"\bom\b|organic matter|organic carbon|مادة عضوية|المادة العضوية", "unit": "%", "label": "Organic matter", "low": 1.0, "lo": "low — add compost or manure and keep residues"},
    "n": {"re": r"^n\b|\bnitrogen\b|\bno3\b|نيتروجين|النيتروجين", "unit": "", "label": "Nitrogen", "low": None},
    "p": {"re": r"^p\b|phosph|\bp2o5\b|\bolsen\b|فوسفور|الفوسفور", "unit": "ppm", "label": "Phosphorus", "low": 10, "lo": "low — phosphorus fertiliser likely needed"},
    "k": {"re": r"^k\b|potass|\bk2o\b|بوتاسيوم|البوتاسيوم", "unit": "ppm", "label": "Potassium", "low": 100, "lo": "low — potassium fertiliser likely needed"},
    "yield": {"re": r"yield|production|إنتاج|الإنتاج|المحصول|انتاجية|إنتاجية", "unit": "", "label": "Yield"},
    "ndvi": {"re": r"\bndvi\b", "unit": "", "label": "NDVI", "low": 0.3, "lo": "low vegetation — visit these fields"},
    "moisture": {"re": r"moisture|soil water|رطوبة", "unit": "%", "label": "Moisture"},
    "rain": {"re": r"rain|precip|أمطار|مطر|هطول", "unit": "mm", "label": "Rainfall"},
    "temp": {"re": r"temp|°c|حرارة", "unit": "°C", "label": "Temperature", "high": 45, "hi": "heat stress risk"},
    "area": {"re": r"\barea\b|hectare|\bha\b|مساحة|المساحة", "unit": "ha", "label": "Area"},
    "water": {"re": r"irrigation|water applied|\bm3\b|m³|ري|مياه", "unit": "", "label": "Water"},
}
NAME_RE = r"field|plot|block|name|site|حقل|الحقل|قطعة|اسم|المزرعة|farm"
DATE_RE = r"date|day|تاريخ|اليوم"
AR_LABEL = {
    "Soil pH": "حموضة التربة pH",
    "Salinity (EC)": "الملوحة (EC)",
    "Organic matter": "المادة العضوية",
    "Nitrogen": "النيتروجين",
    "Phosphorus": "الفوسفور",
    "Potassium": "البوتاسيوم",
    "Yield": "الإنتاج",
    "NDVI": "NDVI",
    "Moisture": "الرطوبة",
    "Rainfall": "الأمطار",
    "Temperature": "الحرارة",
    "Area": "المساحة",
    "Water": "المياه",
}
AR_MSG = {
    "acidic — check liming needs": "حمضية — راجع الحاجة إلى الجير",
    "alkaline — phosphorus and micronutrients (Fe, Zn, Mn) are less available": "قلوية — يقل توفر الفوسفور والعناصر الصغرى (حديد، زنك، منغنيز)",
    "saline — plan leaching irrigation and prefer salt-tolerant crops": "مالحة — خطط لري غسيل واختر محاصيل تتحمل الملوحة",
    "low — add compost or manure and keep residues": "منخفضة — أضف سماداً عضوياً واحتفظ ببقايا المحصول",
    "low — phosphorus fertiliser likely needed": "منخفض — غالباً يلزم سماد فوسفاتي",
    "low — potassium fertiliser likely needed": "منخفض — غالباً يلزم سماد بوتاسي",
    "low vegetation — visit these fields": "غطاء نباتي ضعيف — زر هذه الحقول",
    "heat stress risk": "خطر إجهاد حراري",
}
KEYWORDS = re.compile(
    r"\b(disease|pest|fungus|blight|rust|mildew|aphid|whitefly|mite|weevil|irrigation|fertili[sz]|nitrogen|"
    r"phosph|potass|salinity|ph\b|yield|harvest|spray|deficien|stress|drought|recommend)|"
    r"(مرض|آفة|آفات|فطر|سوسة|ري|تسميد|سماد|ملوحة|إنتاج|حصاد|رش|نقص|إجهاد|توصية|ينصح)",
    re.I,
)


def _measure(col: str) -> str | None:
    c = col.strip().lower()
    for key, m in MEASURES.items():
        if re.search(m["re"], c, re.I):
            return key
    return None


def _fmt(v: float) -> str:
    return f"{v:,.0f}" if abs(v) >= 100 else f"{v:,.2f}".rstrip("0").rstrip(".")


def analyze(ex: dict, field_names: list[str], lang: str = "en") -> dict:
    """Agronomic reading of an extract: measures found, their range, values outside common thresholds, linked fields,
    key sentences of the text, and a short written summary (``summary``) in the user's language."""
    ar = lang == "ar"
    lower = {n.lower(): n for n in field_names}
    measures, flags, linked, tables = [], [], set(), []
    for t in ex.get("tables", []):
        cols, rows = t["columns"], t["rows"]
        name_i = next((i for i, c in enumerate(cols) if re.search(NAME_RE, c, re.I)), None)
        if name_i is None:  # a text column whose values are field names
            name_i = next((i for i in range(len(cols)) if sum(isinstance(r[i], str) and r[i].lower() in lower for r in rows) >= 1), None)
        tinfo = {"name": t["name"], "rows": t["n_rows"], "columns": cols[:30], "measures": []}
        for ci, col in enumerate(cols):
            vals = [r[ci] for r in rows if isinstance(r[ci], (int, float)) and not isinstance(r[ci], bool)]
            if len(vals) < max(1, len(rows) // 3):
                continue
            key = _measure(col)
            st = {"column": col, "measure": key, "n": len(vals), "min": min(vals), "max": max(vals), "mean": round(statistics.fmean(vals), 3)}
            if key:
                m = MEASURES[key]
                st["label"] = m["label"]
                measures.append({**st, "table": t["name"]})
                tinfo["measures"].append(col)
                for side in ("low", "high"):
                    lim = m.get(side)
                    if lim is None:
                        continue
                    bad = [r for r in rows if isinstance(r[ci], (int, float)) and (r[ci] < lim if side == "low" else r[ci] > lim)]
                    if bad:
                        who = list(dict.fromkeys(str(r[name_i]) for r in bad if name_i is not None and r[name_i] is not None))[:8]
                        flags.append(
                            {"measure": key, "label": m["label"], "column": col, "side": side, "limit": lim, "count": len(bad), "of": len(vals), "where": who, "message": m["lo" if side == "low" else "hi"]}
                        )
        if name_i is not None:
            for r in rows:
                v = r[name_i]
                if isinstance(v, str) and v.lower() in lower:
                    linked.add(lower[v.lower()])
        tables.append(tinfo)
    text = ex.get("text") or ""
    for n in field_names:
        if n and re.search(rf"(?<!\w){re.escape(n)}(?!\w)", text, re.I):
            linked.add(n)
    sentences = [s.strip() for s in re.split(r"(?<=[.!?؟\n])\s+", text) if 25 <= len(s.strip()) <= 320]
    key_points = [s for s in sentences if KEYWORDS.search(s)][:8]
    numbers = re.findall(r"\d+(?:[.,]\d+)?\s?(?:%|mm|ha|kg/ha|t/ha|ppm|ds/m|°c|m3|m³)", text, re.I)[:12]
    out = {"tables": tables, "measures": measures[:30], "flags": flags[:20], "fields": sorted(linked), "key_points": key_points, "numbers": numbers, "words": len(text.split()), "pages": ex.get("pages")}
    out["summary"] = summary(out, ex, ar)
    return out


def _iso(s: str) -> str:
    """Unicode first-strong isolate: a Latin name inside an Arabic sentence (or the reverse) keeps its own order."""
    return f"\u2068{s}\u2069"


def _lab(label: str, column: str) -> str:
    """'Soil pH' + 'pH' → 'Soil pH'; 'Salinity (EC)' + 'EC (dS/m)' → 'Salinity (EC) — EC (dS/m)'."""
    return label if column.strip().lower() in label.lower() else f"{label} — {_iso(column)}"


def summary(a: dict, ex: dict, ar: bool) -> str:
    L: list[str] = []
    k = ex.get("kind")
    tables, measures, flags = a["tables"], a["measures"], a["flags"]
    rows = sum(t["rows"] for t in tables)
    if ar:
        what = []
        if tables:
            what.append(f"عدد الجداول {len(tables)}، عدد الصفوف {rows}")
        if a["words"]:
            what.append(f"عدد الكلمات {a['words']}" + (f"، عدد الصفحات {a['pages']}" if a.get("pages") else ""))
        L.append("**قرأت الملف:** " + ("، ".join(what) if what else "لا يحتوي على نص أو جداول قابلة للقراءة") + ".")
        if ex.get("note"):
            L.append("ملف PDF ممسوح ضوئياً بلا طبقة نصية؛ أستطيع قراءة ملفات PDF المكتوبة فقط.")
    else:
        what = []
        if tables:
            what.append(f"{len(tables)} table{'s' if len(tables) > 1 else ''}, {rows} rows")
        if a["words"]:
            what.append(f"{a['words']} words" + (f" on {a['pages']} pages" if a.get("pages") else ""))
        L.append("**I read the file:** " + ("; ".join(what) if what else "no readable text or tables") + ".")
        if ex.get("note"):
            L.append(ex["note"])
    if measures:
        L.append("" if not L else "")
        L.append("**القياسات:**" if ar else "**Measurements found:**")
        for m in measures[:10]:
            lab = AR_LABEL.get(m["label"], m["label"]) if ar else m["label"]
            unit = MEASURES[m["measure"]]["unit"]
            u = f" {unit}" if unit else ""
            L.append(
                f"- {_lab(lab, m['column'])}: {_fmt(m['min'])}–{_fmt(m['max'])}{u}، المتوسط {_fmt(m['mean'])} — عدد القيم {m['n']}"
                if ar
                else f"- {_lab(lab, m['column'])}: {_fmt(m['min'])}–{_fmt(m['max'])}{u}, average {_fmt(m['mean'])} — {m['n']} values"
            )
    if flags:
        L.append("**يحتاج انتباهاً:**" if ar else "**Needs attention:**")
        for f in flags[:8]:
            lab = AR_LABEL.get(f["label"], f["label"]) if ar else f["label"]
            msg = AR_MSG.get(f["message"], f["message"]) if ar else f["message"]
            where = ", ".join(_iso(w) for w in f["where"])
            if ar:
                cmp_ = "أقل من" if f["side"] == "low" else "أعلى من"
                L.append(f"- {lab}: {f['count']} من {f['of']} {cmp_} {_fmt(f['limit'])}" + (f" في {where}" if where else "") + f" — {msg}")
            else:
                cmp_ = "below" if f["side"] == "low" else "above"
                L.append(f"- {lab}: {f['count']}/{f['of']} {cmp_} {_fmt(f['limit'])}" + (f" ({where})" if where else "") + f" — {msg}")
    elif measures:
        L.append("لا توجد قيم خارج الحدود الزراعية المعتادة." if ar else "No values outside common agronomic thresholds.")
    if a["fields"]:
        L.append(
            ("**حقول من نظامك مذكورة في الملف:** " if ar else "**Fields of yours named in the file:** ") + "، ".join(_iso(x) for x in a["fields"])
            if ar
            else "**Fields of yours named in the file:** " + ", ".join(a["fields"])
        )
    if a["key_points"]:
        L.append("**أهم ما ورد في النص:**" if ar else "**Key points in the text:**")
        L.extend(f"- {s}" for s in a["key_points"][:5])
    if not measures and tables:
        cols = ", ".join(tables[0]["columns"][:8])
        L.append(("الأعمدة: " if ar else "Columns: ") + cols)
    if k == "image":
        L.append("لتشخيص النبات في الصورة افتح «كاميرا النبات»." if ar else "To diagnose the plant in a photo, open the plant camera.")
    return "\n".join(x for x in L if x is not None)


def answer_about(a: dict, ex: dict, question: str, ar: bool) -> str | None:
    """A built-in answer to a question about an attached file (a measure, a field, an average/maximum…)."""
    q = question.lower()
    hits = [m for m in a["measures"] if re.search(MEASURES[m["measure"]]["re"], q, re.I) or m["column"].lower() in q]
    if hits:
        L = []
        for m in hits[:4]:
            lab = AR_LABEL.get(m["label"], m["label"]) if ar else m["label"]
            L.append(
                f"- {_lab(lab, m['column'])}: "
                + (
                    f"الأدنى {_fmt(m['min'])}، الأعلى {_fmt(m['max'])}، المتوسط {_fmt(m['mean'])} (عدد القيم {m['n']})"
                    if ar
                    else f"min {_fmt(m['min'])}, max {_fmt(m['max'])}, average {_fmt(m['mean'])} ({m['n']} values)"
                )
            )
        fl = [f for f in a["flags"] if f["measure"] in {m["measure"] for m in hits}]
        for f in fl[:4]:
            msg = AR_MSG.get(f["message"], f["message"]) if ar else f["message"]
            where = ", ".join(_iso(w) for w in f["where"])
            L.append(f"- {msg}: {f['count']} من {f['of']}" + (f" في {where}" if where else "") if ar else f"- {f['count']}/{f['of']}: {msg}" + (f" ({where})" if where else ""))
        return "\n".join(L)
    for t in ex.get("tables", []):
        for ci, col in enumerate(t["columns"]):
            if col and col.lower() in q:
                vals = [r[ci] for r in t["rows"] if isinstance(r[ci], (int, float))]
                if vals:
                    return f"{col}: " + (
                        f"الأدنى {_fmt(min(vals))}، الأعلى {_fmt(max(vals))}، المتوسط {_fmt(statistics.fmean(vals))}"
                        if ar
                        else f"min {_fmt(min(vals))}, max {_fmt(max(vals))}, average {_fmt(statistics.fmean(vals))}"
                    )
    return None


def context_for_model(name: str, ex: dict, a: dict, budget: int = 12_000) -> str:
    """The file as a language model sees it: the analysis, then the tables (CSV) and the text, within a budget."""
    parts = [f'<file name="{name}" kind="{ex.get("kind")}">', "Analysis: " + a.get("summary", "")]
    for t in ex.get("tables", [])[:6]:
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(t["columns"])
        for r in t["rows"][:KEEP_ROWS]:
            w.writerow(["" if c is None else c for c in r])
        parts.append(f"Table {t['name']}:\n{buf.getvalue()}")
    if ex.get("text"):
        parts.append("Text:\n" + ex["text"])
    s = "\n".join(parts)
    return s[:budget] + "\n</file>"

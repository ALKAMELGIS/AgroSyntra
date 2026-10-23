"""PDF documents: field reports and invoices (ReportLab)."""
import io
from datetime import date

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

NAVY = colors.HexColor("#0A1628")
GREEN = colors.HexColor("#16B364")
LIGHT = colors.HexColor("#F4F6F8")


def _styles():
    ss = getSampleStyleSheet()
    ss.add(ParagraphStyle("Brand", parent=ss["Title"], textColor=NAVY, fontSize=20, spaceAfter=2))
    ss.add(ParagraphStyle("Sub", parent=ss["Normal"], textColor=colors.HexColor("#667385"), fontSize=9))
    ss.add(ParagraphStyle("H", parent=ss["Heading2"], textColor=NAVY, fontSize=12, spaceBefore=10))
    return ss


def _table(rows, widths=None):
    t = Table(rows, colWidths=widths, hAlign="LEFT")
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), NAVY), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTSIZE", (0, 0), (-1, -1), 8.5), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, LIGHT]),
        ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#DDE2E8")), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    return t


def _fmt(v, nd=3):
    return "—" if v is None else f"{v:.{nd}f}"


def field_report(org_name: str, field: dict, crop: dict | None, ndvi: list[dict], zones: list[dict], operations: list[dict],
                 weather: dict | None, insights: list[dict]) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=14 * mm, bottomMargin=14 * mm,
                            title=f"Field report — {field['name']}", author="AgroSyntra")
    ss = _styles()
    el = [Paragraph("AgroSyntra · Field report", ss["Brand"]),
          Paragraph(f"{org_name} · generated {date.today().isoformat()}", ss["Sub"]), Spacer(1, 6)]
    info = [["Field", "Area (ha)", "Crop", "Variety", "Sowing date"],
            [field["name"], f"{field['area_ha']:.2f}", (crop or {}).get("crop", "—"), (crop or {}).get("variety") or "—", str((crop or {}).get("sowing_date") or "—")]]
    el += [_table(info)]
    el += [Paragraph("Vegetation (NDVI) — recent observations", ss["H"])]
    if ndvi:
        rows = [["Date", "Mean", "Median", "P10", "P90", "Valid %"]]
        rows += [[o["date"], _fmt(o["mean"]), _fmt(o.get("median")), _fmt(o.get("p10")), _fmt(o.get("p90")), f"{o['valid_fraction'] * 100:.0f}"] for o in ndvi[-12:]]
        el.append(_table(rows))
    else:
        el.append(Paragraph("No satellite observations recorded yet.", ss["Normal"]))
    el += [Paragraph("Productivity zones", ss["H"])]
    if zones:
        el.append(_table([["Zone", "Area (ha)", "Relative productivity"]] + [[str(z["zone_class"]), f"{z['area_ha']:.2f}", _fmt(z.get("mean_value"), 2)] for z in zones]))
    else:
        el.append(Paragraph("No zone map created.", ss["Normal"]))
    if weather:
        el += [Paragraph("Season weather", ss["H"]),
               _table([["From", "To", "Precipitation (mm)", f"GDD (base {weather.get('base_temp', 10)}°C)"],
                       [weather["start"], weather["end"], f"{weather['precipitation_mm']}", f"{weather['gdd']}"]])]
    el += [Paragraph("Operations", ss["H"])]
    if operations:
        el.append(_table([["Type", "Status", "Planned", "Done", "Inputs"]] + [
            [o["kind"], o["status"], str(o.get("planned_date") or "—"), str(o.get("completed_date") or "—"),
             ", ".join(f"{i.get('product')} {i.get('rate')} {i.get('unit')}" for i in o.get("inputs", []))[:80] or "—"] for o in operations]))
    else:
        el.append(Paragraph("No operations logged.", ss["Normal"]))
    el += [Paragraph("Decision support", ss["H"])]
    if insights:
        for r in insights:
            el.append(Paragraph(f"<b>{r['severity'].upper()}</b> · {r['message']}", ss["Normal"]))
    else:
        el.append(Paragraph("No alerts.", ss["Normal"]))
    doc.build(el)
    return buf.getvalue()


def invoice_pdf(company: dict, org_name: str, inv) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=16 * mm,
                            title=f"Invoice {inv.number}")
    ss = _styles()

    def money(c):
        return f"{c / 100:,.2f} {inv.currency}"

    el = [Paragraph(company.get("name", "AgroSyntra"), ss["Brand"]),
          Paragraph(" · ".join(x for x in [company.get("address"), company.get("tax_id"), company.get("email")] if x), ss["Sub"]),
          Spacer(1, 10), Paragraph(f"Invoice <b>{inv.number}</b>", ss["H"]),
          Paragraph(f"Billed to: {org_name}<br/>Issued: {inv.created_at.date()}<br/>Status: {inv.status.upper()}"
                    + (f"<br/>Paid: {inv.paid_at.date()}" if inv.paid_at else ""), ss["Normal"]), Spacer(1, 8)]
    rows = [["Description", "Qty", "Unit", "Amount"]] + [[ln["description"], str(ln["quantity"]), money(ln["unit_cents"]), money(ln["amount_cents"])] for ln in inv.lines]
    rows.append(["", "", "Total", money(inv.total_cents)])
    el.append(_table(rows, [95 * mm, 15 * mm, 30 * mm, 34 * mm]))
    doc.build(el)
    return buf.getvalue()

"""PDF invoices (ReportLab). Field and season reports live in services/field_report and services/season_report."""

import io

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
    t.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), NAVY),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, LIGHT]),
                ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#DDE2E8")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    return t


def invoice_pdf(company: dict, org_name: str, inv) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=16 * mm, title=f"Invoice {inv.number}")
    ss = _styles()

    def money(c):
        return f"{c / 100:,.2f} {inv.currency}"

    el = [
        Paragraph(company.get("name", "AgroSyntra"), ss["Brand"]),
        Paragraph(" · ".join(x for x in [company.get("address"), company.get("tax_id"), company.get("email")] if x), ss["Sub"]),
        Spacer(1, 10),
        Paragraph(f"Invoice <b>{inv.number}</b>", ss["H"]),
        Paragraph(f"Billed to: {org_name}<br/>Issued: {inv.created_at.date()}<br/>Status: {inv.status.upper()}" + (f"<br/>Paid: {inv.paid_at.date()}" if inv.paid_at else ""), ss["Normal"]),
        Spacer(1, 8),
    ]
    rows = [["Description", "Qty", "Unit", "Amount"]] + [[ln["description"], str(ln["quantity"]), money(ln["unit_cents"]), money(ln["amount_cents"])] for ln in inv.lines]
    rows.append(["", "", "Total", money(inv.total_cents)])
    el.append(_table(rows, [95 * mm, 15 * mm, 30 * mm, 34 * mm]))
    doc.build(el)
    return buf.getvalue()

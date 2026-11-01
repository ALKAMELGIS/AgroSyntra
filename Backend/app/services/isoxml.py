"""ISOXML (ISO 11783-10) task data for variable-rate prescriptions.

Produces a zip with the standard folder layout the terminals expect on the USB stick:
    TASKDATA/TASKDATA.XML        customer, farm, partfield (with boundary), products, one task
    TASKDATA/GRD00001.BIN        (grid mode) grid type 2: for every cell, one little-endian int32 per product

Two ways to carry the rates, both part of the standard:
  * "grid"  (default, the most widely supported): grid type 2 over the field, cells outside the field get 0;
  * "zones": one treatment zone (TZN) per prescription zone with its polygon(s).
Rates are written as ISO 11783-11 setpoint DDIs:
    0x0006 Setpoint Mass Per Area Application Rate   (mg/m²,  resolution 1)       kg/ha, t/ha, g/ha
    0x0001 Setpoint Volume Per Area Application Rate (mm³/m², resolution 0.01)    l/ha, ml/ha, m³/ha
    0x000B Setpoint Count Per Area Application Rate  (1/m²,   resolution 0.001)   seeds/ha, plants/ha, units/ha
and every product gets a value presentation (VPN) so the terminal shows the familiar unit.
"""
from __future__ import annotations

import io
import math
import zipfile
from xml.etree import ElementTree as ET

import numpy as np
from rasterio.features import rasterize
from rasterio.transform import Affine
from shapely.geometry import MultiPolygon, Polygon, mapping
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

from app.services.exports import rate_for

# unit -> (DDI, factor: integer value = rate × factor, decimals shown)
UNITS: dict[str, tuple[str, float, int]] = {
    "kg/ha": ("0006", 100.0, 1), "t/ha": ("0006", 100_000.0, 3), "g/ha": ("0006", 0.1, 0),
    "l/ha": ("0001", 10_000.0, 2), "ml/ha": ("0001", 10.0, 0), "m3/ha": ("0001", 10_000_000.0, 3),
    "seeds/ha": ("000B", 0.1, 0), "plants/ha": ("000B", 0.1, 0), "units/ha": ("000B", 0.1, 0),
}
INT32_MAX = 2_147_483_647
ZONE_COLOURS = [0, 2, 4, 6, 8, 10, 12, 14]  # ISO 11783 colour palette indices


class IsoxmlError(ValueError):
    pass


def check_products(products: list[dict]) -> None:
    for p in products:
        if p["unit"] not in UNITS:
            raise IsoxmlError(f"“{p['name']}” is in {p['unit']}, which ISOXML rate setpoints don't cover — export Shapefile instead")
        top = max([float(p["standard_rate"]), *[float(v) for v in (p.get("rates") or {}).values()]])
        if top * UNITS[p["unit"]][1] > INT32_MAX:
            raise IsoxmlError(f"Rate of “{p['name']}” is too large for ISOXML")


def _value(p: dict, zone_class: int, role: str) -> int:
    return int(round(rate_for(p, zone_class, role) * UNITS[p["unit"]][1]))


def _polys(g) -> list[Polygon]:
    if isinstance(g, Polygon):
        return [g]
    if isinstance(g, MultiPolygon):
        return list(g.geoms)
    return [x for x in getattr(g, "geoms", []) if isinstance(x, Polygon)]


def _pln(parent: ET.Element, poly: Polygon, ptype: str, name: str = "") -> None:
    pln = ET.SubElement(parent, "PLN", {"A": ptype, **({"B": name} if name else {})})
    poly = orient(poly, sign=1.0)  # exterior counter-clockwise
    for kind, ring in (("1", poly.exterior), *(("2", r) for r in poly.interiors)):
        lsg = ET.SubElement(pln, "LSG", {"A": kind})
        for x, y in ring.coords:
            ET.SubElement(lsg, "PNT", {"A": "2", "C": f"{y:.9f}", "D": f"{x:.9f}"})


def task_zip(parts: list[dict], products: list[dict], *, task_name: str, field_name: str, field_geom, field_area_ha: float,
             farm_name: str = "", customer: str = "", mode: str = "grid", cell_m: float = 5.0) -> bytes:
    """parts: task-map parts [{zone_class, geom (WGS84), role}] as produced by exports.task_features."""
    if not parts:
        raise IsoxmlError("Nothing to export")
    check_products(products)
    if mode not in ("grid", "zones"):
        raise IsoxmlError("mode must be grid or zones")
    root = ET.Element("ISO11783_TaskData", {"VersionMajor": "4", "VersionMinor": "2", "ManagementSoftwareManufacturer": "AgroSyntra",
                                            "ManagementSoftwareVersion": "1.0", "DataTransferOrigin": "1"})
    ET.SubElement(root, "CTR", {"A": "CTR1", "B": (customer or "Customer")[:32]})
    ET.SubElement(root, "FRM", {"A": "FRM1", "B": (farm_name or "Farm")[:32], "I": "CTR1"})
    pfd = ET.SubElement(root, "PFD", {"A": "PFD1", "C": field_name[:32] or "Field", "D": str(int(round(field_area_ha * 10_000))), "E": "CTR1", "F": "FRM1"})
    for poly in _polys(field_geom):
        _pln(pfd, poly, "1", field_name[:32])
    for i, p in enumerate(products, start=1):
        ET.SubElement(root, "PDT", {"A": f"PDT{i}", "B": p["name"][:32] or f"Product {i}"})
    for i, p in enumerate(products, start=1):
        _, factor, dec = UNITS[p["unit"]]
        ET.SubElement(root, "VPN", {"A": f"VPN{i}", "B": "0", "C": f"{1 / factor:.10g}", "D": str(dec), "E": p["unit"]})

    def pdvs(tzn: ET.Element, values: list[int]) -> None:
        for i, (p, v) in enumerate(zip(products, values, strict=True), start=1):
            ET.SubElement(tzn, "PDV", {"A": UNITS[p["unit"]][0], "B": str(v), "C": f"PDT{i}", "E": f"VPN{i}"})

    zero = [0] * len(products)
    std = [int(round(float(p["standard_rate"]) * UNITS[p["unit"]][1])) for p in products]
    files: dict[str, bytes] = {}
    if mode == "grid":
        # TZN 1 = grid template (its PDVs give the DDI order of the binary), TZN 2 = out of field, TZN 3 = position lost
        tsk = ET.SubElement(root, "TSK", {"A": "TSK1", "B": task_name[:32] or "VRA", "C": "CTR1", "D": "FRM1", "E": "PFD1", "G": "1",
                                          "H": "1", "I": "3", "J": "2"})
        t1 = ET.SubElement(tsk, "TZN", {"A": "1", "B": "Prescription", "C": "0"})
        pdvs(t1, std)
        pdvs(ET.SubElement(tsk, "TZN", {"A": "2", "B": "Out of field", "C": "1"}), zero)
        pdvs(ET.SubElement(tsk, "TZN", {"A": "3", "B": "Position lost", "C": "3"}), std)
        union = unary_union([z["geom"] for z in parts])
        minx, miny, maxx, maxy = union.bounds
        lat0 = (miny + maxy) / 2
        dlat = cell_m / 111_320.0
        dlon = cell_m / (111_320.0 * max(0.05, math.cos(math.radians(lat0))))
        cols, rows = max(1, math.ceil((maxx - minx) / dlon)), max(1, math.ceil((maxy - miny) / dlat))
        if cols * rows > 4_000_000:
            raise IsoxmlError("Field too large for this grid size — choose a larger cell")
        # raster rows top→bottom (north first), ISOXML wants south→north: flip after rasterizing
        transform = Affine(dlon, 0, minx, 0, -dlat, miny + rows * dlat)
        grids = []
        for p in products:
            shapes_ = [(mapping(z["geom"]), _value(p, z["zone_class"], z.get("role", "zone"))) for z in parts]
            grids.append(rasterize(shapes_, out_shape=(rows, cols), transform=transform, fill=0, dtype="int32", all_touched=False)[::-1])
        cells = np.stack(grids, axis=-1).astype("<i4")  # (row south→north, col west→east, product)
        data = cells.tobytes(order="C")
        files["GRD00001.BIN"] = data
        ET.SubElement(tsk, "GRD", {"A": f"{miny:.9f}", "B": f"{minx:.9f}", "C": f"{dlat:.12f}", "D": f"{dlon:.12f}", "E": str(cols), "F": str(rows),
                                   "G": "GRD00001", "H": str(len(data)), "I": "2", "J": "1"})
    else:
        codes = sorted({(z["zone_class"], z.get("role", "zone")) for z in parts})
        code_of = {k: i + 4 for i, k in enumerate(codes)}  # 1..3 reserved as above
        tsk = ET.SubElement(root, "TSK", {"A": "TSK1", "B": task_name[:32] or "VRA", "C": "CTR1", "D": "FRM1", "E": "PFD1", "G": "1",
                                          "H": "1", "I": "3", "J": "2"})
        pdvs(ET.SubElement(tsk, "TZN", {"A": "1", "B": "Default", "C": "0"}), std)
        pdvs(ET.SubElement(tsk, "TZN", {"A": "2", "B": "Out of field", "C": "1"}), zero)
        pdvs(ET.SubElement(tsk, "TZN", {"A": "3", "B": "Position lost", "C": "3"}), std)
        for (zc, role), code in code_of.items():
            label = f"Zone {zc}" + (" control" if role == "control" else "")
            tzn = ET.SubElement(tsk, "TZN", {"A": str(code), "B": label, "C": str(ZONE_COLOURS[(zc - 1) % len(ZONE_COLOURS)])})
            pdvs(tzn, [_value(p, zc, role) for p in products])
            for z in parts:
                if (z["zone_class"], z.get("role", "zone")) == (zc, role):
                    for poly in _polys(z["geom"]):
                        _pln(tzn, poly, "2", label)
    ET.indent(root)
    xml = b'<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(root, encoding="utf-8")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("TASKDATA/TASKDATA.XML", xml)
        for n, b in files.items():
            zf.writestr(f"TASKDATA/{n}", b)
        zf.writestr("TASKDATA/README.txt",
                    "ISO 11783-10 task data generated by AgroSyntra.\n"
                    "Copy the TASKDATA folder to the root of a USB stick and import it on the terminal (Task controller / ISOXML).\n"
                    f"Rates: {'grid type 2, ' + str(cell_m) + ' m cells' if mode == 'grid' else 'treatment-zone polygons'}; "
                    "control strips (if any) carry the standard rate.\n"
                    + "".join(f"PDT{i}: {p['name']} ({p['unit']})\n" for i, p in enumerate(products, start=1)))
    return buf.getvalue()


def read_grid(zip_bytes: bytes) -> tuple[ET.Element, np.ndarray | None]:
    """Parse an exported task (tests / sanity checks): XML root + grid array (rows south→north, cols, products)."""
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        root = ET.fromstring(zf.read("TASKDATA/TASKDATA.XML"))
        grd = root.find("TSK/GRD")
        if grd is None:
            return root, None
        raw = zf.read(f"TASKDATA/{grd.get('G')}.BIN")
    cols, rows = int(grd.get("E")), int(grd.get("F"))
    n = len(root.findall("PDT"))
    assert len(raw) == cols * rows * n * 4 == int(grd.get("H"))
    return root, np.frombuffer(raw, dtype="<i4").reshape(rows, cols, n)


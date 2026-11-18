"""AgroSyntra API."""

import os as _os


def _own_geodata() -> None:
    """Use the projection / GDAL data that ship with our libraries, not whatever the machine points to.

    Installers (PostgreSQL + PostGIS, QGIS, ArcGIS, OSGeo4W) often set PROJ_LIB / PROJ_DATA / GDAL_DATA system-wide to
    their own, older copies. GDAL then fails with "EPSG code is unknown … proj.db … DATABASE.LAYOUT.VERSION" and every
    reprojection (live satellite tiles, GeoTIFF exports) breaks. Runs before rasterio / pyproj are imported.
    """
    import importlib.util

    try:
        spec = importlib.util.find_spec("rasterio")
    except (ImportError, ValueError):
        return
    if not spec or not spec.origin:
        return
    base = _os.path.dirname(spec.origin)
    proj = _os.path.join(base, "proj_data")
    if _os.path.isfile(_os.path.join(proj, "proj.db")):  # wheels bundle it; system-built rasterio uses the system's own
        _os.environ["PROJ_DATA"] = proj
        _os.environ["PROJ_LIB"] = proj
    gdal = _os.path.join(base, "gdal_data")
    if _os.path.isdir(gdal):
        _os.environ["GDAL_DATA"] = gdal


_own_geodata()

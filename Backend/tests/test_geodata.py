"""A machine-wide PROJ_LIB / PROJ_DATA from another program (PostGIS, QGIS…) must not break reprojection."""

import os
import subprocess
import sys


def test_foreign_proj_db_does_not_break_reprojection(tmp_path):
    bad = tmp_path / "proj"
    bad.mkdir()
    (bad / "proj.db").write_bytes(b"not a proj database")
    env = {**os.environ, "PROJ_LIB": str(bad), "PROJ_DATA": str(bad)}
    code = "import app, rasterio.crs; print(rasterio.crs.CRS.from_epsg(3857).to_epsg())"
    r = subprocess.run([sys.executable, "-c", code], cwd=os.path.dirname(os.path.dirname(__file__)), env=env, capture_output=True, text=True)
    assert r.returncode == 0 and r.stdout.strip() == "3857", r.stderr

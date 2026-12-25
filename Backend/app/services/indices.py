"""Vegetation / moisture / water indices from Sentinel-2 L2A COGs, clipped to a field."""

import hashlib
import io
import os
import threading
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any

import numpy as np
import rasterio
import shapely
from affine import Affine
from PIL import Image, ImageFilter
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.windows import Window, from_bounds
from rasterio.windows import bounds as window_bounds

from app.core.errors import BadRequest, UpstreamError
from app.services.geo import project

# SCL classes treated as invalid: no data, saturated, cloud shadow, cloud medium/high, cirrus, snow
SCL_INVALID = (0, 1, 3, 8, 9, 10, 11)


def scl_masked(scl: np.ndarray, bands: dict[str, np.ndarray]) -> np.ndarray:
    """Pixels the scene classification (Sen2Cor SCL) says to drop — checked against the pixel's own reflectance, because
    on Gulf farms Sen2Cor takes bright bare sand for cloud (class 8/9) and dark soil or a dense irrigated crop for cloud
    shadow (class 3), in the same place on date after date (a cloud never stays a week in one spot).
    - cloud stays cloud only if it is bright AND white: blue ≥ 0.20 and the haze test HOT = blue − 0.5·red − 0.08 > 0
      (Zhang et al. 2002); sand is red-dominant (red ≈ 1.5–2 × blue), so its HOT is negative;
    - shadow stays shadow only if it is dark in the near infrared too (NIR < 0.16): a real shadow darkens every band,
      while soil and crops keep NIR ≥ 0.2.
    Without the bands the classification is taken as it is."""
    bad = np.isin(scl, SCL_INVALID)
    blue, red, nir = bands.get("blue"), bands.get("red"), bands.get("nir")
    ok = lambda a: a is not None and a.shape == scl.shape  # noqa: E731
    if ok(blue) and ok(red):
        cloud_like = (blue >= 0.20) & (blue - 0.5 * red - 0.08 > 0)
        bad &= ~(np.isin(scl, (8, 9)) & ~cloud_like)
    if ok(nir):
        bad &= ~((scl == 3) & (nir >= 0.16))
    return bad


def _nd(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    return (a - b) / (a + b)


def _msavi(b: dict) -> np.ndarray:
    n, r = b["nir"], b["red"]
    return (2 * n + 1 - np.sqrt(np.maximum((2 * n + 1) ** 2 - 8 * (n - r), 0))) / 2


# Earth Search asset names: blue=B02 green=B03 red=B04 rededge1=B05 rededge2=B06 nir=B08 nir08=B8A swir16=B11 swir22=B12
# Formulas follow the usual Sentinel-2 definitions (B8 = nir, B5/B6 = red edge 1/2, B11/B12 = SWIR 1/2).
INDEX_DEFS: dict[str, dict[str, Any]] = {
    "ndvi": {"bands": ("nir", "red"), "f": lambda b: _nd(b["nir"], b["red"]), "range": (0.0, 0.9), "clip": (-1, 1), "ramp": "ix_ndvi", "feature": "ndvi"},
    "ndmi": {"bands": ("nir", "swir16"), "f": lambda b: _nd(b["nir"], b["swir16"]), "range": (-0.2, 0.6), "clip": (-1, 1), "ramp": "ix_ndmi", "feature": "ndmi"},
    "ndwi": {"bands": ("green", "nir"), "f": lambda b: _nd(b["green"], b["nir"]), "range": (-0.6, 0.2), "clip": (-1, 1), "ramp": "ix_ndwi", "feature": "ndwi"},
    "savi": {"bands": ("nir", "red"), "f": lambda b: 1.5 * (b["nir"] - b["red"]) / (b["nir"] + b["red"] + 0.5), "range": (0.0, 0.8), "clip": (-1, 1.5), "ramp": "ix_savi", "feature": "advanced_indices"},
    "msavi": {"bands": ("nir", "red"), "f": _msavi, "range": (0.0, 0.8), "clip": (-1, 1), "ramp": "ix_msavi", "feature": "advanced_indices"},
    "evi": {
        "bands": ("nir", "red", "blue"),
        "f": lambda b: 2.5 * (b["nir"] - b["red"]) / (b["nir"] + 6 * b["red"] - 7.5 * b["blue"] + 1),
        "range": (0.0, 0.8),
        "clip": (-1, 1),
        "ramp": "ix_evi",
        "feature": "advanced_indices",
    },
    "gndvi": {"bands": ("nir", "green"), "f": lambda b: _nd(b["nir"], b["green"]), "range": (0.0, 0.9), "clip": (-1, 1), "ramp": "ix_gndvi", "feature": "advanced_indices"},
    "ndre": {"bands": ("nir", "rededge1"), "f": lambda b: _nd(b["nir"], b["rededge1"]), "range": (0.0, 0.6), "clip": (-1, 1), "ramp": "ix_ndre", "feature": "advanced_indices"},
    "reci": {"bands": ("nir", "rededge1"), "f": lambda b: b["nir"] / b["rededge1"] - 1, "range": (0.0, 6.0), "clip": (-1, 20), "ramp": "ix_reci", "feature": "advanced_indices"},
    "cigreen": {"bands": ("nir", "green"), "f": lambda b: b["nir"] / b["green"] - 1, "range": (0.0, 8.0), "clip": (-1, 30), "ramp": "ix_cigreen", "feature": "advanced_indices"},
    "cire": {"bands": ("nir", "rededge2"), "f": lambda b: b["nir"] / b["rededge2"] - 1, "range": (0.0, 3.0), "clip": (-1, 20), "ramp": "ix_cire", "feature": "advanced_indices"},
    "psri": {"bands": ("red", "blue", "rededge2"), "f": lambda b: (b["red"] - b["blue"]) / b["rededge2"], "range": (-0.1, 0.3), "clip": (-1, 1), "ramp": "ix_psri", "feature": "advanced_indices"},
    "vari": {
        "bands": ("green", "red", "blue"),
        "f": lambda b: (b["green"] - b["red"]) / (b["green"] + b["red"] - b["blue"]),
        "range": (-0.2, 0.5),
        "clip": (-1, 1),
        "ramp": "ix_vari",
        "feature": "advanced_indices",
    },
    "mndwi": {"bands": ("green", "swir16"), "f": lambda b: _nd(b["green"], b["swir16"]), "range": (-0.6, 0.4), "clip": (-1, 1), "ramp": "ix_mndwi", "feature": "advanced_indices"},
    "lswi": {"bands": ("nir", "swir16"), "f": lambda b: _nd(b["nir"], b["swir16"]), "range": (-0.2, 0.6), "clip": (-1, 1), "ramp": "ix_lswi", "feature": "advanced_indices"},
    "ndii": {"bands": ("nir08", "swir16"), "f": lambda b: _nd(b["nir08"], b["swir16"]), "range": (-0.2, 0.6), "clip": (-1, 1), "ramp": "ix_ndii", "feature": "advanced_indices"},
    "nbr": {"bands": ("nir", "swir22"), "f": lambda b: _nd(b["nir"], b["swir22"]), "range": (-0.2, 0.8), "clip": (-1, 1), "ramp": "ix_nbr", "feature": "advanced_indices"},
    # --- water stress & soil (bare-soil / residue / salinity mapping between seasons)
    "msi": {"bands": ("nir", "swir16"), "f": lambda b: b["swir16"] / b["nir"], "range": (0.2, 2.0), "clip": (0, 5), "ramp": "ix_msi", "feature": "advanced_indices"},
    "bsi": {
        "bands": ("blue", "red", "nir", "swir16"),
        "f": lambda b: ((b["swir16"] + b["red"]) - (b["nir"] + b["blue"])) / ((b["swir16"] + b["red"]) + (b["nir"] + b["blue"])),
        "range": (-0.4, 0.4),
        "clip": (-1, 1),
        "ramp": "ix_bsi",
        "feature": "advanced_indices",
    },
    "ndti": {"bands": ("swir16", "swir22"), "f": lambda b: _nd(b["swir16"], b["swir22"]), "range": (0.0, 0.3), "clip": (-1, 1), "ramp": "ix_ndti", "feature": "advanced_indices"},
    "si": {"bands": ("blue", "red"), "f": lambda b: np.sqrt(np.maximum(b["blue"] * b["red"], 0)), "range": (0.0, 0.3), "clip": (0, 1), "ramp": "ix_si", "feature": "advanced_indices"},
    "cmr": {"bands": ("swir16", "swir22"), "f": lambda b: b["swir16"] / b["swir22"], "range": (1.0, 2.0), "clip": (0, 5), "ramp": "ix_cmr", "feature": "advanced_indices"},
}
def _gemi(b: dict) -> np.ndarray:
    n, r = b["nir"], b["red"]
    eta = (2 * (n**2 - r**2) + 1.5 * n + 0.5 * r) / (n + r + 0.5)
    return eta * (1 - 0.25 * eta) - (r - 0.125) / (1 - r)


def _ix(bands: tuple, f, rng: tuple, clip: tuple = (-1, 1)) -> dict:
    return {"bands": bands, "f": f, "range": rng, "clip": clip, "feature": "advanced_indices"}


# The wider Sentinel-2 catalogue (B07 = rededge3). Indices that need a time series, a soil line or calibration
# constants (VCI, anomalies, z-scores, WDVI, FVC, LAI / biomass models) are not single-scene indices and are not here.
_EXTRA: dict[str, dict[str, Any]] = {
    # vegetation
    "osavi": _ix(("nir", "red"), lambda b: (b["nir"] - b["red"]) / (b["nir"] + b["red"] + 0.16), (0.0, 0.8)),
    "evi2": _ix(("nir", "red"), lambda b: 2.5 * (b["nir"] - b["red"]) / (b["nir"] + 2.4 * b["red"] + 1), (0.0, 0.8)),
    "dvi": _ix(("nir", "red"), lambda b: b["nir"] - b["red"], (0.0, 0.5)),
    "rvi": _ix(("nir", "red"), lambda b: b["nir"] / b["red"], (1.0, 10.0), (0, 30)),
    "ipvi": _ix(("nir", "red"), lambda b: b["nir"] / (b["nir"] + b["red"]), (0.5, 0.95), (0, 1)),
    "gli": _ix(("green", "red", "blue"), lambda b: (2 * b["green"] - b["red"] - b["blue"]) / (2 * b["green"] + b["red"] + b["blue"]), (-0.1, 0.3)),
    "rgbvi": _ix(("green", "red", "blue"), lambda b: (b["green"] ** 2 - b["red"] * b["blue"]) / (b["green"] ** 2 + b["red"] * b["blue"]), (-0.2, 0.6)),
    "grvi": _ix(("nir", "green"), lambda b: b["nir"] / b["green"], (1.0, 10.0), (0, 30)),
    "nirv": _ix(("nir", "red"), lambda b: _nd(b["nir"], b["red"]) * b["nir"], (0.0, 0.4)),
    "wdrvi": _ix(("nir", "red"), lambda b: (0.1 * b["nir"] - b["red"]) / (0.1 * b["nir"] + b["red"]), (-0.8, 0.4)),
    "gemi": _ix(("nir", "red"), _gemi, (0.0, 0.8), (-1, 1.5)),
    # chlorophyll & red edge
    "ndre2": _ix(("nir", "rededge2"), lambda b: _nd(b["nir"], b["rededge2"]), (0.0, 0.5)),
    "ndre3": _ix(("nir", "rededge3"), lambda b: _nd(b["nir"], b["rededge3"]), (0.0, 0.3)),
    "mtci": _ix(("rededge2", "rededge1", "red"), lambda b: (b["rededge2"] - b["rededge1"]) / (b["rededge1"] - b["red"]), (0.0, 6.0), (-10, 20)),
    "mcari": _ix(("rededge1", "red", "green"), lambda b: ((b["rededge1"] - b["red"]) - 0.2 * (b["rededge1"] - b["green"])) * (b["rededge1"] / b["red"]), (0.0, 0.3), (-1, 2)),
    "tcari": _ix(("rededge1", "red", "green"), lambda b: 3 * ((b["rededge1"] - b["red"]) - 0.2 * (b["rededge1"] - b["green"]) * (b["rededge1"] / b["red"])), (0.0, 0.4), (-2, 2)),
    "sipi": _ix(("nir", "blue", "red"), lambda b: (b["nir"] - b["blue"]) / (b["nir"] - b["red"]), (0.8, 1.4), (0, 3)),
    "ari": _ix(("green", "rededge1"), lambda b: 1 / b["green"] - 1 / b["rededge1"], (0.0, 8.0), (-50, 50)),
    "ari2": _ix(("nir", "green", "rededge1"), lambda b: b["nir"] * (1 / b["green"] - 1 / b["rededge1"]), (0.0, 3.0), (-50, 50)),
    "srre": _ix(("nir", "rededge1"), lambda b: b["nir"] / b["rededge1"], (1.0, 6.0), (0, 30)),
    "msrre": _ix(("nir", "rededge1"), lambda b: np.sqrt(np.maximum(b["nir"] / b["rededge1"] - 1, 0)), (0.0, 2.5), (0, 10)),
    "rendvi": _ix(("nir08", "rededge1"), lambda b: _nd(b["nir08"], b["rededge1"]), (0.0, 0.6)),
    "nd710": _ix(("rededge3", "rededge1"), lambda b: _nd(b["rededge3"], b["rededge1"]), (0.0, 0.5)),
    "cire2": _ix(("nir08", "rededge2"), lambda b: b["nir08"] / b["rededge2"] - 1, (0.0, 2.0), (-1, 20)),
    "nbi": _ix(("nir08", "red"), lambda b: b["nir08"] / b["red"], (1.0, 12.0), (0, 40)),
    # water, moisture, drought
    "nmdi": _ix(("nir", "swir16", "swir22"), lambda b: (b["nir"] - (b["swir16"] - b["swir22"])) / (b["nir"] + (b["swir16"] - b["swir22"])), (0.3, 0.9)),
    "gvmi": _ix(("nir", "swir16"), lambda b: ((b["nir"] + 0.1) - (b["swir16"] + 0.02)) / ((b["nir"] + 0.1) + (b["swir16"] + 0.02)), (-0.1, 0.5)),
    # AWEI as Feyisa et al. (2014) define them: nsh = no shadow, sh = with shadow removal
    "aweinsh": _ix(("green", "swir16", "nir", "swir22"), lambda b: 4 * (b["green"] - b["swir16"]) - (0.25 * b["nir"] + 2.75 * b["swir22"]), (-1.5, 0.5), (-5, 5)),
    "aweish": _ix(("blue", "green", "nir", "swir16", "swir22"), lambda b: b["blue"] + 2.5 * b["green"] - 1.5 * (b["nir"] + b["swir16"]) - 0.25 * b["swir22"], (-1.0, 0.4), (-5, 5)),
    "wi2015": _ix(("green", "red", "nir", "swir16", "swir22"), lambda b: 1.7204 + 171 * b["green"] + 3 * b["red"] - 70 * b["nir"] - 45 * b["swir16"] - 71 * b["swir22"], (-30.0, 15.0), (-100, 100)),
    "nddi": _ix(("nir", "red", "green"), lambda b: (_nd(b["nir"], b["red"]) - _nd(b["green"], b["nir"])) / (_nd(b["nir"], b["red"]) + _nd(b["green"], b["nir"])), (0.0, 3.0), (-50, 50)),
    # soil
    "dbsi": _ix(("swir16", "green", "nir", "red"), lambda b: _nd(b["swir16"], b["green"]) - _nd(b["nir"], b["red"]), (-0.8, 0.4), (-2, 2)),
    "bi": _ix(("red", "nir"), lambda b: np.sqrt(b["red"] ** 2 + b["nir"] ** 2), (0.0, 0.6), (0, 2)),
    "sirn": _ix(("red", "nir"), lambda b: (b["red"] + b["nir"]) / 2, (0.0, 0.4), (0, 1)),
    "sssi": _ix(("swir16", "red", "nir"), lambda b: b["swir16"] * b["red"] / b["nir"], (0.0, 0.4), (0, 5)),
    "srsi": _ix(("red", "green", "blue"), lambda b: b["red"] ** 2 / (b["green"] * b["blue"]), (0.5, 3.0), (0, 20)),
    "ri": _ix(("red", "green"), lambda b: b["red"] / b["green"], (0.5, 2.0), (0, 10)),
    "cri": _ix(("red", "green"), lambda b: b["red"] - b["green"], (-0.1, 0.1)),
    "ndsis": _ix(("swir16", "nir"), lambda b: _nd(b["swir16"], b["nir"]), (-0.6, 0.4)),
    "bi2": _ix(("green", "red"), lambda b: np.sqrt(b["green"] ** 2 + b["red"] ** 2), (0.0, 0.4), (0, 2)),
    "srr": _ix(("swir16", "red"), lambda b: b["swir16"] / b["red"], (0.5, 5.0), (0, 30)),
    "bssr": _ix(("swir22", "swir16"), lambda b: b["swir22"] / b["swir16"], (0.4, 1.0), (0, 5)),
    # salinity proxies
    "si2": _ix(("green", "red", "nir"), lambda b: np.sqrt(b["green"] ** 2 + b["red"] ** 2 + b["nir"] ** 2), (0.0, 0.6), (0, 2)),
    "si4": _ix(("blue", "red"), lambda b: np.sqrt(b["blue"] ** 2 + b["red"] ** 2), (0.0, 0.4), (0, 2)),
    "s1": _ix(("red", "nir"), lambda b: b["red"] / b["nir"], (0.0, 1.2), (0, 10)),
    "s3": _ix(("blue", "red"), lambda b: b["blue"] / b["red"], (0.3, 1.5), (0, 10)),
    "s5": _ix(("red", "nir", "green"), lambda b: b["red"] * b["nir"] / b["green"], (0.0, 0.6), (0, 5)),
    "s6": _ix(("red", "nir", "blue"), lambda b: b["red"] * b["nir"] / b["blue"], (0.0, 1.0), (0, 10)),
    # Normalized Difference Salinity Index (Khan et al. 2001): (Red − NIR) / (Red + NIR)
    "ndsal": _ix(("red", "nir"), lambda b: _nd(b["red"], b["nir"]), (-0.6, 0.2)),
    # Salinity severity classification: the Salinity Index √(blue · red) read in five named severity classes
    "salsev": _ix(("blue", "red"), lambda b: np.sqrt(np.maximum(b["blue"] * b["red"], 0)), (0.05, 0.3), (0, 1)),
}
def _clamp01(x: np.ndarray) -> np.ndarray:
    return np.clip(x, 0, 1)


def _lai(b: dict) -> np.ndarray:
    """LAI from SAVI (L = 0.5): −ln((0.69 − SAVI) / 0.59) / 0.91, 0..6 (6 once SAVI reaches 0.687)."""
    savi = 1.5 * (b["nir"] - b["red"]) / (b["nir"] + b["red"] + 0.5)
    v = -np.log(np.maximum((0.69 - savi) / 0.59, 1e-9)) / 0.91
    return np.where(savi >= 0.687, 6.0, np.clip(v, 0, 6))


def _cvc(b: dict) -> np.ndarray:
    """Crop vigour composite: the mean of NDVI, NDRE / 0.7, GNDVI / 0.9 and (NDMI + 0.4), each clamped to 0..1."""
    n = b["nir"]
    return 0.25 * (_clamp01(_nd(n, b["red"])) + _clamp01(_nd(n, b["rededge1"]) / 0.7) + _clamp01(_nd(n, b["green"]) / 0.9) + _clamp01(_nd(n, b["swir16"]) + 0.4))


_EXTRA |= {
    "fvc": _ix(("nir", "red"), lambda b: 100 * _clamp01((_nd(b["nir"], b["red"]) - 0.15) / (0.90 - 0.15)), (0.0, 100.0), (0, 100)),
    "lai": _ix(("nir", "red"), _lai, (0.0, 6.0), (0, 6)),
    "fpar": _ix(("nir", "red"), lambda b: np.clip(1.24 * _nd(b["nir"], b["red"]) - 0.168, 0, 0.95), (0.0, 0.95), (0, 0.95)),
    "cvc": _ix(("nir", "red", "rededge1", "green", "swir16"), _cvc, (0.0, 1.0), (0, 1)),
}
for _k, _d in _EXTRA.items():
    _d["ramp"] = f"ix_{_k}"
INDEX_DEFS.update(_EXTRA)

# Colour composites (no statistics): shown as images of the field, open to every plan with satellite access.
# band combinations (R, G, B): natural colour, colour infrared (vegetation red), agriculture (crops bright green,
# bare soil brown) and short-wave infrared (moisture / burnt and bare ground)
COMPOSITES: dict[str, tuple[str, str, str]] = {"truecolor": ("red", "green", "blue"), "falsecolor": ("nir", "red", "green"), "agriculture": ("swir16", "nir", "blue"), "swir": ("swir22", "nir08", "red")}

INDEX_BANDS = {k: v["bands"] for k, v in INDEX_DEFS.items()}
# the colour standard: class breaks set each index's display range (app/services/index_classes.py)
from app.services import index_classes as _ic  # noqa: E402

for _k, _d in INDEX_DEFS.items():
    _s = _ic.scheme(_k)
    if _s and _s["range"]:
        _d["range"] = _s["range"]
ABS_RANGE = {k: v["range"] for k, v in INDEX_DEFS.items()}
LAYERS = [*INDEX_DEFS, *COMPOSITES]


def feature_for(layer: str) -> str:
    if layer in COMPOSITES:
        return "ndvi"
    if layer not in INDEX_DEFS:
        raise BadRequest(f"Unknown layer '{layer}'. Use one of {LAYERS}")
    return INDEX_DEFS[layer]["feature"]


RAMPS = {
    "ndvi": ["#A31A1A", "#D7261E", "#EF5A2A", "#F88B32", "#F5C33B", "#CFDC45", "#93CC4C", "#52B348", "#1E9A44", "#0B7036"],
    "ndmi": ["#8C510A", "#BF812D", "#DFC27D", "#F6E8C3", "#C7EAE5", "#80CDC1", "#35978F", "#01665E"],
    "ndwi": ["#F7FBFF", "#DEEBF7", "#C6DBEF", "#9ECAE1", "#6BAED6", "#4292C6", "#2171B5", "#08519C", "#08306B"],
    "zones": ["#E9D8A6", "#C9D77E", "#8CC46B", "#4FA65F", "#1F7A4D", "#0B4F35", "#06331F"],
    "productivity": ["#B42318", "#F04438", "#FDB022", "#F5C33B", "#93CC4C", "#32D583", "#039855", "#05603A"],
    "stress": ["#01665E", "#35978F", "#80CDC1", "#F6E8C3", "#DFC27D", "#BF812D", "#8C510A"],
    "soil": ["#1E9A44", "#93CC4C", "#F6E8C3", "#DFC27D", "#BF812D", "#8C510A", "#543005"],
    "residue": ["#8C510A", "#D8B365", "#F6E8C3", "#C7EAE5", "#5AB4AC", "#01665E"],
    "salinity": ["#FFFFE5", "#FEE391", "#FEC44F", "#FE9929", "#EC7014", "#CC4C02", "#8C2D04"],
    # one scale per index, so two indices never look alike
    "ix_ndvi": ["#A31A1A", "#D7261E", "#EF5A2A", "#F88B32", "#F5C33B", "#CFDC45", "#93CC4C", "#52B348", "#1E9A44", "#0B7036"],
    "ix_savi": ["#8C510A", "#C9A35A", "#EAD9A0", "#C8DD8A", "#86C06B", "#3E9B4F", "#0F6B36"],
    "ix_msavi": ["#FFFFE5", "#F7FCB9", "#D9F0A3", "#ADDD8E", "#78C679", "#41AB5D", "#238443", "#005A32"],
    "ix_evi": ["#440154", "#482878", "#3E4A89", "#31688E", "#26828E", "#1F9E89", "#35B779", "#6DCD59", "#B4DE2C", "#FDE725"],
    "ix_vari": ["#9E0142", "#D53E4F", "#EF5A2A", "#F88B32", "#F5C33B", "#E6F598", "#ABDDA4", "#66C2A5", "#3288BD", "#5E4FA2"],
    "ix_gndvi": ["#FFFFD9", "#EDF8B1", "#C7E9B4", "#7FCDBB", "#41B6C4", "#1D91C0", "#225EA8", "#0C2C84"],
    "ix_ndre": ["#8E0152", "#C51B7D", "#DE77AE", "#F1B6DA", "#E6F5D0", "#B8E186", "#7FBC41", "#4D9221", "#276419"],
    "ix_reci": ["#0D0887", "#5B02A3", "#9A179B", "#CB4678", "#EB7852", "#FBB32F", "#F0F921"],
    "ix_cigreen": ["#F7FCF5", "#E5F5E0", "#C7E9C0", "#A1D99B", "#74C476", "#41AB5D", "#238B45", "#005A32"],
    "ix_cire": ["#F7FCFD", "#E0ECF4", "#BFD3E6", "#9EBCDA", "#8C96C6", "#8C6BB1", "#88419D", "#6E016B"],
    "ix_psri": ["#01665E", "#35978F", "#80CDC1", "#F6E8C3", "#DFC27D", "#BF812D", "#8C510A"],
    "ix_ndmi": ["#8C510A", "#BF812D", "#DFC27D", "#F6E8C3", "#C7EAE5", "#80CDC1", "#35978F", "#01665E"],
    "ix_lswi": ["#7F3B08", "#B35806", "#E08214", "#FDB863", "#D8DAEB", "#B2ABD2", "#8073AC", "#542788", "#2D004B"],
    "ix_ndii": ["#67001F", "#B2182B", "#D6604D", "#F4A582", "#FDDBC7", "#D1E5F0", "#92C5DE", "#4393C3", "#2166AC", "#053061"],
    "ix_msi": ["#FFF7EC", "#FEE8C8", "#FDD49E", "#FDBB84", "#FC8D59", "#EF6548", "#D7301F", "#990000"],
    "ix_ndwi": ["#F7FBFF", "#DEEBF7", "#C6DBEF", "#9ECAE1", "#6BAED6", "#4292C6", "#2171B5", "#08519C", "#08306B"],
    "ix_mndwi": ["#F7FCF0", "#E0F3DB", "#CCEBC5", "#A8DDB5", "#7BCCC4", "#4EB3D3", "#2B8CBE", "#0868AC", "#084081"],
    "ix_bsi": ["#1E9A44", "#93CC4C", "#F6E8C3", "#DFC27D", "#BF812D", "#8C510A", "#543005"],
    "ix_nbr": ["#7F2704", "#D94801", "#FD8D3C", "#FDD0A2", "#C7E9C0", "#74C476", "#238B45", "#00441B"],
    "ix_ndti": ["#8C510A", "#D8B365", "#F6E8C3", "#C7EAE5", "#5AB4AC", "#01665E"],
    "ix_si": ["#FFFFE5", "#FEE391", "#FEC44F", "#FE9929", "#EC7014", "#CC4C02", "#8C2D04"],
    "ix_cmr": ["#FDE0DD", "#FCC5C0", "#FA9FB5", "#F768A1", "#DD3497", "#AE017E", "#7A0177"],
}

# every index in its family's colours: "ix_<k>" is the smooth ramp (Contrast), "ixc_<k>" the classes (absolute view)
for _k, _d in INDEX_DEFS.items():
    _st = _ic.stepped(_k)
    assert _st, f"index {_k} has no ColorBrewer palette in index_classes.json"
    # one classed ramp for both views: the absolute view spreads it over [lo, hi], Contrast over the field's p2–p98
    RAMPS[_d["ramp"]] = _st
    RAMPS[f"ixc_{_k}"] = _st
    _d["ramp_abs"] = f"ixc_{_k}"


def abs_ramp(index: str) -> list[str]:
    """The colours of the absolute view: the index's classes, or its smooth ramp when it has none."""
    d = INDEX_DEFS[index]
    return RAMPS[d.get("ramp_abs") or d["ramp"]]


GDAL_ENV = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "AWS_NO_SIGN_REQUEST": "YES",
    "GDAL_HTTP_MULTIRANGE": "YES",
    "GDAL_HTTP_MERGE_CONSECUTIVE_RANGES": "YES",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.TIF,.tiff",
    "VSI_CACHE": "TRUE",
    "GDAL_HTTP_MAX_RETRY": "3",
    "GDAL_HTTP_RETRY_DELAY": "1",
    # a stalled connection must fail, not hang a worker forever
    "GDAL_HTTP_CONNECTTIMEOUT": "10",
    "GDAL_HTTP_TIMEOUT": "30",
    # fewer round trips to the archive: HTTP/2 multiplexing, the COG header in the first request, a bigger block cache
    "GDAL_HTTP_VERSION": "2",
    "GDAL_HTTP_MULTIPLEX": "YES",
    "GDAL_INGESTED_BYTES_AT_OPEN": "65536",
    "GDAL_CACHEMAX": 512,
    "CPL_VSIL_CURL_CACHE_SIZE": "134217728",
}


# ---- each band of each scene is downloaded once per field: raw window cached on disk (survives restarts), so a new
# index on a date only fetches the bands it does not share with the ones already read (NDRE after NDVI: one band, not three)
_GRID: dict[tuple[str, str], tuple] = {}
_BAND_DIR_MAX_BYTES = 1024**3
_MIN_FREE_BYTES = 2 * 1024**3  # never fill the disk: below this much free space nothing more is cached
_writes = 0


def _band_dir():
    from pathlib import Path

    from app.core.config import get_settings

    d = Path(get_settings().storage_dir) / "cache" / "bands"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _band_path(scene_id: str, name: str, wb, shape) -> "Path":  # noqa: F821
    import hashlib

    h = hashlib.sha1(f"{scene_id}|{name}|{[round(v, 3) for v in wb]}|{shape}".encode()).hexdigest()
    return _band_dir() / h[:2] / f"{h}.npy"


def _band_get(path) -> np.ndarray | None:
    try:
        return np.load(path, allow_pickle=False)
    except (OSError, ValueError):
        return None


def _band_put(path, arr: np.ndarray) -> None:
    global _writes
    import shutil

    try:
        if shutil.disk_usage(_band_dir()).free < _MIN_FREE_BYTES:
            return
    except OSError:
        return
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp.npy")
        np.save(tmp, arr, allow_pickle=False)
        os.replace(tmp, path)
    except OSError:
        return
    _writes += 1
    if _writes % 200 == 0:  # keep the cache under its size: oldest files go first
        try:
            files = sorted(_band_dir().rglob("*.npy"), key=lambda f: f.stat().st_mtime)
            total = sum(f.stat().st_size for f in files)
            for f in files:
                if total <= _BAND_DIR_MAX_BYTES:
                    break
                total -= f.stat().st_size
                f.unlink(missing_ok=True)
        except OSError:
            pass


@dataclass
class BandStack:
    bands: dict[str, np.ndarray]  # reflectance float32
    inside: np.ndarray  # pixels inside the field polygon
    valid: np.ndarray  # inside & cloud-free & has data
    transform: Affine
    crs: Any
    geom_proj: Any


def _scale_offset(asset: dict, scene: dict) -> tuple[float, float]:
    scale = asset.get("scale") or 1e-4
    if scene.get("boa_offset_applied"):
        return float(scale), 0.0
    offset = asset.get("offset")
    if offset is None:
        baseline = scene.get("processing_baseline")
        offset = -0.1 if baseline and baseline >= "04.00" else 0.0
    return float(scale), float(offset)


def read_bands(scene: dict, geom4326, names: list[str], ref: str = "red") -> BandStack:
    """Field window of each band from the scene's COGs (HTTP range reads of only the needed blocks), on the grid of
    `ref` — the 10 m red band by default, or a coarser band to keep 20/60 m bands at their native resolution (finer
    bands are then averaged into it, the physically correct aggregation). CRS is the scene's own UTM zone."""
    if scene.get("provider") == "sentinel-hub":
        from app.services import imagery_config, sentinel, sentinel_hub

        try:
            return sentinel_hub.read_bands(scene, geom4326, names)
        except (UpstreamError, OSError) as e:  # the same acquisition from the free AWS archive
            imagery_config.note("fallback", f"Pixels of {scene['id']} via Earth Search: {e}")
            twin = sentinel.earth_search_twin(scene["id"])
            return read_bands(twin, geom4326, names)
    assets = scene["assets"]
    missing = [n for n in [*names, ref, "scl"] if n not in assets]
    if missing:
        raise UpstreamError(f"Scene {scene['id']} missing assets: {missing}")
    try:
        with rasterio.Env(**GDAL_ENV):
            gk = (scene["id"], ref)
            if gk not in _GRID:  # the reference grid of a scene never changes: open it once
                with rasterio.open(assets[ref]["href"]) as grid:
                    _GRID[gk] = (grid.crs, grid.transform, grid.width, grid.height)
            crs, gt, gw, gh = _GRID[gk]
            grid_res = abs(gt.a)
            geom_proj = project(geom4326, "EPSG:4326", crs)
            b = geom_proj.buffer(max(20, 2 * grid_res)).bounds
            win = from_bounds(*b, transform=gt).round_offsets().round_lengths()
            full = Window(0, 0, gw, gh)
            try:
                win.intersection(full)
            except rasterio.errors.WindowError as e:
                raise BadRequest("Field is outside this scene") from e
            transform = rasterio.windows.transform(win, gt)
            shape = (int(win.height), int(win.width))
            wb = window_bounds(win, gt)
            if shape[0] * shape[1] > 4_000_000:
                raise BadRequest("Field too large for interactive analysis")

            def read_one(name: str) -> tuple[str, np.ndarray]:
                path = _band_path(scene["id"], name, wb, shape)
                hit = _band_get(path)
                if hit is not None and hit.shape == shape:
                    return name, hit
                with rasterio.Env(**GDAL_ENV), rasterio.open(assets[name]["href"]) as src:
                    w = from_bounds(*wb, transform=src.transform)
                    # classes: nearest; a finer band into a coarser grid: average; a coarser band onto a finer grid: bilinear
                    rs = Resampling.nearest if name == "scl" else Resampling.average if abs(src.transform.a) < grid_res - 0.5 else Resampling.bilinear
                    arr = src.read(1, window=w, out_shape=shape, resampling=rs, boundless=True, fill_value=0)
                _band_put(path, arr)
                return name, arr

            # every band is an independent ranged HTTP read: fetch them concurrently (GDAL releases the GIL)
            names_all = list(dict.fromkeys([*names, "scl"]))
            with ThreadPoolExecutor(max_workers=min(8, len(names_all))) as pool:
                raw = dict(pool.map(read_one, names_all))
            out: dict[str, np.ndarray] = {}
            raw_nodata = np.zeros(shape, dtype=bool)
            for name in names_all:
                arr = raw[name]
                if name == "scl":
                    out[name] = arr.astype(np.uint8)
                else:
                    raw_nodata |= arr == 0
                    s_, o = _scale_offset(assets[name], scene)
                    out[name] = arr.astype(np.float32) * s_ + o
    except rasterio.errors.RasterioIOError as e:
        raise UpstreamError(f"Could not read imagery for scene {scene['id']}: {e}") from e
    inside = geometry_mask([geom_proj], out_shape=shape, transform=transform, invert=True)
    valid = inside & ~raw_nodata & ~scl_masked(out["scl"], out)
    return BandStack(out, inside, valid, transform, crs, geom_proj)


_BAND_STACK_CACHE: "OrderedDict[tuple[str, str, str], BandStack]" = OrderedDict()
_BAND_STACK_CACHE_MAX_BYTES = 256 * 1024 * 1024
_cache_lock = threading.Lock()


def _stack_cache_key(scene_id: str, names: list[str], geom4326) -> tuple[str, str, str]:
    """Scene + bands + the exact field geometry: two fields (or one field before/after a boundary edit) on the same
    scene must never share pixels."""
    bands = sorted({*names, "red", "scl"})
    return scene_id, ",".join(bands), hashlib.sha1(shapely.to_wkb(geom4326, hex=False)).hexdigest()


def _stack_bytes(st: BandStack) -> int:
    return sum(a.nbytes for a in st.bands.values()) + st.inside.nbytes + st.valid.nbytes


OPTICAL_BANDS = ("blue", "green", "red", "rededge1", "rededge2", "rededge3", "nir", "nir08", "swir16", "swir22")
SUPERSET_MAX_HA = 2_000  # above this, read only what the index needs (memory)


_STACK_INFLIGHT: dict[tuple, threading.Event] = {}


def read_bands_cached(scene: dict, geom4326, names: list[str], superset: bool = True) -> BandStack:
    """Bands for one scene clipped to one field, cached. For normal-sized fields every optical band is read at once (in
    parallel), so the next index on the same scene — NDRE after NDVI, BSI after NDMI — is computed from memory.
    `superset=False` (batch statistics of one index over many dates) reads only the bands asked for: a third of the
    network for NDVI. The same read wanted twice at the same moment (the timeline and a background series opening the
    same date) is done once — the second caller waits for the first."""
    from app.services.geo import area_ha

    available = list(OPTICAL_BANDS) if scene.get("provider") == "sentinel-hub" else [b for b in OPTICAL_BANDS if b in scene.get("assets", {})]
    want = sorted(set(names))
    if superset and area_ha(geom4326) <= SUPERSET_MAX_HA and set(want) <= set(available):
        want = available
    key = _stack_cache_key(scene["id"], want, geom4326)
    while True:
        with _cache_lock:
            for k in (_stack_cache_key(scene["id"], available, geom4326), _stack_cache_key(scene["id"], names, geom4326), key):
                hit = _BAND_STACK_CACHE.get(k)
                if hit is not None and set(names) <= set(hit.bands):
                    _BAND_STACK_CACHE.move_to_end(k)
                    return hit
            ev = _STACK_INFLIGHT.get(key)
            if ev is None:
                ev = _STACK_INFLIGHT[key] = threading.Event()
                break
        ev.wait(120)  # someone else is reading exactly this: use their result (or read it ourselves if it failed)
    try:
        stack = read_bands(scene, geom4326, want)
        with _cache_lock:
            _BAND_STACK_CACHE[key] = stack
            total = sum(_stack_bytes(s) for s in _BAND_STACK_CACHE.values())
            while total > _BAND_STACK_CACHE_MAX_BYTES and len(_BAND_STACK_CACHE) > 1:
                _, old = _BAND_STACK_CACHE.popitem(last=False)
                total -= _stack_bytes(old)
    finally:
        with _cache_lock:
            _STACK_INFLIGHT.pop(key, None)
        ev.set()
    return stack


def compute(index: str, bands: dict[str, np.ndarray]) -> np.ndarray:
    d = INDEX_DEFS.get(index)
    if d is None:
        raise BadRequest(f"Unknown index '{index}'. Use one of {sorted(INDEX_DEFS)}")
    with np.errstate(divide="ignore", invalid="ignore"):
        v = d["f"](bands)
    lo, hi = d["clip"]
    return np.clip(np.nan_to_num(v, nan=0.0, posinf=0.0, neginf=0.0), lo, hi).astype(np.float32)


CLOUD_RGBA = (208, 213, 221, 235)  # clouds / cloud shadows (SCL) inside the field: light grey, like OneSoil


def rgb8(rgb: np.ndarray, layer: str, valid: np.ndarray | None = None) -> np.ndarray:
    """Surface reflectance → 8-bit display colour.

    True colour (B04, B03, B02): one linear stretch shared by the three bands between the 1st and 99th percentile of
    the clear pixels (colour balance kept), a gentle gamma and a little saturation, so fields read clearly without the
    false look of per-band stretching. Without enough clear pixels (or for map tiles, which must match their
    neighbours) a fixed natural-colour range is used."""
    if layer == "truecolor":
        lo, hi = 0.0, 0.28
        if valid is not None and int(valid.sum()) >= 50:
            v = rgb[valid]
            plo, phi = np.percentile(v, [1, 99])
            if np.isfinite(plo) and np.isfinite(phi) and phi - plo > 0.02:
                lo, hi = max(0.0, float(plo)), float(phi)
        x = np.clip((rgb - lo) / max(hi - lo, 1e-6), 0, 1) ** (1 / 1.25)
        grey = x.mean(axis=-1, keepdims=True)
        x = np.clip(grey + (x - grey) * 1.15, 0, 1)
        return (x * 255).astype(np.uint8)
    return (np.clip(rgb / 0.5, 0, 1) ** (1 / 1.6) * 255).astype(np.uint8)


def composite_png(bands: dict[str, np.ndarray], inside: np.ndarray, layer: str, upscale: int = 4, valid: np.ndarray | None = None) -> bytes:
    """RGB composite of the field; clouds and their shadows (SCL) shown as light grey, never as ground."""
    rgb = np.stack([bands[b] for b in COMPOSITES[layer]], axis=-1)
    img8 = rgb8(rgb, layer, valid)
    rgba = np.dstack([img8, np.where(inside, 255, 0).astype(np.uint8)])
    img = Image.fromarray(rgba, "RGBA")  # true colour shows the clouds themselves
    upscale = max(1, min(upscale, MAX_RENDER_PX // max(img.width, img.height, 1)))
    if upscale > 1:
        img = img.resize((img.width * upscale, img.height * upscale), Image.NEAREST)
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def class_shares(index: str | None, v: np.ndarray) -> list[float] | None:
    """Share of the field's clear pixels in each class of the index colour standard (low to high values), the same
    breaks as the map legend; None for an index without published classes."""
    if not index or v.size == 0:
        return None
    from app.services import index_classes  # local: the standard is a data file, read once

    sc = index_classes.scheme(index)
    if not sc or not sc.get("classes"):
        return None
    breaks = [c["lo"] for c in sc["classes"][1:]]  # inner edges, ascending
    counts = np.bincount(np.digitize(v, breaks), minlength=len(sc["classes"]))
    return [round(float(c) / v.size, 4) for c in counts]


def statistics(values: np.ndarray, valid: np.ndarray, inside: np.ndarray, index: str | None = None) -> dict[str, float | None]:
    n_inside = int(inside.sum())
    v = values[valid]
    if v.size == 0:
        return {"mean": None, "median": None, "std": None, "p10": None, "p90": None, "min": None, "max": None, "valid_fraction": 0.0, "pixels": n_inside, "class_shares": None}
    p10, med, p90 = np.percentile(v, [10, 50, 90])
    return {
        "class_shares": class_shares(index, v),
        "mean": round(float(v.mean()), 4),
        "median": round(float(med), 4),
        "std": round(float(v.std()), 4),
        "p10": round(float(p10), 4),
        "p90": round(float(p90), 4),
        "min": round(float(v.min()), 4),
        "max": round(float(v.max()), 4),
        "valid_fraction": round(v.size / max(n_inside, 1), 4),
        "pixels": n_inside,
    }


def _hex(h: str) -> tuple[int, int, int]:
    return int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)


def colorize(values: np.ndarray, valid: np.ndarray, ramp: list[str], vmin: float, vmax: float, upscale: int = 4) -> bytes:
    stops = np.array([_hex(c) for c in ramp], dtype=np.float32)
    t = np.clip((values - vmin) / max(vmax - vmin, 1e-6), 0, 1) * (len(ramp) - 1)
    if len(ramp) == _ic.STEPS:  # a classed index ramp: the nearest step, so every pixel takes its class colour exactly
        t = np.rint(t)
    xs = np.arange(len(ramp))
    rgba = np.zeros((*values.shape, 4), dtype=np.uint8)
    for ch in range(3):
        rgba[..., ch] = np.interp(t, xs, stops[:, ch]).astype(np.uint8)
    rgba[..., 3] = np.where(valid, 255, 0)
    img = Image.fromarray(rgba, "RGBA")
    upscale = max(1, min(upscale, MAX_RENDER_PX // max(img.width, img.height, 1)))
    if upscale > 1:
        img = img.resize((img.width * upscale, img.height * upscale), Image.NEAREST)
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True, pnginfo=_tag())
    return buf.getvalue()


MAX_RENDER_PX = 1024  # long side of a field image: sharp on screen, small on disk and fast to render


def _fill_invalid(values: np.ndarray, valid: np.ndarray, iters: int = 6) -> np.ndarray:
    """Grow valid values a few pixels into gaps (cloud holes, the partial pixels along the boundary) so smoothing
    never blends with no-data. Remaining gaps get the field mean."""
    v = np.where(valid, values, np.nan).astype(np.float32)
    for _ in range(iters):
        gap = np.isnan(v)
        if not gap.any():
            break
        pad = np.pad(v, 1, constant_values=np.nan)
        nb = np.stack([pad[:-2, 1:-1], pad[2:, 1:-1], pad[1:-1, :-2], pad[1:-1, 2:]])
        have = ~np.isnan(nb)
        n = have.sum(axis=0)
        mean = np.where(have, nb, 0).sum(axis=0) / np.maximum(n, 1)
        v = np.where(gap & (n > 0), mean, v)
    return np.where(np.isnan(v), float(values[valid].mean()) if valid.any() else 0.0, v).astype(np.float32)


RENDER_VERSION = "9"  # 9 = NDVI classes over 0.1–0.85 (edges 0.25 · 0.4 · 0.55 · 0.7, where crops differ); 8 = the vigour classes in deeper colours (RdYlGn5 → vivid); 6/7 = sand and dark soil / crops no longer taken for cloud / shadow (scl_masked); stored index images: 2 = clouds drawn as clouds (was: transparent holes), 3 = the colour standard's classes, 4 = NDMI and NDWI on the Sentinel Hub ramps
# 5 = ColorBrewer classes for every index


def cloud_layer(stack: "BandStack") -> tuple[np.ndarray, np.ndarray] | None:
    """Clouds over the field as they look: thick cloud near-white and opaque, thin cirrus translucent, cloud shadow a
    dark veil — shaded by the scene's own reflectance so each cloud keeps its real shape and texture. Returns
    (RGB 0-255 float, alpha 0-1) at sensor resolution, or None when the field is clear."""
    scl = stack.bands.get("scl")
    hole = stack.inside & ~stack.valid
    if not hole.any():
        return None
    refl = [stack.bands[b] for b in ("blue", "green", "red") if b in stack.bands] or [v for k, v in stack.bands.items() if k != "scl"][:1]
    bright = np.clip((np.mean(refl, axis=0) - 0.06) / 0.45, 0, 1) if refl else np.full(hole.shape, 0.7, np.float32)
    if scl is None:  # no class layer: every hole is cloud
        thick, thin, shadow = hole, np.zeros_like(hole), np.zeros_like(hole)
    else:
        thick = hole & np.isin(scl, (1, 8, 9, 11))  # saturated / cloud / snow: white
        thin = hole & (scl == 10)
        shadow = hole & (scl == 3)
    alpha = np.zeros(hole.shape, np.float32)
    alpha[thick] = 0.80 + 0.18 * bright[thick]
    alpha[thin] = 0.40 + 0.35 * bright[thin]
    alpha[shadow] = 0.42
    grey = (212 + 43 * bright).astype(np.float32)
    rgb = np.stack([grey, grey, np.minimum(grey + 4, 255)], axis=-1)
    rgb[shadow] = (34, 40, 52)
    return rgb, alpha


def render_smooth(values: np.ndarray, stack: "BandStack", ramp: list[str], vmin: float, vmax: float, upscale: int = 4, clouds: bool = False) -> bytes:
    """Map-quality raster: values interpolated bilinearly (no 10 m blocks) and clipped by the field polygon rasterised
    at the output resolution, so the edge follows the boundary instead of a pixel staircase. With `clouds`, cloudy
    parts of a satellite date are drawn as the clouds themselves (soft-edged, see `cloud_layer`); otherwise cloud /
    no-data holes stay transparent."""
    h, w = values.shape
    up = max(1, min(upscale, MAX_RENDER_PX // max(h, w, 1)))
    cl = cloud_layer(stack) if clouds else None
    if cl is None and (up == 1 or not stack.valid.any() or stack.geom_proj is None):
        return colorize(values, stack.valid, ramp, vmin, vmax, up)
    if not stack.valid.any() and cl is None:
        return colorize(values, stack.valid, ramp, vmin, vmax, up)
    filled = _fill_invalid(values, stack.valid) if stack.valid.any() else np.full(values.shape, vmin, np.float32)
    big = np.asarray(Image.fromarray(filled, "F").resize((w * up, h * up), Image.BILINEAR), dtype=np.float32) if up > 1 else filled
    if stack.geom_proj is not None:
        t = stack.transform * Affine.scale(1 / up)
        inside_hi = ~geometry_mask([shapely.geometry.mapping(stack.geom_proj)], (h * up, w * up), t, all_touched=False)
    else:
        inside_hi = np.repeat(np.repeat(stack.inside, up, axis=0), up, axis=1)
    keep = stack.valid | ~stack.inside  # holes = inside the field but cloudy / no data
    keep_hi = np.repeat(np.repeat(keep, up, axis=0), up, axis=1)
    if cl is None:
        return colorize(big, inside_hi & keep_hi, ramp, vmin, vmax, upscale=1)
    # index colours everywhere inside (under a thin cloud the ground still shows), then the clouds on top
    stops = np.array([_hex(c) for c in ramp], dtype=np.float32)
    tt = np.clip((big - vmin) / max(vmax - vmin, 1e-6), 0, 1) * (len(ramp) - 1)
    xs = np.arange(len(ramp))
    base = np.stack([np.interp(tt, xs, stops[:, ch]) for ch in range(3)], axis=-1)
    crgb, ca = cl

    def hi(a: np.ndarray, blur: float) -> np.ndarray:  # 0-255 values, upsampled bilinearly, soft-edged
        img = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "L")
        if up > 1:
            img = img.resize((w * up, h * up), Image.BILINEAR)
        if blur > 0:
            img = img.filter(ImageFilter.GaussianBlur(blur))
        return np.asarray(img, dtype=np.float32)

    a_hi = hi(ca * 255, 0.9 * up) / 255
    c_hi = np.stack([hi(crgb[..., k] * (ca > 0) + 230 * (ca == 0), 0.4 * up) for k in range(3)], axis=-1)
    out = base * (1 - a_hi[..., None]) + c_hi * a_hi[..., None]
    nodata_hole = stack.inside & ~stack.valid & (ca == 0)  # no data at all (not a cloud): stays transparent
    nd_hi = np.repeat(np.repeat(nodata_hole, up, axis=0), up, axis=1)
    rgba = np.dstack([np.clip(out, 0, 255).astype(np.uint8), np.where(inside_hi & ~nd_hi, 255, 0).astype(np.uint8)])
    return _png(rgba)


def _tag():
    """The render-version stamp of a stored index image: an image drawn with today's colours is not drawn again."""
    from PIL import PngImagePlugin

    info = PngImagePlugin.PngInfo()
    info.add_text("ags-render", RENDER_VERSION)
    return info


def _png(rgba: np.ndarray) -> bytes:
    from PIL import PngImagePlugin

    info = PngImagePlugin.PngInfo()
    info.add_text("ags-render", RENDER_VERSION)
    buf = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(buf, "PNG", optimize=True, pnginfo=info)
    return buf.getvalue()


def corners(transform: Affine, shape: tuple[int, int], crs) -> list[list[float]]:
    from shapely.geometry import MultiPoint

    h, w = shape
    pts = [transform @ (0, 0), transform @ (w, 0), transform @ (w, h), transform @ (0, h)]
    mp = project(MultiPoint(pts), crs, "EPSG:4326")
    return [[round(p.x, 7), round(p.y, 7)] for p in mp.geoms]


# "Contrasted" stretches each image to its own spread. On a nearly uniform field (bare soil, a dense even canopy) that
# spread is only sensor noise, and stretching it paints random red/green blotches that are not in the field. The
# stretch is therefore never narrower than a fifth of the index's full range: real differences still stand out, noise
# stays one colour. Stored contrast images carry this version; older narrow ones are re-rendered.
# "Contrasted" stretches the colours over the field's own values (like the productivity map): a field whose NDVI only
# runs 0.06–0.14 still shows its weak and strong parts from red to green. The floor only keeps a truly uniform field
# (sensor noise) from being blown up into false patterns. v2 used a 20 % floor, which left low-vegetation fields pale.
CONTRAST_VERSION = "4"  # 4: the colour standard's family ramps
MIN_CONTRAST_SHARE = 0.05
_OLD_MIN_CONTRAST_SHARE = 0.2


def min_contrast_span(index: str) -> float:
    lo, hi = ABS_RANGE[index]
    return (hi - lo) * MIN_CONTRAST_SHARE


def widen_range(index: str, lo: float, hi: float) -> tuple[float, float]:
    """A contrast range at least `min_contrast_span` wide, centred on the data and kept inside the index's range."""
    span = min_contrast_span(index)
    if hi - lo >= span:
        return float(lo), float(hi)
    alo, ahi = ABS_RANGE[index]
    mid = (lo + hi) / 2
    lo, hi = mid - span / 2, mid + span / 2
    if lo < alo:
        lo, hi = alo, alo + span
    elif hi > ahi:
        lo, hi = ahi - span, ahi
    return float(lo), float(hi)


def contrast_is_narrow(index: str, p10: float | None, p90: float | None) -> bool:
    """Could this observation's stored contrast image differ from today's stretch (noise before v2, too wide in v2)?"""
    if index not in INDEX_DEFS or p10 is None or p90 is None:
        return False
    lo, hi = ABS_RANGE[index]
    return (p90 - p10) < (hi - lo) * _OLD_MIN_CONTRAST_SHARE


def render_range(index: str, values: np.ndarray, valid: np.ndarray, stretch: str) -> tuple[float, float]:
    if stretch == "relative" and valid.any():
        lo, hi = np.percentile(values[valid], [2, 98])
        return widen_range(index, float(lo), float(hi))
    return ABS_RANGE[index]


def analyze(scene: dict, geom4326, index: str, stretch: str = "absolute") -> dict[str, Any]:
    if index in COMPOSITES:
        stack = read_bands_cached(scene, geom4326, list(COMPOSITES[index]))
        n_inside = int(stack.inside.sum())
        stats = {k: None for k in ("mean", "median", "std", "p10", "p90", "min", "max")}
        stats |= {"valid_fraction": round(int(stack.valid.sum()) / max(n_inside, 1), 4), "pixels": n_inside}
        return {
            "stats": stats,
            "png": composite_png(stack.bands, stack.inside, index, valid=stack.valid),
            "corners": corners(stack.transform, stack.inside.shape, stack.crs),
            "range": None,
            "values": None,
            "stack": stack,
        }
    if index not in INDEX_DEFS:
        raise BadRequest(f"Unknown layer '{index}'. Use one of {LAYERS}")
    stack = read_bands_cached(scene, geom4326, list(INDEX_BANDS[index]))
    values = compute(index, stack.bands)
    stats = statistics(values, stack.valid, stack.inside, index)
    ramp = RAMPS[INDEX_DEFS[index]["ramp"]]
    vmin, vmax = render_range(index, values, stack.valid, stretch)
    cmin, cmax = render_range(index, values, stack.valid, "relative")
    return {
        "stats": stats,
        # both renderings are made from the one read: switching "Contrasted" <-> absolute on the map is free
        "png": render_smooth(values, stack, abs_ramp(index), *ABS_RANGE[index], clouds=True),
        "png_contrast": render_smooth(values, stack, ramp, cmin, cmax, clouds=True),
        "corners": corners(stack.transform, values.shape, stack.crs),
        "range": [round(vmin, 4), round(vmax, 4)],
        "range_contrast": [round(cmin, 4), round(cmax, 4)],
        "values": values,
        "stack": stack,
    }

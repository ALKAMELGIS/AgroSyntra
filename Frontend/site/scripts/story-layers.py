"""Builds the landing story's lens layers from the flowering branch photo (public/story/bloom.webp).

Each layer is the same picture recoloured as a satellite reading would show it. The values come from the photo's own
visible-band greenness (ExG = (2G − R − B) / (R + G + B)), so they illustrate the idea; they are not a measurement.
Run: python3 scripts/story-layers.py   (needs numpy and Pillow)
"""
import numpy as np
from PIL import Image, ImageFilter

SRC = "public/story/bloom.webp"
B = np.asarray(Image.open(SRC).convert("RGB")).astype(float)
R, G, Bl = B[..., 0], B[..., 1], B[..., 2]
L = (R + G + Bl) / 3
obj = np.clip((L - 22) / 70, 0, 1)[..., None]           # the branch and plants; the dark ground stays dark
exg = (2 * G - R - Bl) / (R + G + Bl + 30)
veg = np.clip((exg + 0.02) / 0.4, 0, 1)
wet = np.clip(exg * 2.2 + 0.35, 0, 1)
zones = np.floor(np.clip(veg, 0, 0.999) * 5) / 4

def ramp(stops, x):
    x = np.clip(x, 0, 1); out = np.zeros(x.shape + (3,)); ps = np.linspace(0, 1, len(stops))
    cs = np.array([[int(h[i:i + 2], 16) for i in (1, 3, 5)] for h in stops], float)
    for k in range(3): out[..., k] = np.interp(x, ps, cs[:, k])
    return out

def mix(top): return B * 0.12 * (1 - obj) + top * (0.25 + 0.75 * obj) * obj
def save(a, name): Image.fromarray(np.clip(a, 0, 255).astype("uint8")).save(f"public/story/{name}.webp", quality=80)

NDVI = ["#A31A1A", "#D7261E", "#EF5A2A", "#F88B32", "#F5C33B", "#CFDC45", "#93CC4C", "#52B348", "#1E9A44", "#0B7036"]
NDMI = ["#8C510A", "#BF812D", "#DFC27D", "#F6E8C3", "#C7EAE5", "#80CDC1", "#35978F", "#01665E"]
ZONES = ["#E9D8A6", "#C9D77E", "#8CC46B", "#4FA65F", "#1F7A4D"]
NDRE = ["#440154", "#3B528B", "#21918C", "#5EC962", "#FDE725"]
HEAT = ["#000004", "#57106E", "#BC3754", "#F98E09", "#FCFFA4"]
heat = np.clip(L / 230, 0, 1); ndre = np.clip(L / 200 * 0.6 + veg * 0.5, 0, 1)
save(mix(ramp(NDVI, veg)), "ndvi"); save(mix(ramp(NDMI, wet)), "ndmi"); save(mix(ramp(ZONES, zones)), "zones")
save(mix(ramp(NDRE, ndre)), "ndre"); save(mix(ramp(HEAT, heat)), "heat"); save(B * 0.42, "base")
g = Image.open(SRC).convert("L").filter(ImageFilter.GaussianBlur(1.2)).filter(ImageFilter.FIND_EDGES)
e = np.clip((np.asarray(g).astype(float) - 6) * 6, 0, 255)[..., None]
save(B * 0.18 + e * np.array([0.85, 1, 0.88]), "edges")


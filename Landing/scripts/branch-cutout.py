"""Light theme: the branch photographs without their black ground, so they sit on pearl paper in their real colours.

BiRefNet (rembg) on a brightened copy finds the branch; the mask of the flowering branch also cuts its reading layers
(ndvi, ndmi, zones: the same frame). Writes <name>-l.webp with alpha. Runs in GitHub Actions (needs ~6 GB of memory):
Actions ▸ Landing cutout. Usage: python scripts/branch-cutout.py <out_dir>
"""
import sys, os
import numpy as np
from PIL import Image
from rembg import remove, new_session

src, out = "Landing/public/story", sys.argv[1]
os.makedirs(out, exist_ok=True)
s = new_session("birefnet-general")


def mask(name):
    im = Image.open(f"{src}/{name}.webp").convert("RGB")
    a = np.asarray(im).astype(np.float32) / 255
    bright = Image.fromarray((np.clip((a ** 0.45) * 1.4, 0, 1) * 255).astype(np.uint8))  # the model sees the branch, not the night
    return remove(bright, session=s, only_mask=True)


masks = {"charred": mask("charred"), "bloom": mask("bloom")}
for name, m in [("charred", masks["charred"]), ("bloom", masks["bloom"]), ("ndvi", masks["bloom"]), ("ndmi", masks["bloom"]), ("zones", masks["bloom"])]:
    im = Image.open(f"{src}/{name}.webp").convert("RGB")
    im.putalpha(m)
    im.save(f"{out}/{name}-l.webp", quality=88, alpha_quality=95, method=6)
    print("wrote", name)

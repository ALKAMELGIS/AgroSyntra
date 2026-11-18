"""Add an "is this a leaf the model knows?" output to the trained classifier and re-export it.

A softmax always picks one of the 38 classes, even for a logo or a wall. The guard measures how far the image's features
(the 576-d pooled vector before the classifier) are from the training leaves of the nearest class (Mahalanobis distance
with a shared covariance) and divides by the 99.5th percentile of that distance on the validation leaves:

    ood < 1  → like the leaves it was trained on      ood ≥ 1 → unlike them: the app says "not sure / not a known leaf"

    python ood.py --run out/ --cache cache/ --extra-ood <folder of non-leaf images, optional>

Writes out/plant-mnv3s.onnx (outputs: probs, ood) and adds the guard's numbers to out/metrics.json.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from train import SPLIT_AT, Head, backbone, load_img, log


class Guarded(nn.Module):
    def __init__(self, stem, head, T, mu, prec, thr):
        super().__init__()
        self.stem, self.head = stem, head
        self.register_buffer("t", torch.tensor(float(T)))
        self.register_buffer("mu", mu)            # (C, D)
        self.register_buffer("prec", prec)        # (D, D)
        self.register_buffer("muP", mu @ prec)    # (C, D)
        self.register_buffer("muPmu", (mu @ prec * mu).sum(1))  # (C,)
        self.register_buffer("thr", torch.tensor(float(thr)))

    def feats(self, x):
        h = self.head
        return h.pool(h.conv(h.blocks(self.stem(x)))).flatten(1)

    def forward(self, x):
        f = self.feats(x)
        h = self.head
        logits = h.fc2(h.act(h.fc1(f)))
        d = (f @ self.prec * f).sum(1, keepdim=True) - 2 * f @ self.muP.T + self.muPmu  # (N, C) squared distances
        return F.softmax(logits / self.t, dim=1), d.min(1).values.clamp(min=0).sqrt() / self.thr


@torch.no_grad()
def pooled(head: Head, x: torch.Tensor, bs: int = 256) -> torch.Tensor:
    head.eval()
    out = []
    for i in range(0, len(x), bs):
        out.append(head.pool(head.conv(head.blocks(x[i:i + bs].float()))).flatten(1))
    return torch.cat(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", type=Path, required=True)
    ap.add_argument("--cache", type=Path, required=True)
    ap.add_argument("--extra-ood", type=Path, help="folder of images that are not crop leaves, to report how many are caught")
    a = ap.parse_args()
    labels = json.loads((a.run / "labels.json").read_text())
    n = len(labels["classes"])
    m = backbone()
    stem = nn.Sequential(*list(m.features)[:SPLIT_AT]).eval()
    head = Head(m, n)
    head.load_state_dict(torch.load(a.run / "head.pt"))
    head.eval()
    tr, va, te = (torch.load(a.cache / f"{k}.pt") for k in ("train", "val", "test"))
    ftr, fva, fte = pooled(head, tr["x"]), pooled(head, va["x"]), pooled(head, te["x"])
    log("features", tuple(ftr.shape))
    mu = torch.stack([ftr[tr["y"] == c].mean(0) for c in range(n)])
    cen = ftr - mu[tr["y"]]
    cov = cen.T @ cen / len(cen) + 1e-3 * torch.eye(cen.shape[1])
    prec = torch.linalg.inv(cov)

    def dist(f):
        d = (f @ prec * f).sum(1, keepdim=True) - 2 * f @ (mu @ prec).T + (mu @ prec * mu).sum(1)
        return d.min(1).values.clamp(min=0).sqrt()

    dv = dist(fva)
    thr = float(torch.quantile(dv, 0.995))
    dt = dist(fte) / thr
    log(f"threshold {thr:.2f}; test leaves flagged as unknown: {(dt >= 1).float().mean().item():.4f}")
    full = Guarded(stem, head, labels["temperature"], mu, prec, thr).eval()
    report = {"threshold_distance": round(thr, 3), "val_quantile": 0.995, "test_leaves_flagged": round((dt >= 1).float().mean().item(), 4)}
    if a.extra_ood and a.extra_ood.exists():
        imgs = [p for p in sorted(a.extra_ood.rglob("*")) if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")]
        if imgs:
            with torch.no_grad():
                _, o = full(torch.from_numpy(np.stack([load_img(str(p)) for p in imgs])))
            caught = (o >= 1).float().mean().item()
            report.update({"extra_ood_images": len(imgs), "extra_ood_caught": round(caught, 4)})
            log(f"non-leaf images caught: {caught:.2%} of {len(imgs)}")
            for p, v in zip(imgs, o.tolist()):
                log(f"  {p.name}: ood {v:.2f}")
    torch.onnx.export(full, torch.randn(1, 3, 224, 224), a.run / "plant-mnv3s.onnx", input_names=["image"], output_names=["probs", "ood"],
                      opset_version=17, dynamic_axes={"image": {0: "n"}, "probs": {0: "n"}, "ood": {0: "n"}}, dynamo=False)
    met = json.loads((a.run / "metrics.json").read_text())
    met["ood_guard"] = report
    (a.run / "metrics.json").write_text(json.dumps(met, indent=1))
    log("exported with guard", a.run / "plant-mnv3s.onnx")


if __name__ == "__main__":
    main()

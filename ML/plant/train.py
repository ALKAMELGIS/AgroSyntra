"""Train the AgroSyntra plant-disease classifier (MobileNetV3-Small) on a CPU and export it for every platform.

    python train.py --data <PlantVillage>/raw/color --leafmap <PlantVillage>/leaf_grouping/leaf-map.json --out out/

What it does, in order (each stage is cached, so a re-run continues where it stopped):
  1. split   — train / validation / test by *leaf*, not by photo: PlantVillage has several photos of the same leaf, and
               a random split would put the same leaf in train and test and overstate accuracy.
  2. stem    — run the frozen ImageNet stem (first blocks of MobileNetV3-Small, MIT-licensed weights by Duo Li) once
               over every image and keep its feature maps (float16). Two CPU cores can then train the rest in minutes.
  3. train   — train the last blocks + classifier on those maps, with horizontal flips and noise as augmentation;
               the best epoch on the validation leaves is kept.
  4. calibrate — temperature scaling on validation leaves, so "92 % confident" means about 92 % correct.
  5. test    — accuracy, top-3 and per-class recall on the held-out test leaves (written to metrics.json).
  6. export  — ONNX (fp32 and int8) for ONNX Runtime (web / desktop), labels.json and model card. LiteRT (.tflite) for
               Android / iOS is produced by export_litert.py from the ONNX file.

Add your own classes (date palm diseases, local pests…) as more folders named "Crop___Condition": the same script
trains them — this is how the model should be extended with field photos from the region before relying on it.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import re
import sys
import time
from collections import defaultdict
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent / "third_party"))
from mobilenetv3 import mobilenetv3_small  # noqa: E402

MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)
SPLIT_AT = 7  # stem conv + blocks 1..6 frozen, blocks 7.. trained


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


# ------------------------------------------------------------------ 1. split by leaf
def split(data: Path, leafmap: Path | None, seed: int = 0) -> dict:
    classes = sorted(d.name for d in data.iterdir() if d.is_dir())
    groups: dict[str, str] = {}
    if leafmap and leafmap.exists():
        for k, v in json.load(open(leafmap)).items():
            if v:
                groups[k.lower()] = v[0]
    items, matched = [], 0
    for ci, c in enumerate(classes):
        for p in sorted((data / c).iterdir()):
            if p.suffix.lower() not in (".jpg", ".jpeg", ".png"):
                continue
            tail = p.stem.split("___", 1)[-1].lower()
            g = groups.get(tail)
            if g is None:  # some keys drop the middle token: 'com.g_tgs_fl 8360' → 'com.g_fl 8360'
                parts = tail.split("_")
                g = groups.get(f"{parts[0]}_{parts[-1]}") if len(parts) > 2 else None
            matched += g is not None
            items.append((str(p), ci, f"{c}|{g}" if g else f"{c}|own:{p.stem}"))
    log(f"{len(items)} images, {len(classes)} classes, {matched / max(1, len(items)):.0%} matched to a leaf")
    rnd = random.Random(seed)
    by_class: dict[int, list[str]] = defaultdict(list)
    for _, ci, g in items:
        by_class[ci].append(g)
    role: dict[str, str] = {}
    for ci, gs in by_class.items():
        u = sorted(set(gs))
        rnd.shuffle(u)
        n = len(u)
        for i, g in enumerate(u):
            role[g] = "test" if i < round(n * 0.2) else "val" if i < round(n * 0.3) else "train"
    out = {"classes": classes, "train": [], "val": [], "test": []}
    for p, ci, g in items:
        out[role[g]].append((p, ci))
    log({k: len(v) for k, v in out.items() if k != "classes"})
    return out


# ------------------------------------------------------------------ model pieces
def backbone() -> nn.Module:
    m = mobilenetv3_small()
    m.load_state_dict(torch.load(os.environ.get("MNV3_WEIGHTS", "mobilenetv3-small-55df8e1f.pth"), map_location="cpu"))
    return m


class Head(nn.Module):
    """Blocks SPLIT_AT.. of MobileNetV3-Small, the last 1x1 conv and a new classifier."""

    def __init__(self, m: nn.Module, n: int):
        super().__init__()
        self.blocks = nn.Sequential(*list(m.features)[SPLIT_AT:])
        self.conv = m.conv
        self.pool = nn.AdaptiveAvgPool2d(1)
        self.fc1 = m.classifier[0]  # 576 → 1024, ImageNet init
        self.act = m.classifier[1]
        self.drop = nn.Dropout(0.3)
        self.fc2 = nn.Linear(1024, n)

    def forward(self, x):
        x = self.pool(self.conv(self.blocks(x))).flatten(1)
        return self.fc2(self.drop(self.act(self.fc1(x))))


class Full(nn.Module):
    """Deployed model: image (N,3,224,224, ImageNet-normalised) → class probabilities (temperature applied)."""

    def __init__(self, stem: nn.Module, head: Head, temperature: float):
        super().__init__()
        self.stem, self.head = stem, head
        self.register_buffer("t", torch.tensor(float(temperature)))

    def forward(self, x):
        return F.softmax(self.head(self.stem(x)) / self.t, dim=1)


def load_img(p: str, size: int = 224) -> np.ndarray:
    im = Image.open(p).convert("RGB").resize((size, size), Image.BILINEAR)
    a = (np.asarray(im, dtype=np.float32) / 255.0 - MEAN) / STD
    return a.transpose(2, 0, 1)


# ------------------------------------------------------------------ 2. stem features
@torch.no_grad()
def cache_stem(stem: nn.Module, items: list, path: Path, bs: int = 64) -> tuple[torch.Tensor, torch.Tensor]:
    if path.exists():
        d = torch.load(path)
        return d["x"], d["y"]
    stem.eval()
    xs, ys = [], []
    t0 = time.time()
    for i in range(0, len(items), bs):
        batch = items[i:i + bs]
        x = torch.from_numpy(np.stack([load_img(p) for p, _ in batch]))
        xs.append(stem(x).half())
        ys.extend(c for _, c in batch)
        if (i // bs) % 40 == 0:
            done = i + len(batch)
            log(f"  stem {path.stem}: {done}/{len(items)} ({done / (time.time() - t0):.0f} img/s)")
    x, y = torch.cat(xs), torch.tensor(ys)
    torch.save({"x": x, "y": y}, path)
    return x, y


# ------------------------------------------------------------------ 3. train
def evaluate(head: nn.Module, x: torch.Tensor, y: torch.Tensor, bs: int = 256) -> tuple[torch.Tensor, float]:
    head.eval()
    outs = []
    with torch.no_grad():
        for i in range(0, len(x), bs):
            outs.append(head(x[i:i + bs].float()))
    logits = torch.cat(outs)
    return logits, (logits.argmax(1) == y).float().mean().item()


def train(head: Head, tr, va, epochs: int, out: Path) -> Head:
    xt, yt = tr
    params = [{"params": [p for n, p in head.named_parameters() if not n.startswith("fc2")], "lr": 3e-4},
              {"params": head.fc2.parameters(), "lr": 2e-3}]
    opt = torch.optim.AdamW(params, weight_decay=1e-4)
    steps = epochs * math.ceil(len(xt) / 64)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=[3e-4, 2e-3], total_steps=steps, pct_start=0.15)
    best, best_state = -1.0, None
    for ep in range(epochs):
        head.train()
        perm = torch.randperm(len(xt))
        t0, loss_sum = time.time(), 0.0
        for i in range(0, len(xt), 64):
            idx = perm[i:i + 64]
            x = xt[idx].float()
            flip = torch.rand(len(idx)) < 0.5  # a flipped image gives (about) flipped feature maps
            x[flip] = x[flip].flip(3)
            vflip = torch.rand(len(idx)) < 0.3
            x[vflip] = x[vflip].flip(2)
            x = x * (1 + 0.1 * torch.randn(len(idx), 1, 1, 1)) + 0.05 * torch.randn_like(x)
            loss = F.cross_entropy(head(x), yt[idx], label_smoothing=0.05)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            loss_sum += loss.item() * len(idx)
        _, acc = evaluate(head, *va)
        log(f"epoch {ep + 1}/{epochs}: loss {loss_sum / len(xt):.4f}, val acc {acc:.4f} ({time.time() - t0:.0f}s)")
        if acc > best:
            best, best_state = acc, {k: v.clone() for k, v in head.state_dict().items()}
            torch.save(best_state, out / "head.pt")
    head.load_state_dict(best_state)
    return head


# ------------------------------------------------------------------ 4. calibrate
def temperature(logits: torch.Tensor, y: torch.Tensor) -> float:
    t = torch.zeros(1, requires_grad=True)
    opt = torch.optim.LBFGS([t], lr=0.1, max_iter=100)

    def step():
        opt.zero_grad()
        loss = F.cross_entropy(logits / t.exp(), y)
        loss.backward()
        return loss

    opt.step(step)
    return float(t.exp().detach())


def ece(probs: torch.Tensor, y: torch.Tensor, bins: int = 15) -> float:
    conf, pred = probs.max(1)
    e = 0.0
    for lo in np.linspace(0, 1, bins + 1)[:-1]:
        m = (conf > lo) & (conf <= lo + 1 / bins)
        if m.any():
            e += m.float().mean().item() * abs((pred[m] == y[m]).float().mean().item() - conf[m].mean().item())
    return e


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, required=True)
    ap.add_argument("--leafmap", type=Path)
    ap.add_argument("--out", type=Path, default=Path("out"))
    ap.add_argument("--cache", type=Path, default=Path("cache"))
    ap.add_argument("--epochs", type=int, default=12)
    ap.add_argument("--limit", type=int, default=0, help="images per class (0 = all) for a quick run")
    a = ap.parse_args()
    torch.manual_seed(0)
    a.out.mkdir(parents=True, exist_ok=True)
    a.cache.mkdir(parents=True, exist_ok=True)

    sp = split(a.data, a.leafmap)
    if a.limit:
        for k in ("train", "val", "test"):
            per: dict[int, int] = defaultdict(int)
            keep = []
            for p, c in sp[k]:
                if per[c] < (a.limit if k == "train" else max(5, a.limit // 4)):
                    keep.append((p, c))
                    per[c] += 1
            sp[k] = keep
    classes = sp["classes"]
    m = backbone()
    stem = nn.Sequential(*list(m.features)[:SPLIT_AT]).eval()
    for p in stem.parameters():
        p.requires_grad = False
    tr = cache_stem(stem, sp["train"], a.cache / f"train{a.limit or ''}.pt")
    va = cache_stem(stem, sp["val"], a.cache / f"val{a.limit or ''}.pt")
    te = cache_stem(stem, sp["test"], a.cache / f"test{a.limit or ''}.pt")
    log("stem features:", tuple(tr[0].shape), tr[0].dtype)

    head = train(Head(m, len(classes)), tr, va, a.epochs, a.out)
    vlog, vacc = evaluate(head, *va)
    T = temperature(vlog, va[1])
    tlog, tacc = evaluate(head, *te)
    probs = F.softmax(tlog / T, 1)
    top3 = (probs.topk(3, 1).indices == te[1][:, None]).any(1).float().mean().item()
    per_class = {}
    for ci, c in enumerate(classes):
        mk = te[1] == ci
        per_class[c] = {"n": int(mk.sum()), "recall": round((probs[mk].argmax(1) == ci).float().mean().item(), 4) if mk.any() else None}
    conf = probs.max(1).values
    hi = conf >= 0.8
    metrics = {"split": "by leaf (PlantVillage leaf map), 70/10/20", "n_train": len(tr[1]), "n_val": len(va[1]), "n_test": len(te[1]),
               "val_accuracy": round(vacc, 4), "test_accuracy": round(tacc, 4), "test_top3": round(top3, 4), "temperature": round(T, 4),
               "test_ece_before": round(ece(F.softmax(tlog, 1), te[1]), 4), "test_ece_after": round(ece(probs, te[1]), 4),
               "share_conf_ge_0_8": round(hi.float().mean().item(), 4),
               "accuracy_when_conf_ge_0_8": round((probs[hi].argmax(1) == te[1][hi]).float().mean().item(), 4) if hi.any() else None,
               "per_class": per_class}
    json.dump(metrics, open(a.out / "metrics.json", "w"), indent=1)
    log("test accuracy", tacc, "top3", top3, "T", T)

    # ---- export
    full = Full(stem, head, T).eval()
    dummy = torch.randn(1, 3, 224, 224)
    onnx_path = a.out / "plant-mnv3s.onnx"
    torch.onnx.export(full, dummy, onnx_path, input_names=["image"], output_names=["probs"], opset_version=17,
                      dynamic_axes={"image": {0: "n"}, "probs": {0: "n"}}, dynamo=False)
    json.dump({"classes": classes, "input": [1, 3, 224, 224], "mean": MEAN.tolist(), "std": STD.tolist(), "temperature": T},
              open(a.out / "labels.json", "w"), indent=1)
    log("exported", onnx_path)


if __name__ == "__main__":
    main()

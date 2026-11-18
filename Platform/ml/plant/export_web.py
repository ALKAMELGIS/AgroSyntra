"""Package the trained models for the apps: int8 quantisation (smaller, faster on CPU), an accuracy check of the
quantised model against the float one on the held-out test leaves, and the manifest the apps read.

    python export_web.py --run out/ --data <PlantVillage>/raw/color --leafmap <...>/leaf-map.json \
        --yolox yolox_nano.onnx --dest ../../../Frontend/public/models
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import numpy as np
import onnxruntime as ort
from onnxruntime.quantization import CalibrationDataReader, QuantFormat, QuantType, quantize_static

from train import load_img, split

COCO = ["person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat", "traffic light", "fire hydrant",
        "stop sign", "parking meter", "bench", "bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe",
        "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee", "skis", "snowboard", "sports ball", "kite", "baseball bat",
        "baseball glove", "skateboard", "surfboard", "tennis racket", "bottle", "wine glass", "cup", "fork", "knife", "spoon", "bowl",
        "banana", "apple", "sandwich", "orange", "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch",
        "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse", "remote", "keyboard", "cell phone", "microwave",
        "oven", "toaster", "sink", "refrigerator", "book", "clock", "vase", "scissors", "teddy bear", "hair drier", "toothbrush"]


class Reader(CalibrationDataReader):
    def __init__(self, paths: list[str], name: str):
        self.it = iter([{name: load_img(p)[None]} for p in paths])

    def get_next(self):
        return next(self.it, None)


def accuracy(model: Path, items: list) -> float:
    s = ort.InferenceSession(str(model), providers=["CPUExecutionProvider"])
    name = s.get_inputs()[0].name
    ok = 0
    for i in range(0, len(items), 32):
        batch = items[i:i + 32]
        p = s.run(["probs"], {name: np.stack([load_img(x) for x, _ in batch])})[0]
        ok += int((p.argmax(1) == np.array([c for _, c in batch])).sum())
    return ok / len(items)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", type=Path, required=True)
    ap.add_argument("--data", type=Path, required=True)
    ap.add_argument("--leafmap", type=Path)
    ap.add_argument("--yolox", type=Path, required=True)
    ap.add_argument("--dest", type=Path, required=True)
    ap.add_argument("--check", type=int, default=2000, help="test images for the fp32 / int8 comparison")
    ap.add_argument("--version", default="1.0.0")
    a = ap.parse_args()
    a.dest.mkdir(parents=True, exist_ok=True)
    sp = split(a.data, a.leafmap)
    rng = np.random.default_rng(0)
    calib = [sp["val"][i][0] for i in rng.choice(len(sp["val"]), 300, replace=False)]
    test = [sp["test"][i] for i in rng.choice(len(sp["test"]), min(a.check, len(sp["test"])), replace=False)]

    fp32 = a.run / "plant-mnv3s.onnx"
    int8 = a.run / "plant-mnv3s.int8.onnx"
    name = ort.InferenceSession(str(fp32), providers=["CPUExecutionProvider"]).get_inputs()[0].name
    quantize_static(str(fp32), str(int8), Reader(calib, name), quant_format=QuantFormat.QDQ, per_channel=True,
                    activation_type=QuantType.QUInt8, weight_type=QuantType.QInt8)
    acc32, acc8 = accuracy(fp32, test), accuracy(int8, test)
    print(f"fp32 {acc32:.4f}  int8 {acc8:.4f} on {len(test)} test leaves")
    use = int8 if acc8 >= acc32 - 0.01 else fp32  # keep int8 only if it costs under one point

    metrics = json.loads((a.run / "metrics.json").read_text())
    metrics.update({"int8_check": {"n": len(test), "fp32": round(acc32, 4), "int8": round(acc8, 4)}, "shipped": use.name})
    (a.run / "metrics.json").write_text(json.dumps(metrics, indent=1))
    shutil.copy(use, a.dest / "plant-mnv3s.onnx")
    shutil.copy(a.run / "labels.json", a.dest / "plant-mnv3s.labels.json")
    shutil.copy(a.yolox, a.dest / "yolox-nano.onnx")
    shutil.copy(a.run / "metrics.json", a.dest / "plant-mnv3s.metrics.json")
    man = {
        "classifier": {"id": "plant-mnv3s", "version": a.version, "file": "plant-mnv3s.onnx", "labels": "plant-mnv3s.labels.json", "input": 224,
                       "quantized": use == int8, "metrics": {k: metrics[k] for k in ("test_accuracy", "test_top3", "n_test", "split", "test_ece_after", "ood_guard") if k in metrics},
                       "outputs": {"probs": "calibrated class probabilities", "ood": "≥ 1: not like the training leaves (unknown plant or not a leaf)"},
                       "trained_on": "PlantVillage leaf photos (14 crops, 38 classes)", "license": "MobileNetV3 weights: MIT (Duo Li)"},
        "detector": {"id": "yolox-nano-coco", "version": "0.1.1rc0", "file": "yolox-nano.onnx", "input": 416, "classes": COCO,
                     "license": "Apache-2.0 (Megvii YOLOX)"},
    }
    (a.dest / "manifest.json").write_text(json.dumps(man, indent=1))
    print("installed", use.name, "→", a.dest)


if __name__ == "__main__":
    main()

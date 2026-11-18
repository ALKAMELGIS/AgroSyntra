"""LiteRT (.tflite) for the Android and iOS apps, from the same ONNX model the web and desktop apps run.

    python export_litert.py --onnx ../../../Frontend/public/models/plant-mnv3s.onnx --labels ../../../Frontend/public/models/plant-mnv3s.labels.json \
        --data <PlantVillage>/raw/color --leafmap <...>/leaf-map.json --dest ../../../Mobile/flutter/assets/models

onnx2tf converts the graph to NHWC (input 1×224×224×3, float32, ImageNet-normalised, as in the ONNX model) and writes a
float32 .tflite; this script then checks it against ONNX Runtime on held-out test leaves before installing it.
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import onnxruntime as ort

from train import load_img, split


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--onnx", type=Path, required=True)
    ap.add_argument("--labels", type=Path, required=True)
    ap.add_argument("--data", type=Path, required=True)
    ap.add_argument("--leafmap", type=Path)
    ap.add_argument("--dest", type=Path, required=True)
    ap.add_argument("--check", type=int, default=500)
    a = ap.parse_args()
    work = Path(tempfile.mkdtemp())
    # fixed batch of 1 for the mobile runtime
    subprocess.run([sys.executable, "-m", "onnx2tf", "-i", str(a.onnx), "-o", str(work), "-ois", "image:1,3,224,224", "-n"], check=True)
    from ai_edge_litert.interpreter import Interpreter
    s = ort.InferenceSession(str(a.onnx), providers=["CPUExecutionProvider"])
    sp = split(a.data, a.leafmap)
    rng = np.random.default_rng(1)
    test = [sp["test"][i] for i in rng.choice(len(sp["test"]), min(a.check, len(sp["test"])), replace=False)]
    ref = [(s.run(["probs"], {"image": load_img(p)[None]})[0][0], c, p) for p, c in test]
    report = {}
    chosen = None
    for kind in ("float16", "float32"):  # the smaller one wins if it agrees with ONNX Runtime
        tfl = next(work.glob(f"*_{kind}.tflite"), None)
        if tfl is None:
            continue
        try:
            it = Interpreter(model_path=str(tfl), num_threads=2)
            it.allocate_tensors()
            it.invoke()
        except RuntimeError as e:  # e.g. a float16 graph some LiteRT kernels refuse
            print(kind, "not usable:", str(e).splitlines()[0][:120])
            report[kind] = {"error": str(e).splitlines()[0][:200]}
            continue
        inp = it.get_input_details()[0]
        out = next(o for o in it.get_output_details() if int(o["shape"][-1]) > 1)  # probs (the guard output has one value)
        agree = ok_tfl = ok_onnx = 0
        maxdiff = 0.0
        for po, c, p in ref:
            x = load_img(p)[None]
            it.set_tensor(inp["index"], x.transpose(0, 2, 3, 1).astype(np.float32) if list(inp["shape"]) == [1, 224, 224, 3] else x)
            it.invoke()
            pt = it.get_tensor(out["index"])[0]
            agree += int(po.argmax() == pt.argmax())
            ok_onnx += int(po.argmax() == c)
            ok_tfl += int(pt.argmax() == c)
            maxdiff = max(maxdiff, float(np.abs(po - pt).max()))
        n = len(ref)
        report[kind] = {"n": n, "same_top_class": round(agree / n, 4), "accuracy_litert": round(ok_tfl / n, 4), "accuracy_onnx": round(ok_onnx / n, 4),
                        "max_abs_prob_diff": round(maxdiff, 6), "size_mb": round(tfl.stat().st_size / 1e6, 2), "input": [int(v) for v in inp["shape"]]}
        print(kind, report[kind])
        if chosen is None and agree / n >= 0.995:
            chosen = (kind, tfl)
    if chosen is None:
        sys.exit("LiteRT model disagrees with ONNX; not installed")
    a.dest.mkdir(parents=True, exist_ok=True)
    shutil.copy(chosen[1], a.dest / "plant-mnv3s.tflite")
    shutil.copy(a.labels, a.dest / "plant-mnv3s.labels.json")
    (a.dest / "plant-mnv3s.litert-check.json").write_text(json.dumps({"shipped": chosen[0], **report}, indent=1))
    print("installed", a.dest / "plant-mnv3s.tflite")


if __name__ == "__main__":
    main()

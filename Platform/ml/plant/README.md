# AgroSyntra plant models (CPU only, on the device)

The plant camera in the web, desktop and mobile apps diagnoses a leaf **on the user's device**: no GPU, no cloud AI,
no external inference API. Once loaded, it works offline.

| Model | Task | Runtime | Size | Licence |
|---|---|---|---|---|
| `plant-mnv3s` — MobileNetV3-Small | crop + disease / healthy (38 classes) | ONNX Runtime Web (WASM, CPU) · ONNX Runtime CPU (desktop) · LiteRT (Android / iOS) | ≈6 MB | weights fine-tuned from MIT-licensed ImageNet weights (Duo Li, `third_party/`) |
| `yolox-nano-coco` — YOLOX-Nano | general objects in view (plants, people, animals, vehicles) | same | ≈3.6 MB | Apache-2.0 (Megvii) |

YOLOX was chosen over Ultralytics YOLO "nano" models because those are AGPL-3.0, which would force the whole
commercial product to be open-sourced or require an Ultralytics enterprise licence.

## Results (held-out test leaves — never seen in training)

| | |
|---|---|
| Test accuracy (10,726 photos, split by leaf) | **99.46%** |
| Top-3 accuracy | 99.97% |
| Calibration error (ECE) after temperature scaling | 0.19% (4.9% before) |
| Accuracy when the app shows ≥80% confidence (99.3% of photos) | 99.74% |
| Weakest classes | Potato healthy 77.8% (few photos), Maize grey leaf spot 93.2% |
| ONNX Runtime Web (browser, WASM, 1 thread) | ≈10–15 ms per photo on a laptop CPU |
| LiteRT (float32) vs ONNX on 500 test leaves | same answer 100%, max probability difference 0.00001 |
| int8 quantisation | rejected (87.2% vs 99.35%): float32 shipped |
| "Not a known leaf" guard | flags 0.26% of real test leaves; caught 54/54 non-leaf images (UI screenshots, logos, noise, plain colours) |

`ood.py` adds the guard: the Mahalanobis distance of the image's features to the nearest class of training leaves,
divided by the 99.5th percentile on validation leaves. Output `ood ≥ 1` → the apps say "not a leaf the model knows"
instead of naming a disease.

## How the classifier was trained

`train.py` — on 2 CPU cores in under an hour:

1. **Split by leaf**, not by photo: PlantVillage has several photos of the same leaf. A random split would put the same
   leaf in training and test and overstate accuracy. The PlantVillage leaf map groups the photos (78% matched; the rest
   are their own group). 70% train / 10% validation / 20% test leaves, per class.
2. The ImageNet stem (stem conv + first 6 blocks) is frozen and run once over every image; its feature maps are cached
   in float16. The remaining blocks and a new classifier are trained on them (flip / noise augmentation), and the best
   epoch on the validation leaves is kept.
3. **Temperature scaling** on the validation leaves calibrates the confidence: a "90%" should be right about 90% of
   the time. The apps show "uncertain" below 50%.
4. Accuracy, top-3 and per-class recall on the test leaves are in `metrics.json` (shipped as
   `Frontend/public/models/plant-mnv3s.metrics.json`).
5. `ood.py` adds the "not a known leaf" output (above).
6. `export_web.py` tries int8 quantisation and keeps it only if it costs less than one accuracy point (it did not for
   this network: MobileNetV3's hard-swish / squeeze-excite layers quantise poorly, so float32 is shipped).
   `export_litert.py` converts the ONNX model to LiteRT and checks it agrees with ONNX Runtime on test leaves before
   installing it in `Mobile/flutter/assets/models/`.

## Limits — read before relying on it

- **Lab photos.** PlantVillage photos are single leaves on a plain background. Field photos (several leaves, soil, sun,
  shadow) are harder. The original authors measured a large drop on field images. Treat a diagnosis as a lead to check
  in the field, as the app says.
- **Crops.** 14 crops: apple, blueberry, cherry, maize, grape, orange, peach, bell pepper, potato, raspberry, soybean,
  squash, strawberry and tomato. **Date palm, alfalfa, Rhodes grass, cucumber and local pests (red palm weevil,
  dubas bug…) are not in the model yet.**
- **The detector** is a general COCO model: it finds plants, people, animals and vehicles, not leaves or insects. A
  leaf / pest / tree detector needs a labelled dataset (boxes) from the region.
- **Data licence.** The PlantVillage repository has no licence file. Confirm the terms of use with the authors (EPFL /
  Penn State) before a commercial release, or retrain on your own photos (below).

## Extend it with your own photos (recommended before launch)

Add folders named `Crop___Condition` (for example `Date_palm___Graphiola_leaf_spot`, `Date_palm___healthy`) with
≥150 photos each, taken in the field with phones, then:

```bash
pip install torch torchvision onnx onnxruntime pillow
python train.py --data <folders> --leafmap <optional leaf map> --out out/ --epochs 14
python ood.py --run out/ --cache cache/ --extra-ood <folder of non-leaf photos>
python export_web.py --run out/ --data <folders> --yolox yolox_nano.onnx --dest ../../../Frontend/public/models
pip install tensorflow-cpu onnx2tf onnx-graphsurgeon sng4onnx tf_keras ai-edge-litert
python export_litert.py --onnx ../../../Frontend/public/models/plant-mnv3s.onnx --labels ../../../Frontend/public/models/plant-mnv3s.labels.json \
    --data <folders> --dest ../../../Mobile/flutter/assets/models
```

Then add the new classes' advice (cause, treatment, prevention in English and Arabic) to
`Backend/app/services/plant_ai.py`; the test `test_plant_advice_table_covers_every_class` fails until every class has
advice.

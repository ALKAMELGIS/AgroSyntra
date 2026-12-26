/**
 * On-device plant models, CPU only (ONNX Runtime Web, WebAssembly): nothing is sent to a cloud AI service and the
 * camera works offline once the page and the models have been loaded once (the service worker keeps them).
 *
 *   classify(): MobileNetV3-Small trained on leaf photos → crop + disease (or healthy) with a calibrated confidence
 *   detect():   YOLOX-Nano (COCO objects) → boxes for plants and other objects in view
 *
 * Mobile apps run the same models with LiteRT (.tflite); the desktop app with ONNX Runtime (CPU).
 */
import type * as OrtNS from "onnxruntime-web";

export type Pred = { label: string; p: number };
export type Box = { label: string; p: number; x: number; y: number; w: number; h: number }; // 0..1 of the image
export type Manifest = {
  classifier: { id: string; file: string; labels: string; input: number; version: string; metrics?: { test_accuracy?: number; test_top3?: number } };
  detector: { id: string; file: string; input: number; classes: string[]; version: string };
};

let ortP: Promise<typeof OrtNS> | null = null;
async function ort(): Promise<typeof OrtNS> {
  if (!ortP) {
    ortP = (async () => {
      const o = await import("onnxruntime-web/wasm");
      // the runtime files are copied next to the app at build time (scripts/copy-assets.mjs)
      const wasm = `${process.env.AGS_BASE_URL}ort/ort-wasm-simd-threaded.wasm`, mjs = `${process.env.AGS_BASE_URL}ort/ort-wasm-simd-threaded.mjs`;
      o.env.wasm.wasmPaths = { wasm, mjs };
      // threads need cross-origin isolation; without it one thread (still fast enough for 224 px)
      o.env.wasm.numThreads = (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
      o.env.wasm.proxy = false;
      return o as unknown as typeof OrtNS;
    })();
  }
  return ortP;
}

let manifestP: Promise<Manifest> | null = null;
export function manifest(): Promise<Manifest> {
  manifestP ??= fetch(`${process.env.AGS_BASE_URL}models/manifest.json`).then((r) => { if (!r.ok) throw new Error("Plant models are not installed"); return r.json(); });
  return manifestP;
}

type Loaded = { s: OrtNS.InferenceSession; m: Manifest; classes: string[]; mean: number[]; std: number[] };
let clsP: Promise<Loaded> | null = null;
let detP: Promise<{ s: OrtNS.InferenceSession; m: Manifest }> | null = null;

export function loadClassifier(): Promise<Loaded> {
  clsP ??= (async () => {
    const [o, m] = await Promise.all([ort(), manifest()]);
    const [s, lab] = await Promise.all([
      o.InferenceSession.create(`${process.env.AGS_BASE_URL}models/${m.classifier.file}`, { executionProviders: ["wasm"], graphOptimizationLevel: "all" }),
      fetch(`${process.env.AGS_BASE_URL}models/${m.classifier.labels}`).then((r) => r.json()),
    ]);
    return { s, m, classes: lab.classes, mean: lab.mean, std: lab.std };
  })().catch((e) => { clsP = null; throw e; });
  return clsP;
}

export function loadDetector() {
  detP ??= (async () => {
    const [o, m] = await Promise.all([ort(), manifest()]);
    const s = await o.InferenceSession.create(`${process.env.AGS_BASE_URL}models/${m.detector.file}`, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    return { s, m };
  })().catch((e) => { detP = null; throw e; });
  return detP;
}

type Src = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | ImageBitmap;
const size = (src: Src) => src instanceof HTMLVideoElement ? [src.videoWidth, src.videoHeight] : src instanceof HTMLImageElement ? [src.naturalWidth, src.naturalHeight] : [src.width, src.height];

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return [c, c.getContext("2d", { willReadFrequently: true })!] as const;
}

/** Centre square crop (the region the camera guide frames) → 224 px → ImageNet normalisation. */
export async function classify(src: Src, crop = 0.9): Promise<{ top: Pred[]; ood: number; ms: number }> {
  const { s, classes, mean, std, m } = await loadClassifier();
  const o = await ort();
  const n = m.classifier.input;
  const [w, h] = size(src);
  const side = Math.min(w, h) * crop;
  const [, ctx] = canvas(n, n);
  ctx.drawImage(src as CanvasImageSource, (w - side) / 2, (h - side) / 2, side, side, 0, 0, n, n);
  const px = ctx.getImageData(0, 0, n, n).data;
  const data = new Float32Array(3 * n * n);
  for (let i = 0, j = 0; i < n * n; i++, j += 4) {
    data[i] = (px[j] / 255 - mean[0]) / std[0];
    data[n * n + i] = (px[j + 1] / 255 - mean[1]) / std[1];
    data[2 * n * n + i] = (px[j + 2] / 255 - mean[2]) / std[2];
  }
  const t0 = performance.now();
  const out = await s.run({ [s.inputNames[0]]: new o.Tensor("float32", data, [1, 3, n, n]) });
  const probs = (out.probs ?? out[s.outputNames[0]]).data as Float32Array;
  // ≥ 1: the image is unlike every leaf the model was trained on (another plant, or not a leaf at all)
  const ood = out.ood ? Number((out.ood.data as Float32Array)[0]) : 0;
  const top = Array.from(probs, (p, i) => ({ label: classes[i], p })).sort((a, b) => b.p - a.p).slice(0, 5);
  return { top, ood, ms: performance.now() - t0 };
}

/** YOLOX-Nano: letterbox to 416 (pad 114, BGR 0–255, as trained), decode the 3 strides, class-aware NMS. */
export async function detect(src: Src, minScore = 0.35): Promise<{ boxes: Box[]; ms: number }> {
  const { s, m } = await loadDetector();
  const o = await ort();
  const n = m.detector.input;
  const [w, h] = size(src);
  const r = Math.min(n / w, n / h);
  const [, ctx] = canvas(n, n);
  ctx.fillStyle = "rgb(114,114,114)";
  ctx.fillRect(0, 0, n, n);
  ctx.drawImage(src as CanvasImageSource, 0, 0, w, h, 0, 0, w * r, h * r);
  const px = ctx.getImageData(0, 0, n, n).data;
  const data = new Float32Array(3 * n * n);
  for (let i = 0, j = 0; i < n * n; i++, j += 4) {
    data[i] = px[j + 2]; data[n * n + i] = px[j + 1]; data[2 * n * n + i] = px[j]; // BGR
  }
  const t0 = performance.now();
  const out = await s.run({ [s.inputNames[0]]: new o.Tensor("float32", data, [1, 3, n, n]) });
  const t = out[s.outputNames[0]];
  const pred = t.data as Float32Array;
  const [, rows, cols] = t.dims as number[];
  const nc = cols - 5;
  const cand: Box[] = [];
  let row = 0;
  for (const stride of [8, 16, 32]) {
    const g = n / stride;
    for (let gy = 0; gy < g; gy++) for (let gx = 0; gx < g; gx++, row++) {
      if (row >= rows) break;
      const b = row * cols;
      const obj = pred[b + 4];
      if (obj < minScore * 0.5) continue;
      let best = 0, bi = 0;
      for (let c = 0; c < nc; c++) { const v = pred[b + 5 + c]; if (v > best) { best = v; bi = c; } }
      const score = obj * best;
      if (score < minScore) continue;
      const cx = (pred[b] + gx) * stride, cy = (pred[b + 1] + gy) * stride;
      const bw = Math.exp(pred[b + 2]) * stride, bh = Math.exp(pred[b + 3]) * stride;
      cand.push({ label: m.detector.classes[bi] ?? String(bi), p: score, x: (cx - bw / 2) / r / w, y: (cy - bh / 2) / r / h, w: bw / r / w, h: bh / r / h });
    }
  }
  cand.sort((a, b) => b.p - a.p);
  const keep: Box[] = [];
  const iou = (a: Box, b: Box) => {
    const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
    const i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    return i / (a.w * a.h + b.w * b.h - i || 1);
  };
  for (const c of cand) if (keep.length < 30 && !keep.some((k) => k.label === c.label && iou(k, c) > 0.45)) keep.push(c);
  return {
    boxes: keep.map((b) => ({ ...b, x: Math.max(0, b.x), y: Math.max(0, b.y), w: Math.min(1 - Math.max(0, b.x), b.w), h: Math.min(1 - Math.max(0, b.y), b.h) })),
    ms: performance.now() - t0,
  };
}

/** "Tomato___Early_blight" → { crop: "Tomato", condition: "Early blight", healthy: false } */
export function parseLabel(label: string) {
  const [c, cond = ""] = label.split("___");
  const crop = c.split("_(")[0].split(",")[0].replace(/_/g, " ").trim();
  const condition = cond.replace(/_/g, " ").trim() || "unknown";
  return { crop, condition, healthy: condition.toLowerCase() === "healthy" };
}

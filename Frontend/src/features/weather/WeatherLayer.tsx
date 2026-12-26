import type { Map as MlMap } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { anomalyScale, layerOf, rgba, sample, type Grid, type LayerId, type Style } from "./layers";
import { forecast, isLimitError, LIMIT, type ModelId, type Place } from "./openMeteo";

const PAD = 0.3; // the painted canvas reaches 30 % past the map on every side
const CELL = 4; // painted at a quarter of the screen resolution, smoothed by the browser

type Painted = { west: number; south: number; east: number; north: number };
export type LayerState = {
  status: "idle" | "loading" | "ready" | "error"; error?: string; at?: number; extremes?: { lon: number; lat: number; v: number; hi: boolean }[];
  /** the model points inside the map view and the view's bounds: what the analysis is computed on */
  inView?: Place[]; bounds?: { west: number; south: number; east: number; north: number };
};

/**
 * The weather layer over the map: one grid request per view and model when the map stops (debounced, stale requests
 * cancelled), painted once on a canvas 30 % larger than the map; while the map moves the canvas follows it (pan and
 * zoom) without new requests. Wind streaks flow over every layer, paused while the map moves.
 */
export function WeatherLayer({ map, layer, model, style, onState }: {
  map: MlMap; layer: LayerId; model: ModelId; style: Style; onState: (s: LayerState) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wind = useRef<HTMLCanvasElement>(null);
  const painted = useRef<Painted | null>(null);
  const grid = useRef<Grid | null>(null);
  const moving = useRef(false);
  const [labels, setLabels] = useState<{ x: number; y: number; text: string; hi: boolean }[]>([]);
  const extremes = useRef<{ lon: number; lat: number; v: number; hi: boolean }[]>([]);
  const st = useRef(style); st.current = style;
  const lid = useRef(layer); lid.current = layer;
  const cb = useRef(onState); cb.current = onState;

  // place the painted canvas and the extreme labels where their ground is now
  const place = () => {
    const c = canvas.current, p = painted.current;
    if (!c || !p) return;
    if (!tilted()) {
      const a = map.project([p.west, p.north]), b = map.project([p.east, p.south]);
      Object.assign(c.style, { display: "", left: `${a.x}px`, top: `${a.y}px`, width: `${b.x - a.x}px`, height: `${b.y - a.y}px` });
    } else if (c.style.display !== "none" && !map.getSource("wt-ground")) c.style.display = "none"; // turned mid-move: the ground image takes over when the map stops
    const def = layerOf(lid.current);
    const W = map.getContainer().clientWidth, H = map.getContainer().clientHeight;
    setLabels(extremes.current.map((e) => { const q = map.project([e.lon, e.lat]); return { x: q.x, y: q.y, hi: e.hi, text: `${e.v.toFixed(def.unit === "mm/h" ? 2 : 0)}${def.unit === "%" ? " %" : def.unit === "°C" ? "°" : def.unit === "hPa" ? " hPa" : ""}` }; })
      .filter((l) => Number.isFinite(l.x) && l.x >= 0 && l.y >= 0 && l.x <= W && l.y <= H));
  };

  /**
   * Turned or tilted (3D): the screen-aligned canvas cannot follow a perspective view (its far corners project to huge
   * or invalid sizes, which stalled the page), so the grid is painted once in longitude / latitude and handed to the map
   * as an image on the ground: the map's own renderer drapes it over the globe and terrain, nothing moves per frame.
   */
  const tilted = () => map.getPitch() > 0.5 || Math.abs(map.getBearing()) > 0.5;
  const SRC = "wt-ground", LYR = "wt-ground";
  const dropGround = () => { try { if (map.getLayer(LYR)) map.removeLayer(LYR); if (map.getSource(SRC)) map.removeSource(SRC); } catch { /* map gone */ } };
  const paintGround = (g: Grid, def: ReturnType<typeof layerOf>, vals: number[], scale: ReturnType<typeof anomalyScale> | null) => {
    const cw = 256, ch = 256;
    const off = document.createElement("canvas");
    off.width = cw; off.height = ch;
    const ctx = off.getContext("2d")!;
    const img = ctx.createImageData(cw, ch);
    const s = st.current;
    // rows evenly spaced in Web Mercator y: the map stretches an image linearly in that space
    const my = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
    const lat = (y: number) => (Math.atan(Math.exp(y)) * 360) / Math.PI - 90;
    const yn = my(g.north), ys = my(g.south);
    for (let j = 0; j < ch; j++) {
      const la = lat(yn + ((ys - yn) * (j + 0.5)) / ch);
      for (let i = 0; i < cw; i++) {
        const lo = g.west + ((g.east - g.west) * (i + 0.5)) / cw;
        let v = sample(g, vals, lo, la);
        if (s.edges) {
          const gx = Math.round(((lo - g.west) / (g.east - g.west)) * (g.cols - 1)), gy = Math.round(((la - g.south) / (g.north - g.south)) * (g.rows - 1));
          v = vals[Math.max(0, Math.min(g.rows - 1, gy)) * g.cols + Math.max(0, Math.min(g.cols - 1, gx))];
        }
        const [r, gg, b, a] = rgba(def, v, scale, s);
        const k = (j * cw + i) * 4;
        img.data[k] = r; img.data[k + 1] = gg; img.data[k + 2] = b; img.data[k + 3] = a;
      }
    }
    ctx.putImageData(img, 0, 0);
    const coords: [[number, number], [number, number], [number, number], [number, number]] = [[g.west, g.north], [g.east, g.north], [g.east, g.south], [g.west, g.south]];
    const url = off.toDataURL();
    const src = map.getSource(SRC) as unknown as { updateImage?: (o: { url: string; coordinates: typeof coords }) => void } | undefined;
    if (src?.updateImage) src.updateImage({ url, coordinates: coords });
    else {
      map.addSource(SRC, { type: "image", url, coordinates: coords });
      // under the fields and their index images: the weather tints the ground, it never washes out the crop
      const below = map.getLayersOrder().find((id) => /^(farm-overlay|fields|field-|scene-|img)/.test(id));
      map.addLayer({ id: LYR, type: "raster", source: SRC, paint: { "raster-fade-duration": 0, "raster-resampling": "linear" } }, below);
    }
  };

  const paint = () => {
    const g = grid.current, c = canvas.current;
    if (!g || !c) return;
    const def = layerOf(lid.current);
    const vals = g.places.map(def.value);
    const scale = def.kind === "anomaly" ? anomalyScale(def, vals) : null;
    if (tilted()) {
      c.style.display = "none";
      try { paintGround(g, def, vals, scale); } catch { /* style not ready: the next stop repaints */ }
      painted.current = { west: g.west, north: g.north, east: g.east, south: g.south };
      finish(g, def, vals);
      return;
    }
    dropGround();
    const W = map.getContainer().clientWidth, H = map.getContainer().clientHeight;
    const x0 = -W * PAD, y0 = -H * PAD, w = W * (1 + 2 * PAD), h = H * (1 + 2 * PAD);
    const cw = Math.ceil(w / CELL), ch = Math.ceil(h / CELL);
    c.width = cw; c.height = ch;
    const ctx = c.getContext("2d")!;
    const img = ctx.createImageData(cw, ch);
    const s = st.current;
    for (let j = 0; j < ch; j++) {
      // one unproject per row and column is enough: Web Mercator keeps longitude per column and latitude per row
      const lat = map.unproject([0, y0 + (j + 0.5) * CELL]).lat;
      for (let i = 0; i < cw; i++) {
        const lon = map.unproject([x0 + (i + 0.5) * CELL, 0]).lng;
        let v = sample(g, vals, lon, lat);
        if (s.edges) { // cell edges: nearest grid value, the raw model cells
          const gx = Math.round(((lon - g.west) / (g.east - g.west)) * (g.cols - 1)), gy = Math.round(((lat - g.south) / (g.north - g.south)) * (g.rows - 1));
          v = vals[Math.max(0, Math.min(g.rows - 1, gy)) * g.cols + Math.max(0, Math.min(g.cols - 1, gx))];
        }
        const [r, gg, b, a] = rgba(def, v, scale, s);
        const k = (j * cw + i) * 4;
        img.data[k] = r; img.data[k + 1] = gg; img.data[k + 2] = b; img.data[k + 3] = a;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tl = map.unproject([x0, y0]), br = map.unproject([x0 + w, y0 + h]);
    painted.current = { west: tl.lng, north: tl.lat, east: br.lng, south: br.lat };
    finish(g, def, vals);
  };

  const finish = (g: Grid, def: ReturnType<typeof layerOf>, vals: number[]) => {
    // label the warmest and coolest points in view (anomaly layers)
    extremes.current = [];
    if (def.kind === "anomaly" || def.kind === "scale") {
      const b = map.getBounds();
      const inView = g.places.map((p, i) => ({ p, v: vals[i] })).filter(({ p, v }) => Number.isFinite(v) && b.contains([p.lon, p.lat]));
      if (inView.length > 1) {
        const hi = inView.reduce((m, x) => (x.v > m.v ? x : m)), lo = inView.reduce((m, x) => (x.v < m.v ? x : m));
        if (hi.v !== lo.v) extremes.current = [{ lon: hi.p.lon, lat: hi.p.lat, v: hi.v, hi: true }, { lon: lo.p.lon, lat: lo.p.lat, v: lo.v, hi: false }];
      }
    }
    place();
    const vb = map.getBounds();
    const inside = g.places.filter((p) => vb.contains([p.lon, p.lat]));
    cb.current({ status: "ready", at: Date.now(), extremes: extremes.current, inView: inside.length >= 2 ? inside : g.places,
      bounds: { west: vb.getWest(), south: vb.getSouth(), east: vb.getEast(), north: vb.getNorth() } });
  };

  // fetch the grid when the map stops (debounced); cancel the stale request
  useEffect(() => {
    let timer = 0;
    let ctl: AbortController | null = null;
    const load = () => {
      ctl?.abort();
      ctl = new AbortController();
      const W = map.getContainer().clientWidth, H = map.getContainer().clientHeight;
      let tl = { lng: 0, lat: 0 }, br = { lng: 0, lat: 0 };
      if (tilted()) { // the view's ground footprint (the map clips it at the horizon), 30 % wider
        const b = map.getBounds(), dx = (b.getEast() - b.getWest()) * PAD, dy = (b.getNorth() - b.getSouth()) * PAD;
        tl = { lng: b.getWest() - dx, lat: Math.min(85, b.getNorth() + dy) }; br = { lng: b.getEast() + dx, lat: Math.max(-85, b.getSouth() - dy) };
      } else { tl = map.unproject([-W * PAD, -H * PAD]); br = map.unproject([W * (1 + PAD), H * (1 + PAD)]); }
      // a fixed lattice (round degree steps): a pan asks only for the new edge, about 10 × 10 places per view
      const nice = (span: number, n: number) => { // 1, 2, 2.5, 5 × 10^k degrees
        const raw = Math.max(0.01, span / n), k = Math.pow(10, Math.floor(Math.log10(raw)));
        return ([1, 2, 2.5, 5, 10].find((m) => m * k >= raw - 1e-12) ?? 10) * k;
      };
      const n = 10, nr = Math.max(5, Math.min(10, Math.round(10 * (H / Math.max(1, W)))));
      const sx = nice(br.lng - tl.lng, n), sy = nice(Math.min(85, tl.lat) - Math.max(-85, br.lat), nr);
      const west = Math.floor(tl.lng / sx) * sx, east = Math.ceil(br.lng / sx) * sx;
      const south = Math.max(-85, Math.floor(Math.max(-85, br.lat) / sy) * sy), north = Math.min(85, Math.ceil(Math.min(85, tl.lat) / sy) * sy);
      const cols = Math.max(2, Math.round((east - west) / sx) + 1), rows = Math.max(2, Math.round((north - south) / sy) + 1);
      const pts: [number, number][] = [];
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) pts.push([west + ((east - west) * c) / (cols - 1), south + ((north - south) * r) / (rows - 1)]);
      cb.current({ status: "loading" });
      const sig = ctl.signal;
      forecast(pts, model, { pastDays: 1, days: 2, signal: sig })
        .then((places) => { if (sig.aborted) return; grid.current = { cols, rows, west, east, south, north, places }; paint(); })
        .catch((e) => {
          if (sig.aborted) return;
          if (isLimitError(e) && grid.current) { paint(); return; } // keep the last grid on the map
          cb.current({ status: "error", error: isLimitError(e) ? LIMIT : e instanceof Error ? e.message : String(e) });
        });
    };
    const onMove = () => { moving.current = true; place(); };
    const onEnd = () => { moving.current = false; place(); window.clearTimeout(timer); timer = window.setTimeout(load, 450); };
    map.on("move", onMove);
    map.on("moveend", onEnd);
    load();
    return () => { map.off("move", onMove); map.off("moveend", onEnd); window.clearTimeout(timer); ctl?.abort(); dropGround(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, model]);

  // a new layer or style repaints from the grid already loaded
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { paint(); }, [layer, style.opacity, style.strength, style.edges]);

  // wind streaks: particles advected by the grid's wind, on requestAnimationFrame; paused while the map moves or the tab is hidden
  useEffect(() => {
    if (!style.streaks) return;
    const c = wind.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    const N = 700;
    let W = 0, H = 0;
    let ps: { x: number; y: number; age: number }[] = [];
    let raf = 0, fade = 0;
    const size = () => {
      const r = map.getContainer();
      W = r.clientWidth; H = r.clientHeight; c.width = W; c.height = H;
      ps = Array.from({ length: N }, () => ({ x: Math.random() * W, y: Math.random() * H, age: Math.random() * 80 }));
    };
    size();
    const uv = (x: number, y: number) => {
      const g = grid.current;
      if (!g) return null;
      const ll = map.unproject([x, y]);
      const u = g.places.map((p) => -Math.sin((p.current.dir * Math.PI) / 180) * p.current.wind);
      const v = g.places.map((p) => Math.cos((p.current.dir * Math.PI) / 180) * p.current.wind); // screen y grows southwards
      return [sample(g, u, ll.lng, ll.lat), sample(g, v, ll.lng, ll.lat)];
    };
    // cache the field per frame batch: sample a coarse screen grid once per repaint of the layer
    let field: Float32Array | null = null, fw = 0, fh = 0;
    const STEP = 24;
    const build = () => {
      fw = Math.ceil(W / STEP) + 1; fh = Math.ceil(H / STEP) + 1;
      field = new Float32Array(fw * fh * 2);
      for (let j = 0; j < fh; j++) for (let i = 0; i < fw; i++) {
        const w = uv(i * STEP, j * STEP) ?? [0, 0];
        field[(j * fw + i) * 2] = w[0]; field[(j * fw + i) * 2 + 1] = w[1];
      }
    };
    let builtFor: Grid | null = null;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (document.hidden) return;
      if (moving.current || tilted()) { ctx.clearRect(0, 0, W, H); fade = 0; builtFor = null; return; } // streaks are drawn on the flat map only
      if (!grid.current) return;
      if (builtFor !== grid.current || !field) { build(); builtFor = grid.current; }
      fade = Math.min(1, fade + 0.03);
      ctx.globalCompositeOperation = "destination-in";
      ctx.fillStyle = "rgba(0,0,0,0.92)";
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = `rgba(255,255,255,${0.75 * fade})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (const p of ps) {
        const i = Math.max(0, Math.min(fw - 1, Math.round(p.x / STEP))), j = Math.max(0, Math.min(fh - 1, Math.round(p.y / STEP)));
        const u = field![(j * fw + i) * 2], v = field![(j * fw + i) * 2 + 1];
        const k = 0.06;
        const nx = p.x + u * k, ny = p.y + v * k;
        ctx.moveTo(p.x, p.y); ctx.lineTo(nx, ny);
        p.x = nx; p.y = ny; p.age++;
        if (p.age > 90 || nx < 0 || ny < 0 || nx > W || ny > H) { p.x = Math.random() * W; p.y = Math.random() * H; p.age = 0; }
      }
      ctx.stroke();
    };
    raf = requestAnimationFrame(tick);
    const ro = new ResizeObserver(size);
    ro.observe(map.getContainer());
    return () => { cancelAnimationFrame(raf); ro.disconnect(); ctx.clearRect(0, 0, W, H); };
  }, [map, style.streaks]);

  return (
    <>
      <canvas ref={canvas} className="wt-layer" aria-hidden data-testid="wt-layer-canvas" />
      {style.streaks && <canvas ref={wind} className="wt-wind" aria-hidden />}
      {labels.map((l, i) => <span key={i} className={`wt-extreme ${l.hi ? "is-hi" : "is-lo"}`} style={{ left: l.x, top: l.y }} dir="ltr">{l.text}</span>)}
    </>
  );
}

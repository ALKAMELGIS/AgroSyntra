/* The flowering branch, alive: each of its real flowers (cut out of the photo, see Platform/scripts/bloom-motion.py)
   grows from a bud and sways in one wind with its neighbours; then it ails — its colour drains to a dry brown, it
   wilts and its head droops, it drops a dry petal or two — and finally the flower itself lets go and falls, turning
   over and drifting, while a new bud comes on the stem. Drawn on a canvas over the branch without its flowers. Shared by the landing (Frontend/site) and the
   sign-in page (Frontend/src); no framework. Pauses when off screen or the tab is hidden; still with reduced motion. */

export type BloomUrls = { bare: string; atlas: string; meta: string };
type Flower = { x: number; y: number; r: number; c: [number, number, number]; s: [number, number, number, number]; o: [number, number] };
type Meta = { w: number; h: number; flowers: Flower[] };
/** Where the picture (meta.w × meta.h pixels) sits in a box of cw × ch CSS pixels. */
export type Fit = (cw: number, ch: number, w: number, h: number) => { k: number; ox: number; oy: number };
export const cover: Fit = (cw, ch, w, h) => { const k = Math.max(cw / w, ch / h); return { k, ox: (cw - w * k) / 2, oy: (ch - h * k) / 2 }; };
export const fullWidth: Fit = (cw, _ch, w) => ({ k: cw / w, ox: 0, oy: 0 });

type Petal = { x: number; y: number; vx: number; vy: number; vt: number; size: number; rot: number; spin: number; tumble: number; tspin: number;
  flA: number; flW: number; flP: number; age: number; life: number; c: [number, number, number] };
/** A whole wilted flower that has let go of its stem (drawn from the dried copy of the flowers' picture). */
type Fallen = { f: Flower; x: number; y: number; vx: number; vy: number; vt: number; k: number; sc: number; rot: number; spin: number;
  tumble: number; tspin: number; flA: number; flW: number; flP: number; age: number; life: number; mir: boolean };

/** The flowers' picture as it looks when they dry out: colour drained to straw and brown, a little darker. */
function driedCopy(img: HTMLImageElement): HTMLCanvasElement | null {
  try {
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext("2d"); if (!x) return null;
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height), a = d.data;
    for (let i = 0; i < a.length; i += 4) {
      if (!a[i + 3]) continue;
      const l = 0.3 * a[i] + 0.59 * a[i + 1] + 0.11 * a[i + 2];
      // keep a trace of the old hue, mostly a dry straw-to-umber ramp by brightness
      a[i] = Math.min(255, 0.12 * a[i] + 0.88 * (l * 0.58 + 40));
      a[i + 1] = Math.min(255, 0.1 * a[i + 1] + 0.9 * (l * 0.47 + 30));
      a[i + 2] = Math.min(255, 0.08 * a[i + 2] + 0.92 * (l * 0.32 + 20));
      a[i + 3] = a[i + 3] * 0.94;
    }
    x.putImageData(d, 0, 0);
    return c;
  } catch { return null; }
}

const metaCache = new Map<string, Promise<Meta>>();
const imgCache = new Map<string, Promise<HTMLImageElement>>();
const loadImg = (src: string) => {
  if (!imgCache.has(src)) imgCache.set(src, new Promise((ok, no) => { const i = new Image(); i.decoding = "async"; i.onload = () => ok(i); i.onerror = no; i.src = src; }));
  return imgCache.get(src)!;
};
const loadMeta = (src: string) => {
  if (!metaCache.has(src)) metaCache.set(src, fetch(src).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }));
  return metaCache.get(src)!;
};

// a soft repeatable random number from an integer
const hash = (n: number) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const easeOutBack = (t: number) => { const c = 1.6; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
/** One wind for the whole branch, felt later further along it (a gust travels). */
const wind = (t: number) => 0.5 * Math.sin(t * 0.27) + 0.3 * Math.sin(t * 0.71 + 1.3) + 0.2 * Math.sin(t * 1.9 + 0.4);

export type BloomOptions = {
  fit: Fit;
  /** A second canvas for the falling petals (e.g. the whole page behind the card); the flowers' canvas by default. */
  petals?: HTMLCanvasElement | null;
  /** The flowers' canvas is shown mirrored (scaleX(-1)), as on the Arabic sign-in page. */
  mirrored?: () => boolean;
  /** Called once the first frame is drawn (the plain picture underneath can be hidden then). */
  onReady?: () => void;
};

export function startBloom(canvas: HTMLCanvasElement, urls: BloomUrls, opt: BloomOptions): () => void {
  let stopped = false, raf = 0, visible = true, last = 0, ready = false, meta: Meta | null = null;
  let bare: HTMLImageElement | null = null, atlas: HTMLImageElement | null = null, dried: HTMLCanvasElement | null = null;
  const ctx = canvas.getContext("2d");
  const pcv = opt.petals ?? canvas, pctx = opt.petals ? opt.petals.getContext("2d") : ctx;
  if (!ctx || !pctx) return () => {};
  const reduced = (() => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } })();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const petals: Petal[] = [];
  const fallen: Fallen[] = [];
  const dropped = new Map<number, number>(); // flower → the last cycle in which it fell
  const shed = new Map<number, number>(); // flower → petals already shed in this cycle (cycle * 16 + count)
  const t0 = performance.now();

  const size = (c: HTMLCanvasElement) => {
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (w && h && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; }
  };

  // each flower's own rhythm: a 18–30 s life, out of step with its neighbours
  const life = (i: number) => 18 + 12 * hash(i + 1);
  const phase0 = (i: number) => hash(i + 101);

  // the life of a flower, as a fraction of its cycle
  const OPEN = 0.1, AIL = 0.6, DROP = 0.78, BUD = 0.88;
  function flowerState(i: number, f: Flower, t: number) {
    const P = life(i), u = t / P + phase0(i), cycle = Math.floor(u), p = u - cycle;
    let sc = 1, a = 1, dry = 0, droop = 0, sag = 0, on = true;
    if (p < OPEN) { const g = clamp01(p / OPEN); sc = 0.28 + 0.72 * easeOutBack(g); a = 0.85 + 0.15 * g; }   // the bud opens
    else if (p < AIL) { sc = 1 + 0.025 * Math.sin(t * 1.3 + i); }                                            // in bloom, breathing
    else if (p < DROP) {                                                                                      // ails and wilts
      const g = clamp01((p - AIL) / (DROP - AIL));
      dry = smooth(clamp01(g * 1.35));                 // colour goes first
      const w = smooth(clamp01((g - 0.2) / 0.8));      // then it goes limp
      sc = 1 - 0.14 * w; sag = 0.16 * w; droop = w * (18 + 14 * hash(i + 41)) * Math.PI / 180;
      a = 1 - 0.12 * w;
    } else if (p < BUD) { on = false; }                                                                       // fallen: a bare stem
    else { const g = clamp01((p - BUD) / (1 - BUD)); sc = 0.28 * smooth(g); a = 0.85 * g; }                 // a new bud swells
    // sway about the stem's foot, in the common wind plus its own small motion; a wilted head sways more, and hangs
    const amp = (2.2 + Math.min(3, f.r / 8)) * Math.PI / 180 * (1 + 0.8 * dry);
    const side = hash(i + 59) < 0.5 ? -1 : 1;
    const ang = amp * (0.65 * wind(t * 1 - f.x / 700) + 0.35 * Math.sin(t * (1.1 + hash(i + 7)) + i * 2.1)) + side * droop;
    return { sc, a, ang, p, cycle, dry, sag, on };
  }

  /** Where a point of the flowers' canvas is in the petals' canvas (they differ when the petals have their own). */
  function toPetals(x: number, y: number) {
    if (!opt.petals) return { x, y, mir: false };
    const a = canvas.getBoundingClientRect(), b = pcv.getBoundingClientRect();
    const mir = opt.mirrored?.() ?? false;
    return { x: (mir ? a.right - x : a.left + x) - b.left, y: a.top + y - b.top, mir };
  }

  function letGo(f: Flower, i: number, k: number, ox: number, oy: number, sc: number, ang: number) {
    const q = toPetals(ox + f.x * k, oy + f.y * k), h = (n: number) => hash(i * 7 + n);
    fallen.push({ f, x: q.x, y: q.y, vx: (h(1) - 0.5) * 10, vy: 6, vt: 34 + 22 * h(2), k, sc, rot: ang, spin: (h(3) - 0.5) * 1.6,
      tumble: 0, tspin: 1.2 + 1.6 * h(4), flA: 8 + 12 * h(5), flW: 0.9 + 0.9 * h(6), flP: h(7) * 6.28, age: 0, life: 8 + 5 * h(8), mir: q.mir });
    if (fallen.length > 24) fallen.shift();
  }

  function drawFallen(c: CanvasRenderingContext2D, o: Fallen, x: number) {
    const src = dried ?? atlas; if (!src) return;
    const fade = 1 - clamp01((o.age - (o.life - 2)) / 2);
    if (fade <= 0) return;
    const [sx, sy, sw, sh] = o.f.s, [x0, y0] = o.f.o, k = o.k;
    const turn = Math.cos(o.tumble), sxk = Math.max(0.18, Math.abs(turn));
    c.save(); c.translate(x, o.y); c.rotate(o.rot); c.scale((o.mir ? -1 : 1) * sxk * o.sc, o.sc * (0.96 + 0.04 * Math.sin(o.age * 3)));
    c.globalAlpha = fade * (turn < 0 ? 0.82 : 0.95); // its back shows darker as it turns over
    c.drawImage(src, sx, sy, sw, sh, (x0 - o.f.x) * k, (y0 - o.f.y) * k, sw * k, sh * k);
    c.restore();
  }

  function spawnPetal(f: Flower, k: number, ox: number, oy: number, i: number, n: number, c0?: [number, number, number]) {
    const q = toPetals(ox + f.x * k, oy + f.y * k), x = q.x, y = q.y;
    const s = Math.max(3.2, f.r * k * (0.55 + 0.3 * hash(i * 13 + n)));
    const c = (c0 ?? f.c).map((v, j) => Math.min(255, v + 18 + 16 * hash(i + n * 3 + j))) as [number, number, number];
    petals.push({ x: x + (hash(n + i * 7) - 0.5) * f.r * k, y: y + (hash(n * 3 + i) - 0.5) * f.r * k * 0.6, vx: (hash(n + i) - 0.5) * 14, vy: 4 + 8 * hash(i + n * 5),
      vt: 26 + 30 * hash(n * 11 + i), size: s, rot: hash(i * 3 + n) * 6.28, spin: (hash(n * 17 + i) - 0.5) * 2.4, tumble: hash(n + 5 * i) * 6.28,
      tspin: 2 + 3 * hash(n * 19 + i), flA: 10 + 16 * hash(n + 23 * i), flW: 1.1 + 1.2 * hash(n * 29 + i), flP: hash(n + i * 31) * 6.28,
      age: 0, life: 7 + 6 * hash(n * 37 + i), c });
    if (petals.length > 110) petals.shift();
  }

  function drawPetal(c: CanvasRenderingContext2D, p: Petal, x: number) {
    const fy = Math.cos(p.tumble); // the petal turns over as it falls: its width is the cosine, its back is darker
    const back = fy < 0, sy = Math.max(0.14, Math.abs(fy)), s = p.size;
    const fade = Math.min(1, p.age / 0.4) * (1 - clamp01((p.age - (p.life - 1.6)) / 1.6));
    if (fade <= 0) return;
    const [r, g, b] = p.c, d = back ? 0.72 : 1;
    c.save(); c.translate(x, p.y); c.rotate(p.rot); c.scale(1, sy); c.globalAlpha = fade * 0.95;
    c.beginPath(); c.moveTo(0, -s); c.bezierCurveTo(s * 0.95, -s * 0.55, s * 0.6, s * 0.8, 0, s); c.bezierCurveTo(-s * 0.6, s * 0.8, -s * 0.95, -s * 0.55, 0, -s);
    const gr = c.createLinearGradient(0, -s, 0, s);
    gr.addColorStop(0, `rgb(${Math.round(r * d)},${Math.round(g * d)},${Math.round(b * d)})`);
    gr.addColorStop(1, `rgb(${Math.round(r * d * 0.82)},${Math.round(g * d * 0.82)},${Math.round(b * d * 0.86)})`);
    c.fillStyle = gr; c.fill();
    c.restore();
  }

  function frame(now: number) {
    raf = 0;
    if (stopped || !meta || !bare || !atlas) return;
    if (!reduced && now - last < 30) { raf = requestAnimationFrame(frame); return; } // about 30 frames a second
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now;
    const t = (now - t0) / 1000 + 40; // start mid-life, so the branch is in flower at once
    size(canvas); if (opt.petals) size(pcv);
    const cw = canvas.width / dpr, ch = canvas.height / dpr;
    const { k, ox, oy } = opt.fit(cw, ch, meta.w, meta.h);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx!.clearRect(0, 0, cw, ch);
    ctx!.imageSmoothingQuality = "high";
    ctx!.drawImage(bare, ox, oy, meta.w * k, meta.h * k);
    meta.flowers.forEach((f, i) => {
      const st = reduced ? { sc: 1, a: 1, ang: 0, p: 0.3, cycle: 0, dry: 0, sag: 0, on: true } : flowerState(i, f, t);
      if (!reduced && st.p >= DROP && st.p < BUD && dropped.get(i) !== st.cycle) {
        dropped.set(i, st.cycle);
        if (st.p < DROP + 0.04) letGo(f, i, k, ox, oy, 0.86, st.ang); // only when seen letting go, not on a late start
      }
      if (!st.on || st.sc <= 0.01) return;
      const [sx, sy, sw, sh] = f.s, [x0, y0] = f.o;
      const px = f.x, py = f.y + f.r * 1.15; // the stem's foot, below the flower
      ctx!.save();
      ctx!.translate(ox + px * k, oy + py * k); ctx!.rotate(st.ang); ctx!.translate(-(px * k), -(py * k));
      ctx!.translate(f.x * k, (f.y + f.r * st.sag) * k); ctx!.scale(st.sc, st.sc * (1 - 0.5 * st.sag)); ctx!.translate(-f.x * k, -f.y * k);
      if (st.dry < 1) { ctx!.globalAlpha = st.a * (dried ? 1 : 1 - 0.4 * st.dry); ctx!.drawImage(atlas!, sx, sy, sw, sh, x0 * k, y0 * k, sw * k, sh * k); }
      if (dried && st.dry > 0) { ctx!.globalAlpha = st.a * st.dry; ctx!.drawImage(dried, sx, sy, sw, sh, x0 * k, y0 * k, sw * k, sh * k); }
      ctx!.restore();
      // a dry petal or two lets go before the flower does
      if (!reduced && st.p >= AIL + 0.12 && st.p < DROP) {
        const want = 1 + Math.floor(hash(i * 5 + st.cycle) * 2);
        const key = shed.get(i) ?? -1, cyc = Math.floor(key / 16), done = cyc === st.cycle ? key % 16 : 0;
        const due = Math.floor(clamp01((st.p - AIL - 0.12) / (DROP - AIL - 0.12)) * want + 0.5);
        const brown: [number, number, number] = [128, 98, 66];
        for (let n = done; n < due; n++) spawnPetal(f, k, ox, oy, i, st.cycle * 8 + n, brown);
        if (due > done) shed.set(i, st.cycle * 16 + due);
      }
    });
    // the petals: gravity to a slow terminal speed, the wind, a side-to-side flutter, turning over
    const pw = pcv.width / dpr, ph = pcv.height / dpr;
    if (opt.petals) { pctx!.setTransform(dpr, 0, 0, dpr, 0, 0); pctx!.clearRect(0, 0, pw, ph); }
    const wnd = wind(t);
    for (let j = petals.length - 1; j >= 0; j--) {
      const p = petals[j];
      p.age += dt; p.vy += (p.vt - p.vy) * Math.min(1, dt * 1.4); p.vx += ((wnd * 22) - p.vx) * Math.min(1, dt * 0.8);
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.spin * dt; p.tumble += p.tspin * dt;
      const fx = p.x + Math.sin(p.age * p.flW + p.flP) * p.flA;
      if (p.age > p.life || p.y > ph + 30) { petals.splice(j, 1); continue; }
      drawPetal(pctx!, p, fx);
    }
    // the fallen flowers: heavier than a petal, they fall a little faster, turn over slowly and sway as they go
    for (let j = fallen.length - 1; j >= 0; j--) {
      const o = fallen[j];
      o.age += dt; o.vy += (o.vt - o.vy) * Math.min(1, dt * 1.1); o.vx += ((wnd * 16) - o.vx) * Math.min(1, dt * 0.6);
      o.x += o.vx * dt; o.y += o.vy * dt; o.rot += o.spin * dt; o.tumble += o.tspin * dt;
      const fx = o.x + Math.sin(o.age * o.flW + o.flP) * o.flA;
      if (o.age > o.life || o.y > ph + 60) { fallen.splice(j, 1); continue; }
      drawFallen(pctx!, o, fx);
    }
    if (!ready) { ready = true; opt.onReady?.(); }
    if (!reduced && visible && !document.hidden) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf && !stopped && visible && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } };
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) kick(); }, { threshold: 0.01 });
  io.observe(canvas);
  const onVis = () => kick();
  document.addEventListener("visibilitychange", onVis);
  const ro = new ResizeObserver(() => { if (reduced) kick(); });
  ro.observe(canvas);

  Promise.all([loadMeta(urls.meta), loadImg(urls.bare), loadImg(urls.atlas)]).then(([m, b, a]) => {
    if (stopped) return; meta = m; bare = b; atlas = a; dried = driedCopy(a); kick();
  }).catch(() => { /* the plain picture stays */ });

  return () => { stopped = true; cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); document.removeEventListener("visibilitychange", onVis); };
}

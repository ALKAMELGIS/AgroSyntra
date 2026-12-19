/* The flowering branch, alive: each of its real flowers (cut out of the photo, see Platform/scripts/bloom-motion.py)
   grows from a bud, sways in one wind with its neighbours, then sheds its petals, which tumble down and drift, and
   grows again. Drawn on a canvas over the branch without its flowers. Shared by the landing (Frontend/site) and the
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
  let bare: HTMLImageElement | null = null, atlas: HTMLImageElement | null = null;
  const ctx = canvas.getContext("2d");
  const pcv = opt.petals ?? canvas, pctx = opt.petals ? opt.petals.getContext("2d") : ctx;
  if (!ctx || !pctx) return () => {};
  const reduced = (() => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } })();
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const petals: Petal[] = [];
  const shed = new Map<number, number>(); // flower → petals already shed in this cycle (cycle * 16 + count)
  const t0 = performance.now();

  const size = (c: HTMLCanvasElement) => {
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (w && h && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; }
  };

  // each flower's own rhythm: a 18–30 s life, out of step with its neighbours
  const life = (i: number) => 18 + 12 * hash(i + 1);
  const phase0 = (i: number) => hash(i + 101);

  function flowerState(i: number, f: Flower, t: number) {
    const P = life(i), u = t / P + phase0(i), cycle = Math.floor(u), p = u - cycle;
    let sc: number, a: number;
    if (p < 0.12) { const g = clamp01(p / 0.12); sc = 0.28 + 0.72 * easeOutBack(g); a = 0.85 + 0.15 * g; }          // the bud opens
    else if (p < 0.7) { sc = 1 + 0.025 * Math.sin(t * 1.3 + i); a = 1; }                                             // in bloom, breathing
    else if (p < 0.82) { const g = smooth(clamp01((p - 0.7) / 0.12)); sc = 1 - 0.62 * g; a = 1 - 0.3 * g; }           // sheds and closes
    else { sc = 0.28; a = 0.85; }                                                                                     // a bud again
    // sway about the stem's foot, in the common wind plus its own small motion
    const amp = (2.2 + Math.min(3, f.r / 8)) * Math.PI / 180;
    const ang = amp * (0.65 * wind(t * 1 - f.x / 700) + 0.35 * Math.sin(t * (1.1 + hash(i + 7)) + i * 2.1));
    return { sc, a, ang, p, cycle };
  }

  function spawnPetal(f: Flower, k: number, ox: number, oy: number, i: number, n: number) {
    // the flower's place in the petals' canvas (they may differ when the petals have a canvas of their own)
    let x = ox + f.x * k, y = oy + f.y * k;
    if (opt.petals) {
      const a = canvas.getBoundingClientRect(), b = pcv.getBoundingClientRect();
      const mir = opt.mirrored?.() ?? false;
      x = (mir ? a.right - x : a.left + x) - b.left; y = a.top + y - b.top;
    }
    const s = Math.max(3.2, f.r * k * (0.55 + 0.3 * hash(i * 13 + n)));
    const c = f.c.map((v, j) => Math.min(255, v + 18 + 16 * hash(i + n * 3 + j))) as [number, number, number];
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
    ctx!.drawImage(bare, ox, oy, meta.w * k, meta.h * k);
    meta.flowers.forEach((f, i) => {
      const st = reduced ? { sc: 1, a: 1, ang: 0, p: 0.4, cycle: 0 } : flowerState(i, f, t);
      const [sx, sy, sw, sh] = f.s, [x0, y0] = f.o;
      const px = f.x, py = f.y + f.r * 1.15; // the stem's foot, below the flower
      ctx!.save();
      ctx!.translate(ox + px * k, oy + py * k); ctx!.rotate(st.ang); ctx!.translate(-(px * k), -(py * k));
      ctx!.translate(f.x * k, f.y * k); ctx!.scale(st.sc, st.sc); ctx!.translate(-f.x * k, -f.y * k);
      ctx!.globalAlpha = st.a;
      ctx!.drawImage(atlas!, sx, sy, sw, sh, x0 * k, y0 * k, sw * k, sh * k);
      ctx!.restore();
      if (!reduced && st.p >= 0.7 && st.p < 0.82) {
        const want = 3 + Math.floor(hash(i * 5 + st.cycle) * 4); // 3–6 petals, let go one after another
        const key = shed.get(i) ?? -1, cyc = Math.floor(key / 16), done = cyc === st.cycle ? key % 16 : 0;
        const due = Math.floor(clamp01((st.p - 0.7) / 0.11) * want);
        for (let n = done; n < due; n++) spawnPetal(f, k, ox, oy, i, st.cycle * 8 + n);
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
    if (stopped) return; meta = m; bare = b; atlas = a; kick();
  }).catch(() => { /* the plain picture stays */ });

  return () => { stopped = true; cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); document.removeEventListener("visibilitychange", onVis); };
}

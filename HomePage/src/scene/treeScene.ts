/**
 * Generative tree: a trunk grows, splits again and again into a wide canopy that blooms into tiny leaves, holds,
 * fades and grows again as a new tree — with a quiet moon behind it and a few drifting particles.
 * Plain canvas 2D (no libraries), drawn for the white theme (ink-green wood, green leaves, pale moon) and the black
 * theme (amber wood, pale leaves, dark moon). Pauses off-screen; one still, fully grown tree for reduced motion.
 */
export type TreeOptions = { theme?: "light" | "dark"; speed?: number };

type Branch = { x0: number; y0: number; x1: number; y1: number; w: number; depth: number; start: number; dur: number; drawn: boolean };
type Leaf = { x: number; y: number; r: number; c: string; t: number; drawn: boolean };

const PALETTE = {
  light: { wood: ["#26332A", "#3E5236", "#5F7A4E"], leaves: ["#167046", "#1F8A55", "#4BA876", "#82C59D", "#B3DDC2"], moon: ["#F7F9F7", "#ECF1ED"],
    crater: "rgba(14,18,16,0.018)", ring: "rgba(22,112,70,0.08)", dust: "rgba(22,112,70,0.28)" },
  dark: { wood: ["#8A5A26", "#B07A3A", "#C9965A"], leaves: ["#E8E3C8", "#CFD8B4", "#A9BF8E", "#F3EFD9"], moon: ["#16190F", "#0F110D"],
    crater: "rgba(255,255,255,0.025)", ring: "rgba(255,255,255,0.05)", dust: "rgba(232,227,200,0.35)" },
};

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function mountTree(host: HTMLElement, opts: TreeOptions = {}): () => void {
  const pal = PALETTE[opts.theme === "dark" ? "dark" : "light"];
  const speed = opts.speed ?? 1;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
  host.appendChild(canvas);
  const ctx = canvas.getContext("2d")!;
  const layer = document.createElement("canvas"); // finished wood and leaves, drawn once
  const lctx = layer.getContext("2d")!;
  const moon = document.createElement("canvas");
  const mctx = moon.getContext("2d")!;

  let W = 0, H = 0, dpr = 1;
  let canopy = { y: 0, cx: 0 };
  let branches: Branch[] = [], leaves: Leaf[] = [];
  let growEnd = 0, phase: "grow" | "hold" | "fade" | "wait" = "grow", phaseT = 0, t = 0, seed = 7;
  const dust = Array.from({ length: 46 }, (_, i) => ({ x: (i * 0.618) % 1, y: ((i * 0.377) % 1), r: 0.6 + ((i * 7) % 5) * 0.25, v: 0.004 + ((i * 13) % 7) * 0.0012, p: i }));

  function drawMoon() {
    moon.width = W * dpr; moon.height = H * dpr;
    mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const R = Math.min(W * 0.3, H * 0.28), cx = canopy.cx || W / 2, cy = (canopy.y || H * 0.15) + R * 0.95;
    const g = mctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R);
    g.addColorStop(0, pal.moon[0]); g.addColorStop(1, pal.moon[1]);
    mctx.fillStyle = g;
    mctx.beginPath(); mctx.arc(cx, cy, R, 0, Math.PI * 2); mctx.fill();
    const r = rng(42);
    mctx.fillStyle = pal.crater;
    for (let i = 0; i < 14; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * R * 0.8, cr = R * (0.025 + r() * 0.08);
      mctx.beginPath(); mctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, cr, 0, Math.PI * 2); mctx.fill();
    }
    mctx.strokeStyle = pal.ring; mctx.lineWidth = 1;
    mctx.beginPath(); mctx.arc(cx, cy, R * 1.16, 0, Math.PI * 2); mctx.stroke();
  }

  function createTree() {
    const r = rng(seed++ * 9973);
    branches = []; leaves = [];
    lctx.setTransform(1, 0, 0, 1, 0, 0); lctx.clearRect(0, 0, layer.width, layer.height); lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const maxDepth = W < 520 ? 8 : 9;
    const trunk = H * 0.24, baseW = Math.max(2, H * 0.005);
    const grow = (x: number, y: number, ang: number, len: number, w: number, depth: number, start: number) => {
      const x1 = x + Math.cos(ang) * len, y1 = y + Math.sin(ang) * len;
      const dur = (7 + len * 0.22) / speed;
      branches.push({ x0: x, y0: y, x1, y1, w, depth, start, dur, drawn: false });
      const end = start + dur;
      growEnd = Math.max(growEnd, end);
      if (depth >= maxDepth) {
        const n = 4 + Math.floor(r() * 5);
        for (let i = 0; i < n; i++) {
          const a = r() * Math.PI * 2, d = r() * (4 + len * 0.45);
          leaves.push({ x: x1 + Math.cos(a) * d, y: y1 + Math.sin(a) * d * 0.8, r: 0.45 + r() * 0.9, c: pal.leaves[Math.floor(r() * pal.leaves.length)], t: end + r() * 24, drawn: false });
        }
        growEnd = Math.max(growEnd, end + 24);
        return;
      }
      const kids = depth < 2 ? 2 : r() < 0.18 ? 3 : 2;
      const spread = (0.30 + depth * 0.025) * (0.8 + r() * 0.4);
      for (let k = 0; k < kids; k++) {
        const side = kids === 2 ? (k === 0 ? -1 : 1) : k - 1;
        // pull every branch towards the upward-outward dome of the canopy
        let a = ang + side * spread + (r() - 0.5) * 0.16;
        const up = -Math.PI / 2;
        a = a + (up - a) * (depth < 3 ? 0.02 : 0.08);
        const l = len * (depth === 0 ? 0.6 : 0.7 + r() * 0.09);
        grow(x1, y1, a, l, w * 0.68, depth + 1, end + r() * 3);
      }
    };
    grow(W / 2, H + 2, -Math.PI / 2 + (r() - 0.5) * 0.02, trunk, baseW, 0, 0);
    branches.sort((a, b) => a.start - b.start);
    // fit the whole tree in the box (canopy never clipped), keeping the trunk on the bottom edge
    let minX = Infinity, maxX = -Infinity, minY = Infinity;
    for (const b of branches) { minX = Math.min(minX, b.x1); maxX = Math.max(maxX, b.x1); minY = Math.min(minY, b.y1); }
    for (const l of leaves) { minX = Math.min(minX, l.x); maxX = Math.max(maxX, l.x); minY = Math.min(minY, l.y); }
    const k = Math.min(1, (W * (W < 520 ? 0.92 : 0.78)) / (maxX - minX || 1), (H * 0.84) / (H + 2 - minY || 1));
    const cx0 = (minX + maxX) / 2, bx = W / 2, by = H + 2;
    const fx = (x: number) => bx + (x - cx0) * k, fy = (y: number) => by + (y - by) * k;
    for (const b of branches) { b.x0 = fx(b.x0); b.x1 = fx(b.x1); b.y0 = fy(b.y0); b.y1 = fy(b.y1); b.w = Math.max(0.35, b.w * Math.sqrt(k)); }
    for (const l of leaves) { l.x = fx(l.x); l.y = fy(l.y); }
    canopy = { y: fy(minY), cx: bx };
    drawMoon();
  }

  function woodColor(depth: number) {
    return depth < 2 ? pal.wood[0] : depth < 6 ? pal.wood[1] : pal.wood[2];
  }

  function line(c: CanvasRenderingContext2D, b: Branch, p: number) {
    c.strokeStyle = woodColor(b.depth);
    c.lineWidth = Math.max(0.35, b.w);
    c.lineCap = "round";
    c.beginPath(); c.moveTo(b.x0, b.y0); c.lineTo(b.x0 + (b.x1 - b.x0) * p, b.y0 + (b.y1 - b.y0) * p); c.stroke();
  }

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return false;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = w; H = h;
    for (const c of [canvas, layer]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    t = 0; phase = "grow"; phaseT = 0; growEnd = 0;
    createTree();
    return true;
  }

  function render() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(moon, 0, 0);
    // tree: finished parts from the layer, growing parts live
    let alpha = 1;
    if (phase === "fade") alpha = Math.max(0, 1 - phaseT / 90);
    if (phase === "wait") alpha = 0;
    for (const b of branches) {
      if (b.drawn || t < b.start) continue;
      const p = Math.min(1, (t - b.start) / b.dur);
      if (p >= 1) { line(lctx, b, 1); b.drawn = true; }
    }
    for (const l of leaves) {
      if (l.drawn || t < l.t) continue;
      lctx.fillStyle = l.c; lctx.globalAlpha = 0.78;
      lctx.beginPath(); lctx.arc(l.x, l.y, l.r, 0, Math.PI * 2); lctx.fill();
      lctx.globalAlpha = 1; l.drawn = true;
    }
    ctx.globalAlpha = alpha;
    ctx.drawImage(layer, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const b of branches) {
      if (b.drawn || t < b.start) continue;
      line(ctx, b, Math.min(1, (t - b.start) / b.dur));
    }
    ctx.globalAlpha = 1;
    // drifting dust
    ctx.fillStyle = pal.dust;
    for (const d of dust) {
      const y = ((d.y - (t * d.v) / 60) % 1 + 1) % 1, x = d.x + Math.sin((t / 240) + d.p) * 0.01;
      ctx.globalAlpha = 0.25 + 0.5 * Math.abs(Math.sin(d.p + t / 300));
      ctx.beginPath(); ctx.arc(x * W, y * H, d.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function step(dt: number) {
    t += dt;
    phaseT += dt;
    if (phase === "grow" && t > growEnd + 10) { phase = "hold"; phaseT = 0; }
    else if (phase === "hold" && phaseT > 420 / speed) { phase = "fade"; phaseT = 0; }
    else if (phase === "fade" && phaseT > 90) { phase = "wait"; phaseT = 0; }
    else if (phase === "wait" && phaseT > 30) { phase = "grow"; phaseT = 0; t = 0; growEnd = 0; createTree(); }
  }

  let raf = 0, last = 0, visible = true, ready = false;
  const loop = (now: number) => {
    raf = 0;
    if (!visible || document.hidden) return;
    const dt = last ? Math.min(3, ((now - last) / 1000) * 60) : 1; // in 60-fps frames
    last = now;
    if (!ready) ready = resize();
    if (ready) { step(dt); render(); }
    raf = requestAnimationFrame(loop);
  };
  const start = () => { if (!raf && !reduced) { last = 0; raf = requestAnimationFrame(loop); } };
  const ro = new ResizeObserver(() => { ready = resize(); if (reduced && ready) still(); });
  ro.observe(host);
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); });
  io.observe(host);
  const onVis = () => { if (!document.hidden) start(); };
  document.addEventListener("visibilitychange", onVis);
  function still() { t = growEnd + 50; render(); }
  if (reduced) { ready = resize(); if (ready) still(); } else start();

  return () => {
    cancelAnimationFrame(raf);
    ro.disconnect(); io.disconnect();
    document.removeEventListener("visibilitychange", onVis);
    canvas.remove();
  };
}

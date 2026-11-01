/**
 * Generative tree, semi-realistic: a tapered, curving trunk grows and splits into a full canopy of small leaves,
 * holds while it sways in a light breeze and drops a few leaves, then fades and grows again as a new tree — with
 * a quiet moon behind it. Plain canvas 2D (no libraries), for the white theme and the black theme. Finished wood
 * and leaves are cached on two layers so the breeze costs two image draws a frame. Pauses off-screen; one still,
 * fully grown tree for reduced motion.
 */
export type TreeOptions = { theme?: "light" | "dark"; speed?: number };

type Branch = {
  x0: number; y0: number; cx: number; cy: number; x1: number; y1: number;
  w0: number; w1: number; depth: number; start: number; dur: number; drawn: boolean;
};
type Leaf = { x: number; y: number; r: number; rot: number; tone: number; t: number; drawn: boolean };
type Falling = { x: number; y: number; vx: number; vy: number; rot: number; vr: number; r: number; c: string; life: number };

const PALETTE = {
  light: {
    bark: ["#7C6652", "#4D3D2F", "#2C231B"], // highlight, base, shadow
    leaves: ["#B5D195", "#8FBA72", "#67A055", "#468543", "#2F6B36", "#21522B"],
    moon: ["#F8F8F5", "#ECEDE8"], crater: "rgba(20,24,18,0.022)", ring: "rgba(22,112,70,0.07)",
    ground: "rgba(30,40,28,0.13)", dust: "rgba(70,110,60,0.30)",
  },
  dark: {
    bark: ["#A88B6C", "#5E4A38", "#2A2119"],
    leaves: ["#D3E0B2", "#AFC68D", "#88A86C", "#668B55", "#4A6D42", "#334F31"],
    moon: ["#1A1C17", "#10120F"], crater: "rgba(255,255,255,0.03)", ring: "rgba(255,255,255,0.05)",
    ground: "rgba(0,0,0,0.45)", dust: "rgba(220,226,190,0.30)",
  },
};

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const qx = (b: Branch, p: number) => (1 - p) * (1 - p) * b.x0 + 2 * (1 - p) * p * b.cx + p * p * b.x1;
const qy = (b: Branch, p: number) => (1 - p) * (1 - p) * b.y0 + 2 * (1 - p) * p * b.cy + p * p * b.y1;

export function mountTree(host: HTMLElement, opts: TreeOptions = {}): () => void {
  const pal = PALETTE[opts.theme === "dark" ? "dark" : "light"];
  const speed = opts.speed ?? 1;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
  host.appendChild(canvas);
  const ctx = canvas.getContext("2d")!;
  const wood = document.createElement("canvas"); // finished branches
  const wctx = wood.getContext("2d")!;
  const foliage = document.createElement("canvas"); // finished leaves
  const fctx = foliage.getContext("2d")!;
  const back = document.createElement("canvas"); // moon and ground shadow
  const bctx = back.getContext("2d")!;

  let W = 0, H = 0, dpr = 1, baseY = 0;
  let canopy = { top: 0, bottom: 0, left: 0, right: 0, cx: 0 };
  let branches: Branch[] = [], leaves: Leaf[] = [];
  let falling: Falling[] = [];
  let growEnd = 0, phase: "grow" | "hold" | "fade" | "wait" = "grow", phaseT = 0, t = 0, clock = 0, seed = 7;
  const dust = Array.from({ length: 22 }, (_, i) => ({ x: (i * 0.618) % 1, y: (i * 0.377) % 1, r: 0.6 + ((i * 7) % 5) * 0.22, v: 0.004 + ((i * 13) % 7) * 0.0012, p: i }));

  function drawBack() {
    back.width = Math.round(W * dpr); back.height = Math.round(H * dpr);
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const R = Math.min(W * 0.3, H * 0.28), cx = canopy.cx || W / 2;
    const cy = canopy.top + (canopy.bottom - canopy.top) * 0.42 + R * 0.12;
    const g = bctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R);
    g.addColorStop(0, pal.moon[0]); g.addColorStop(1, pal.moon[1]);
    bctx.fillStyle = g;
    bctx.beginPath(); bctx.arc(cx, cy, R, 0, Math.PI * 2); bctx.fill();
    const r = rng(42);
    bctx.fillStyle = pal.crater;
    for (let i = 0; i < 14; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * R * 0.8, cr = R * (0.025 + r() * 0.08);
      bctx.beginPath(); bctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, cr, 0, Math.PI * 2); bctx.fill();
    }
    bctx.strokeStyle = pal.ring; bctx.lineWidth = 1;
    bctx.beginPath(); bctx.arc(cx, cy, R * 1.16, 0, Math.PI * 2); bctx.stroke();
    // soft contact shadow where the trunk meets the ground
    const sw = Math.max(60, (canopy.right - canopy.left) * 0.42);
    const sg = bctx.createRadialGradient(cx, baseY, 0, cx, baseY, sw);
    sg.addColorStop(0, pal.ground); sg.addColorStop(1, "rgba(0,0,0,0)");
    bctx.save(); bctx.translate(cx, baseY); bctx.scale(1, 0.12); bctx.translate(-cx, -baseY);
    bctx.fillStyle = sg; bctx.beginPath(); bctx.arc(cx, baseY, sw, 0, Math.PI * 2); bctx.fill();
    bctx.restore();
  }

  function createTree() {
    const r = rng(seed++ * 9973);
    branches = []; leaves = []; falling = [];
    for (const c of [wctx, fctx]) { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, wood.width, wood.height); c.setTransform(dpr, 0, 0, dpr, 0, 0); }
    const maxDepth = W < 520 ? 8 : 9;
    const trunk = H * 0.27;
    const grow = (x: number, y: number, ang: number, len: number, w: number, depth: number, start: number) => {
      const x1 = x + Math.cos(ang) * len, y1 = y + Math.sin(ang) * len;
      const bend = (r() - 0.5) * len * (depth === 0 ? 0.12 : 0.28);
      const mx = (x + x1) / 2 - Math.sin(ang) * bend, my = (y + y1) / 2 + Math.cos(ang) * bend;
      const w1 = w * (depth === 0 ? 0.62 : 0.7);
      const dur = (8 + len * 0.22) / speed;
      branches.push({ x0: x, y0: y, cx: mx, cy: my, x1, y1, w0: w, w1, depth, start, dur, drawn: false });
      const end = start + dur;
      growEnd = Math.max(growEnd, end);
      if (depth >= maxDepth - 2) {
        const n = depth >= maxDepth ? 6 + Math.floor(r() * 6) : depth === maxDepth - 1 ? 3 + Math.floor(r() * 3) : 2 + Math.floor(r() * 2);
        for (let i = 0; i < n; i++) {
          const a = r() * Math.PI * 2, d = r() * (5 + len * 0.6);
          leaves.push({ x: x1 + Math.cos(a) * d, y: y1 + Math.sin(a) * d * 0.75, r: 1 + r() * 1.3, rot: r() * Math.PI, tone: r(), t: end + r() * 30, drawn: false });
        }
        growEnd = Math.max(growEnd, end + 30);
        if (depth >= maxDepth) return;
      }
      const kids = depth < 1 ? 2 : r() < 0.22 ? 3 : 2;
      const spread = (0.34 + depth * 0.03) * (0.75 + r() * 0.5);
      for (let k = 0; k < kids; k++) {
        const side = kids === 2 ? (k === 0 ? -1 : 1) : k - 1;
        let a = ang + side * spread * (0.8 + r() * 0.4) + (r() - 0.5) * 0.22;
        const up = -Math.PI / 2;
        a = a + (up - a) * (depth < 3 ? 0.04 : 0.1); // light-seeking: branches bend toward the sky
        const l = len * (depth === 0 ? 0.55 + r() * 0.08 : 0.68 + r() * 0.13);
        grow(x1, y1, a, l, w1 * (kids === 3 ? 0.9 : 1), depth + 1, end + r() * 4);
      }
    };
    grow(W / 2, H + 2, -Math.PI / 2 + (r() - 0.5) * 0.05, trunk, H * 0.042, 0, 0);
    branches.sort((a, b) => a.start - b.start);
    // fit the whole tree in the box (canopy never clipped), keeping the trunk on the bottom edge
    let minX = Infinity, maxX = -Infinity, minY = Infinity;
    for (const b of branches) { minX = Math.min(minX, b.x1); maxX = Math.max(maxX, b.x1); minY = Math.min(minY, b.y1); }
    for (const l of leaves) { minX = Math.min(minX, l.x); maxX = Math.max(maxX, l.x); minY = Math.min(minY, l.y); }
    const k = Math.min(1, (W * (W < 520 ? 0.92 : 0.8)) / (maxX - minX || 1), (H * 0.86) / (H + 2 - minY || 1));
    const cx0 = (minX + maxX) / 2, bx = W / 2, by = H + 2;
    const fx = (x: number) => bx + (x - cx0) * k, fy = (y: number) => by + (y - by) * k;
    let lo = -Infinity;
    for (const b of branches) {
      b.x0 = fx(b.x0); b.x1 = fx(b.x1); b.cx = fx(b.cx); b.y0 = fy(b.y0); b.y1 = fy(b.y1); b.cy = fy(b.cy);
      b.w0 = Math.max(0.4, b.w0 * k); b.w1 = Math.max(0.35, b.w1 * k);
    }
    const ks = Math.max(0.6, Math.sqrt(k));
    for (const l of leaves) { l.x = fx(l.x); l.y = fy(l.y); l.r *= ks; lo = Math.max(lo, l.y); }
    baseY = by - 2;
    canopy = { top: fy(minY), bottom: Math.min(lo, by), left: fx(minX), right: fx(maxX), cx: bx };
    drawBack();
  }

  function shadeLeaf(l: Leaf) {
    const h = canopy.bottom - canopy.top || 1, w = canopy.right - canopy.left || 1;
    const ny = (l.y - canopy.top) / h, nx = (l.x - canopy.left) / w; // light comes from the upper left
    const s = Math.min(0.999, Math.max(0, 0.55 * ny + 0.3 * nx + (l.tone - 0.5) * 0.55));
    return pal.leaves[Math.floor(s * pal.leaves.length)];
  }

  function drawBranch(c: CanvasRenderingContext2D, b: Branch, p: number) {
    const n = b.depth < 3 ? 10 : b.depth < 6 ? 4 : 0;
    if (n === 0) { // twigs: a simple curved stroke
      c.strokeStyle = pal.bark[1]; c.lineWidth = Math.max(0.35, b.w0); c.lineCap = "round";
      c.beginPath(); c.moveTo(b.x0, b.y0);
      if (p >= 1) c.quadraticCurveTo(b.cx, b.cy, b.x1, b.y1);
      else c.lineTo(qx(b, p), qy(b, p));
      c.stroke();
      return;
    }
    // tapered limb: sample the curve and offset both edges by the local half-width
    const L: [number, number][] = [], R: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const s0 = b.depth > 0 ? -0.04 : 0, s = s0 + (i / n) * (p - s0); // overlap the parent a little: no seam at joints
      const x = qx(b, s), y = qy(b, s);
      const s2 = s + 0.01, s1 = s - 0.01;
      let dx = qx(b, s2) - qx(b, s1), dy = qy(b, s2) - qy(b, s1);
      const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
      let hw = (b.w0 + (b.w1 - b.w0) * Math.max(0, s)) / 2;
      if (b.depth === 0) hw *= 1 + 0.9 * Math.pow(Math.max(0, 1 - s * 7), 2); // root flare
      L.push([x - dy * hw, y + dx * hw]); R.push([x + dy * hw, y - dx * hw]);
    }
    const mid = Math.floor(n / 2);
    const g = c.createLinearGradient(L[mid][0], L[mid][1], R[mid][0], R[mid][1]);
    g.addColorStop(0, pal.bark[0]); g.addColorStop(0.42, pal.bark[1]); g.addColorStop(1, pal.bark[2]);
    c.fillStyle = b.depth < 5 ? g : pal.bark[1];
    c.beginPath(); c.moveTo(L[0][0], L[0][1]);
    for (const [x, y] of L) c.lineTo(x, y);
    for (let i = R.length - 1; i >= 0; i--) c.lineTo(R[i][0], R[i][1]);
    c.closePath(); c.fill();
    // round the joint so children grow out of a smooth knot
    const end = L.length - 1, ex = (L[end][0] + R[end][0]) / 2, ey = (L[end][1] + R[end][1]) / 2;
    c.beginPath(); c.arc(ex, ey, Math.hypot(L[end][0] - R[end][0], L[end][1] - R[end][1]) / 2, 0, Math.PI * 2); c.fill();
  }

  function drawLeaf(c: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number, col: string, a: number) {
    c.globalAlpha = a; c.fillStyle = col;
    c.beginPath(); c.ellipse(x, y, r * 1.9, r * 0.85, rot, 0, Math.PI * 2); c.fill();
  }

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return false;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = w; H = h;
    for (const c of [canvas, wood, foliage]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    t = 0; phase = "grow"; phaseT = 0; growEnd = 0;
    createTree();
    return true;
  }

  function render() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(back, 0, 0);
    // bake finished parts into the layers
    for (const b of branches) {
      if (b.drawn || t < b.start || t < b.start + b.dur) continue;
      drawBranch(wctx, b, 1); b.drawn = true;
    }
    for (const l of leaves) {
      if (l.drawn || t < l.t) continue;
      drawLeaf(fctx, l.x, l.y, l.r, l.rot, shadeLeaf(l), 0.9); fctx.globalAlpha = 1; l.drawn = true;
    }
    let alpha = 1;
    if (phase === "fade") alpha = Math.max(0, 1 - phaseT / 90);
    if (phase === "wait") alpha = 0;
    // breeze: a gentle skew anchored at the ground; the canopy moves a touch more than the wood
    const sec = clock / 60;
    const sway = reduced ? 0 : Math.sin(sec * 0.55) * 0.006 + Math.sin(sec * 1.6 + 1) * 0.0018;
    const swayL = reduced ? 0 : sway * 1.25 + Math.sin(sec * 2.3) * 0.0012;
    const by = baseY * dpr;
    ctx.globalAlpha = alpha;
    ctx.setTransform(1, 0, sway, 1, -sway * by, 0);
    ctx.drawImage(wood, 0, 0);
    ctx.setTransform(dpr, 0, sway * dpr, dpr, -sway * by, 0);
    for (const b of branches) {
      if (b.drawn || t < b.start) continue;
      drawBranch(ctx, b, Math.min(1, (t - b.start) / b.dur));
    }
    ctx.setTransform(1, 0, swayL, 1, -swayL * by, 0);
    ctx.drawImage(foliage, 0, 0);
    // falling leaves
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const f of falling) drawLeaf(ctx, f.x, f.y, f.r, f.rot, f.c, alpha * Math.min(1, f.life / 60) * 0.9);
    // drifting dust
    ctx.fillStyle = pal.dust;
    for (const d of dust) {
      const y = ((d.y - (t * d.v) / 60) % 1 + 1) % 1, x = d.x + Math.sin(sec / 4 + d.p) * 0.01;
      ctx.globalAlpha = 0.2 + 0.4 * Math.abs(Math.sin(d.p + sec / 5));
      ctx.beginPath(); ctx.arc(x * W, y * H, d.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function step(dt: number) {
    t += dt; clock += dt; phaseT += dt;
    if (phase === "hold" && falling.length < 5 && leaves.length && Math.random() < 0.012 * dt) {
      const l = leaves[Math.floor(Math.random() * leaves.length)];
      falling.push({ x: l.x, y: l.y, vx: 0.15 + Math.random() * 0.25, vy: 0.35 + Math.random() * 0.25, rot: l.rot, vr: (Math.random() - 0.5) * 0.06, r: l.r * 1.1, c: shadeLeaf(l), life: 360 });
    }
    for (const f of falling) {
      f.x += (f.vx + Math.sin((clock + f.r * 50) / 30) * 0.35) * dt; f.y += f.vy * dt; f.rot += f.vr * dt; f.life -= dt;
    }
    falling = falling.filter((f) => f.life > 0 && f.y < baseY);
    if (phase === "grow" && t > growEnd + 10) { phase = "hold"; phaseT = 0; }
    else if (phase === "hold" && phaseT > 600 / speed) { phase = "fade"; phaseT = 0; }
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
  function still() { t = growEnd + 50; phase = "hold"; render(); }
  if (reduced) { ready = resize(); if (ready) still(); } else start();

  return () => {
    cancelAnimationFrame(raf);
    ro.disconnect(); io.disconnect();
    document.removeEventListener("visibilitychange", onVis);
    canvas.remove();
  };
}

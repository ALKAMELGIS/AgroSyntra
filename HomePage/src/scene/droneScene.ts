/**
 * Top-down aerial survey: a drone flies a lawn-mower pattern over a field and the crop-health map appears in its
 * wake, cell by cell. When the field is covered the map holds, fades and the flight starts again. Canvas 2D,
 * paused off-screen; a finished map for reduced motion.
 */
const RAMP = ["#B3261E", "#E0663A", "#F2B648", "#E9E27A", "#A9D46F", "#5BB159", "#1F8A4C", "#126B3A"];

function noise(x: number, y: number) {
  return 0.5 + 0.22 * Math.sin(x * 2.1 + 1.3) * Math.cos(y * 1.7) + 0.16 * Math.sin((x + y) * 3.3 + 0.7) + 0.12 * Math.cos(x * 5.1 - y * 4.2);
}

export function mountDrone(host: HTMLElement, theme: "light" | "dark" = "light"): () => void {
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const dark = theme === "dark";
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
  host.appendChild(canvas);
  const ctx = canvas.getContext("2d")!;
  let W = 0, H = 0, dpr = 1, t = 0, fade = 0, hold = 0;
  const COLS = 26, ROWS = 16;
  let shown: number[] = [];
  let path: [number, number][] = [];
  let pos = 0;

  function resize() {
    W = host.clientWidth; H = host.clientHeight;
    if (!W || !H) return false;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    reset();
    return true;
  }
  function field() {
    const m = Math.min(W, H) * 0.1;
    return { x: m, y: m, w: W - m * 2, h: H - m * 2 };
  }
  function reset() {
    shown = new Array(COLS * ROWS).fill(-1);
    path = [];
    for (let r = 0; r < ROWS; r += 2) { // two rows per pass, alternating direction
      const y = r + 1;
      if ((r / 2) % 2 === 0) path.push([-1, y], [COLS + 1, y]); else path.push([COLS + 1, y], [-1, y]);
    }
    pos = 0; fade = 0; hold = 0;
  }
  function dronePos(): [number, number, number] {
    const seg = Math.floor(pos), f = pos - seg;
    const a = path[Math.min(seg, path.length - 1)], b = path[Math.min(seg + 1, path.length - 1)];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, Math.atan2(b[1] - a[1], b[0] - a[0])];
  }
  function segLen(i: number) { const a = path[i], b = path[i + 1]; return b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 1; }

  function render() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const F = field(), cw = F.w / COLS, ch = F.h / ROWS;
    // bare field with crop rows
    ctx.fillStyle = dark ? "#1A1C17" : "#E4E1D6";
    roundRect(F.x, F.y, F.w, F.h, 14); ctx.fill();
    ctx.save(); roundRect(F.x, F.y, F.w, F.h, 14); ctx.clip();
    ctx.strokeStyle = dark ? "rgba(255,255,255,0.04)" : "rgba(60,50,30,0.07)"; ctx.lineWidth = 1;
    for (let i = 0; i < 60; i++) { const y = F.y + (i / 60) * F.h; ctx.beginPath(); ctx.moveTo(F.x, y); ctx.lineTo(F.x + F.w, y); ctx.stroke(); }
    // the survey map, revealed in the drone's wake
    const alpha = 1 - fade;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const s = shown[r * COLS + c];
      if (s < 0) continue;
      const v = Math.min(0.999, Math.max(0, noise(c / COLS * 3, r / ROWS * 3)));
      ctx.globalAlpha = Math.min(1, (t - s) / 30) * 0.88 * alpha;
      ctx.fillStyle = RAMP[Math.floor(v * RAMP.length)];
      ctx.fillRect(F.x + c * cw, F.y + r * ch, cw + 0.6, ch + 0.6);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
    ctx.strokeStyle = dark ? "rgba(255,255,255,0.18)" : "rgba(18,20,18,0.18)";
    roundRect(F.x, F.y, F.w, F.h, 14); ctx.stroke();

    if (fade > 0 || pos >= path.length - 1) return;
    const [gx, gy, ang] = dronePos();
    const x = F.x + gx * cw, y = F.y + gy * ch;
    // camera footprint
    ctx.strokeStyle = dark ? "rgba(255,255,255,0.55)" : "rgba(18,20,18,0.45)";
    ctx.setLineDash([3, 3]); ctx.strokeRect(x - cw * 1.2, y - ch * 1.05, cw * 2.4, ch * 2.1); ctx.setLineDash([]);
    // shadow, then the drone
    const sz = Math.max(14, Math.min(W, H) * 0.045);
    ctx.save(); ctx.translate(x + sz * 0.9, y + sz * 1.1); ctx.rotate(ang); ctx.globalAlpha = 0.18; drawDrone(sz, "#000", true); ctx.restore();
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang); drawDrone(sz, dark ? "#F1F1EC" : "#151715", false); ctx.restore();
  }
  function drawDrone(s: number, col: string, shadow: boolean) {
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = s * 0.12; ctx.lineCap = "round";
    const a = s * 0.62;
    ctx.beginPath(); ctx.moveTo(-a, -a); ctx.lineTo(a, a); ctx.moveTo(a, -a); ctx.lineTo(-a, a); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 0, s * 0.3, s * 0.22, 0, 0, Math.PI * 2); ctx.fill();
    for (const [px, py] of [[-a, -a], [a, -a], [a, a], [-a, a]]) {
      ctx.globalAlpha = shadow ? 0.18 : 0.22;
      ctx.beginPath(); ctx.arc(px, py, s * 0.42, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = shadow ? 0.18 : 1;
      const r = t * 0.9 + px;
      ctx.lineWidth = s * 0.06;
      ctx.beginPath(); ctx.moveTo(px - Math.cos(r) * s * 0.4, py - Math.sin(r) * s * 0.4); ctx.lineTo(px + Math.cos(r) * s * 0.4, py + Math.sin(r) * s * 0.4); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (!shadow) { ctx.fillStyle = "#4FBF85"; ctx.beginPath(); ctx.arc(s * 0.2, 0, s * 0.06, 0, Math.PI * 2); ctx.fill(); }
  }
  function roundRect(x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function step(dt: number) {
    t += dt;
    if (pos < path.length - 1) {
      pos += (0.24 * dt) / segLen(Math.floor(pos));
      const [gx, gy] = dronePos();
      const c = Math.floor(gx), r0 = Math.floor(gy) - 1;
      for (const r of [r0, r0 + 1]) if (c >= 0 && c < COLS && r >= 0 && r < ROWS && shown[r * COLS + c] < 0) shown[r * COLS + c] = t;
    } else {
      hold += dt; // hold the finished map, then fade and fly again
      if (hold > 240) fade = Math.min(1, (hold - 240) / 90);
      if (hold > 350) reset();
    }
  }
  function finished() { reset(); t = 100; shown = shown.map(() => 0); pos = path.length - 1; hold = 0; fade = 0; render(); }

  let raf = 0, last = 0, visible = true, ready = false;
  const loop = (now: number) => {
    raf = 0;
    if (!visible || document.hidden) return;
    const dt = last ? Math.min(3, ((now - last) / 1000) * 60) : 1;
    last = now;
    if (!ready) ready = resize();
    if (ready) { step(dt); render(); }
    raf = requestAnimationFrame(loop);
  };
  const start = () => { if (!raf && !reduced) { last = 0; raf = requestAnimationFrame(loop); } };
  const ro = new ResizeObserver(() => { ready = resize(); if (reduced && ready) finished(); });
  ro.observe(host);
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); });
  io.observe(host);
  const onVis = () => { if (!document.hidden) start(); };
  document.addEventListener("visibilitychange", onVis);
  start();
  return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener("visibilitychange", onVis); canvas.remove(); };
}

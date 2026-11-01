/**
 * A quiet dotted Earth turning under three satellites. Each satellite runs its own orbit and, while it faces us,
 * drops a scan beam onto the surface. A cluster of green dots marks the farms (UAE). Canvas 2D, ~1.5k points,
 * paused off-screen; a still frame for reduced motion.
 */
type V = [number, number, number];

const rotY = ([x, y, z]: V, a: number): V => [x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a)];
const rotX = ([x, y, z]: V, a: number): V => [x, y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];

export function mountOrbit(host: HTMLElement, opts: { bare?: boolean; ratio?: number } = {}): () => void {
  const bare = opts.bare ?? false; // bare: orbits, satellites and beams only, around a globe drawn by someone else
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none";
  host.appendChild(canvas);
  const ctx = canvas.getContext("2d")!;

  // fibonacci sphere; dots near the farm region are tinted green
  const N = 1500, pts: { p: V; farm: boolean }[] = [];
  const farm = latLon(24.2, 54.6);
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2, r = Math.sqrt(1 - y * y), th = i * 2.399963;
    const p: V = [Math.cos(th) * r, y, Math.sin(th) * r];
    const d = Math.hypot(p[0] - farm[0], p[1] - farm[1], p[2] - farm[2]);
    pts.push({ p, farm: d < 0.2 });
  }
  const orbits = [
    { inc: 1.32, raan: 0.4, k: 1.32, v: 0.0042, u: 0.3 },
    { inc: 0.92, raan: 2.3, k: 1.46, v: 0.0031, u: 2.2 },
    { inc: 1.7, raan: 4.1, k: 1.24, v: 0.0052, u: 4.6 },
  ];
  const tilt = 0.38;
  let W = 0, H = 0, dpr = 1, t = 0;

  function latLon(lat: number, lon: number): V {
    const a = (lat * Math.PI) / 180, b = (lon * Math.PI) / 180;
    return [Math.cos(a) * Math.sin(b), Math.sin(a), Math.cos(a) * Math.cos(b)];
  }
  function resize() {
    W = host.clientWidth; H = host.clientHeight;
    if (!W || !H) return false;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    return true;
  }
  const orbitPoint = (o: (typeof orbits)[number], u: number): V => {
    let p: V = [Math.cos(u) * o.k, 0, Math.sin(u) * o.k];
    p = rotX(p, o.inc); p = rotY(p, o.raan);
    return rotX(p, tilt);
  };

  function render() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const R = Math.min(W, H) * (opts.ratio ?? 0.34), cx = W / 2, cy = H / 2;
    const spin = -0.9 + t * 0.0009;
    const S = (p: V) => [cx + p[0] * R, cy - p[1] * R] as const;
    if (!bare) {
    // atmosphere
    const g = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, R * 1.5);
    g.addColorStop(0, "rgba(79,191,133,0.10)"); g.addColorStop(1, "rgba(79,191,133,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 1.5, 0, Math.PI * 2); ctx.fill();
    const body = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
    body.addColorStop(0, "rgba(255,255,255,0.07)"); body.addColorStop(1, "rgba(255,255,255,0.015)");
    ctx.fillStyle = body; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.10)"; ctx.lineWidth = 1; ctx.stroke();
    }

    // orbits behind the globe first
    const drawOrbits = (front: boolean) => {
      for (const o of orbits) {
        ctx.beginPath();
        let open = false;
        for (let i = 0; i <= 160; i++) {
          const p = orbitPoint(o, (i / 160) * Math.PI * 2);
          const hidden = p[2] < 0 && Math.hypot(p[0], p[1]) < 1;
          const want = front ? p[2] >= 0 : p[2] < 0 && !hidden;
          const [x, y] = S(p);
          if (want) { if (!open) { ctx.moveTo(x, y); open = true; } else ctx.lineTo(x, y); } else open = false;
        }
        ctx.strokeStyle = front ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.06)";
        ctx.setLineDash(front ? [] : [2, 5]);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    };
    drawOrbits(false);

    // the surface dots
    if (!bare) for (const d of pts) {
      let p = rotY(d.p, spin); p = rotX(p, tilt);
      if (p[2] <= 0) continue;
      const [x, y] = S(p);
      const a = 0.14 + p[2] * 0.72;
      if (d.farm) {
        const pulse = 0.65 + 0.35 * Math.sin(t / 22 + d.p[0] * 30);
        ctx.fillStyle = `rgba(79,191,133,${(a + 0.25) * pulse})`;
        ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.fillStyle = `rgba(236,240,234,${a * 0.8})`;
        ctx.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
      }
    }
    drawOrbits(true);

    // satellites and their scan beams
    for (const o of orbits) {
      const u = o.u + t * o.v;
      const p = orbitPoint(o, u);
      const hidden = p[2] < 0 && Math.hypot(p[0], p[1]) < 1;
      if (hidden) continue;
      const [x, y] = S(p);
      if (p[2] > 0.15) {
        const n = Math.hypot(p[0], p[1], p[2]);
        const sp: V = [p[0] / n, p[1] / n, p[2] / n];
        const [gx, gy] = S(sp);
        const dx = gx - x, dy = gy - y, L = Math.hypot(dx, dy) || 1, px = -dy / L, py = dx / L, w = R * 0.09;
        const bg = ctx.createLinearGradient(x, y, gx, gy);
        bg.addColorStop(0, "rgba(235,238,240,0.0)"); bg.addColorStop(1, "rgba(235,238,240,0.2)");
        ctx.fillStyle = bg;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(gx + px * w, gy + py * w); ctx.lineTo(gx - px * w, gy - py * w); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = "rgba(235,238,240,0.45)";
        ctx.beginPath(); ctx.ellipse(gx, gy, w, w * 0.45 * sp[2] + 1, Math.atan2(py, px), 0, Math.PI * 2); ctx.stroke();
      }
      const ang = Math.atan2(p[1], p[0]);
      ctx.save(); ctx.translate(x, y); ctx.rotate(-ang);
      ctx.fillStyle = "rgba(160,190,230,0.85)"; ctx.fillRect(-11, -2.2, 7, 4.4); ctx.fillRect(4, -2.2, 7, 4.4); // panels
      ctx.fillStyle = "#F4F4EF"; ctx.fillRect(-3, -3, 6, 6);
      ctx.restore();
    }
  }

  let raf = 0, last = 0, visible = true, ready = false;
  const loop = (now: number) => {
    raf = 0;
    if (!visible || document.hidden) return;
    const dt = last ? Math.min(3, ((now - last) / 1000) * 60) : 1;
    last = now; t += dt;
    if (!ready) ready = resize();
    if (ready) render();
    raf = requestAnimationFrame(loop);
  };
  const start = () => { if (!raf && !reduced) { last = 0; raf = requestAnimationFrame(loop); } };
  const ro = new ResizeObserver(() => { ready = resize(); if (ready) render(); });
  ro.observe(host);
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); });
  io.observe(host);
  const onVis = () => { if (!document.hidden) start(); };
  document.addEventListener("visibilitychange", onVis);
  start();
  return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener("visibilitychange", onVis); canvas.remove(); };
}

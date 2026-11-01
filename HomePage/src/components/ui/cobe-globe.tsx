import createGlobe from "cobe";
import { useCallback, useEffect, useRef } from "react";

/**
 * Interactive WebGL Earth (cobe): auto-rotates, drag to turn. Markers carry a small spinning pyramid and a label
 * that follow the globe through CSS anchor positioning (browsers without it simply hide the labels). Adapted from
 * the "cobe-globe-cdn" component for AgroSyntra: dark night palette, farm regions instead of CDN regions.
 */
export type GlobeMarker = { id: string; location: [number, number]; label: string };
export type GlobeArc = { id: string; from: [number, number]; to: [number, number] };

export function CobeGlobe({ markers, arcs, className = "", speed = 0.0025, dark = true }: {
  markers: GlobeMarker[]; arcs: GlobeArc[]; className?: string; speed?: number; dark?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const drag = useRef({ phi: 0, theta: 0 });
  const offset = useRef({ phi: 0, theta: 0 });
  const paused = useRef(false);

  const onDown = useCallback((e: React.PointerEvent) => {
    pointer.current = { x: e.clientX, y: e.clientY };
    if (canvasRef.current) canvasRef.current.style.cursor = "grabbing";
    paused.current = true;
  }, []);
  const onUp = useCallback(() => {
    if (pointer.current) {
      offset.current.phi += drag.current.phi;
      offset.current.theta += drag.current.theta;
      drag.current = { phi: 0, theta: 0 };
    }
    pointer.current = null;
    if (canvasRef.current) canvasRef.current.style.cursor = "grab";
    paused.current = false;
  }, []);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (pointer.current) drag.current = { phi: (e.clientX - pointer.current.x) / 300, theta: (e.clientY - pointer.current.y) / 1000 };
    };
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", onUp); };
  }, [onUp]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let globe: ReturnType<typeof createGlobe> | null = null;
    let raf = 0, phi = 4.1, visible = true;
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && globe && !raf) raf = requestAnimationFrame(tick); });
    function tick() {
      raf = 0;
      if (!globe || !visible) return;
      if (!paused.current && !reduced) phi += speed;
      globe.update({ phi: phi + offset.current.phi + drag.current.phi, theta: 0.28 + offset.current.theta + drag.current.theta });
      raf = requestAnimationFrame(tick);
    }
    function init() {
      const width = canvas!.offsetWidth;
      if (!width || globe) return;
      try {
        globe = createGlobe(canvas!, {
          devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
          width, height: width, phi, theta: 0.28,
          // silver Earth with a soft, translucent white halo
          dark: dark ? 1 : 0, diffuse: 1.25, mapSamples: 16000, mapBrightness: dark ? 7 : 10, mapBaseBrightness: 0.04,
          baseColor: dark ? [0.74, 0.76, 0.78] : [1, 1, 1],
          markerColor: [0.31, 0.75, 0.52],
          glowColor: dark ? [0.36, 0.37, 0.38] : [0.94, 0.93, 0.91],
          markerElevation: 0.02,
          markers: markers.map((m) => ({ location: m.location, size: 0.03, id: m.id })),
          arcs: arcs.map((a) => ({ from: a.from, to: a.to, id: a.id })),
          arcColor: [0.88, 0.9, 0.92], arcWidth: 0.5, arcHeight: 0.22, opacity: 0.9,
        });
      } catch { return; } // no WebGL: the section still reads fine without the globe
      io.observe(canvas!);
      tick();
      setTimeout(() => { if (canvas) canvas.style.opacity = "1"; });
    }
    let ro: ResizeObserver | null = null;
    if (canvas.offsetWidth > 0) init();
    else {
      ro = new ResizeObserver((es) => { if (es[0]?.contentRect.width > 0) { ro?.disconnect(); init(); } });
      ro.observe(canvas);
    }
    return () => { cancelAnimationFrame(raf); ro?.disconnect(); io.disconnect(); globe?.destroy(); };
  }, [markers, arcs, speed, dark]);

  return (
    <div className={`cobe ${className}`}>
      <canvas ref={canvasRef} onPointerDown={onDown} className="cobe-canvas" />
      {markers.map((m) => (
        <div key={m.id} className="cobe-pin" style={{
          // CSS anchor positioning: cobe exposes an anchor and a visibility variable per marker
          ["positionAnchor" as string]: `--cobe-${m.id}`,
          opacity: `var(--cobe-visible-${m.id}, 0)`,
          filter: `blur(calc((1 - var(--cobe-visible-${m.id}, 0)) * 8px))`,
        } as React.CSSProperties}>
          <div className="cobe-pyramid">{[0, 1, 2, 3].map((n) => <i key={n} />)}</div>
          <span dir="auto">{m.label}</span>
        </div>
      ))}
    </div>
  );
}

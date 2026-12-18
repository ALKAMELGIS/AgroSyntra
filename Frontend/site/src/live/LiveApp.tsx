import { useEffect, useRef, useState } from "react";

/**
 * Live product mockups: the real AgroSyntra web app, in its demo mode (recorded data, nothing saved), running inside a
 * device screen. The page drives it with steps ({ ags: "demo", step }) so several devices show the same moment, each
 * in its own responsive layout. The frame mounts only near the viewport and is released when it scrolls far away.
 */
export type DemoStep = "map" | "status" | "report" | "rx" | "water" | "yield" | "fleet" | "analytics";
type Device = "laptop" | "phone";

const APP = ((import.meta.env.VITE_APP_URL as string | undefined) || "http://localhost:5173").replace(/\/$/, "");
const DEMO = (import.meta.env.VITE_DEMO_URL as string | undefined) || `${APP}/?demo=1`;
const VIEW: Record<Device, number> = { laptop: 1440, phone: 390 }; // the app's own viewport width inside each device

export function demoSrc(theme: string, lang: string) {
  return `${DEMO}${DEMO.includes("?") ? "&" : "?"}theme=${theme}&lang=${lang}`;
}

/** The public site (GitHub Pages) has no server yet: Sign in / Start open the demo until VITE_APP_URL names the hosted app. */
export const PUBLIC_DEMO = import.meta.env.VITE_PUBLIC_DEMO === "1";
export function appHref(path: string, theme: string, lang: string) {
  if (PUBLIC_DEMO) return demoSrc(theme, lang === "ar" ? "ar" : "en");
  // the app opens in the landing's theme and language (it may be on another address, with its own storage)
  const q = `theme=${theme === "light" ? "light" : "dark"}&lang=${lang === "ar" ? "ar" : "en"}`;
  return `${APP}${path}${path.includes("?") ? "&" : "?"}${q}`;
}

/** Steps a tour on a timer; pauses while `hold` is true and when reduced motion is requested. */
export function useTour(steps: DemoStep[], ms: number, hold: boolean) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (hold || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setTimeout(() => setI((v) => (v + 1) % steps.length), ms);
    return () => window.clearTimeout(id);
  }, [i, hold, steps.length, ms]);
  return [i, setI] as const;
}

export function LiveScreen({ device, step, theme, lang, label, onInteract }: {
  device: Device; step: DemoStep; theme: string; lang: string; label: string; onInteract?: (active: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [near, setNear] = useState(false);
  const [ready, setReady] = useState(false);
  const [size, setSize] = useState({ s: 0, h: 0 });
  const [tap, setTap] = useState<{ x: number; y: number; k: number } | null>(null);
  const [sweep, setSweep] = useState(0);

  // mount only near the viewport (each copy of the app holds a WebGL map)
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // scale the app's own viewport into the screen
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { const s = el.clientWidth / VIEW[device]; setSize({ s, h: el.clientHeight / (s || 1) }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [device]);
  // messages from this frame: ready, and where the tour is about to click (drawn as a soft tap)
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const d = e.data as { ags?: string; x?: number; y?: number };
      if (d?.ags === "demo-ready") setReady(true);
      if (d?.ags === "demo-click" && d.x != null && d.y != null) setTap({ x: d.x, y: d.y, k: Date.now() });
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);
  useEffect(() => { if (!near) setReady(false); }, [near]);
  const src = demoSrc(theme, lang);
  useEffect(() => { setReady(false); }, [src]);
  useEffect(() => {
    if (!ready) return;
    frame.current?.contentWindow?.postMessage({ ags: "demo", step }, "*");
    setSweep((v) => v + 1);
  }, [ready, step]);

  return (
    <div ref={box} className={`live live-${device}`} onPointerEnter={() => onInteract?.(true)} onPointerLeave={() => onInteract?.(false)}>
      {near && size.s > 0 && (
        <iframe ref={frame} key={src} src={src} title={label} loading="lazy" className={ready ? "on" : ""}
          style={{ width: VIEW[device], height: size.h, transform: `scale(${size.s})` }} />
      )}
      {!ready && <div className="live-wait" aria-hidden="true"><span /></div>}
      {tap && <span key={tap.k} className="live-tap" style={{ left: tap.x * size.s, top: tap.y * size.s }} aria-hidden="true" />}
      <span key={sweep} className="live-sweep" aria-hidden="true" />
    </div>
  );
}

/** GPS position, compass heading and distance/bearing helpers for field navigation ("go to this note"). */
import { useEffect, useState } from "react";

export type Fix = { lon: number; lat: number; acc: number; heading: number | null; ts: number };
export type GeoState = { fix: Fix | null; error: string | null; supported: boolean };

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceM(a: [number, number], b: [number, number]): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from a to b, degrees clockwise from true north. */
export function bearingDeg(a: [number, number], b: [number, number]): number {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export const fmtDistance = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`);
export const cardinal = (deg: number) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(deg / 45) % 8];

function geoError(e: GeolocationPositionError): string {
  if (e.code === e.PERMISSION_DENIED) return "Location access is blocked — allow it for this site in the browser settings";
  if (e.code === e.POSITION_UNAVAILABLE) return "No GPS signal yet — move to an open area";
  return "Waiting for GPS…";
}

/** Live position while `on`. */
export function useGeolocation(on: boolean): GeoState {
  const supported = typeof navigator !== "undefined" && "geolocation" in navigator;
  const [st, setSt] = useState<GeoState>({ fix: null, error: null, supported });
  useEffect(() => {
    if (!on || !supported) return;
    const id = navigator.geolocation.watchPosition(
      (p) => setSt({ supported, error: null, fix: { lon: p.coords.longitude, lat: p.coords.latitude, acc: p.coords.accuracy, heading: p.coords.heading ?? null, ts: p.timestamp } }),
      (e) => setSt((s) => ({ ...s, error: geoError(e) })),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [on, supported]);
  return st;
}

/** One-shot position (e.g. "add a note where I stand"). */
export function currentPosition(): Promise<Fix> {
  return new Promise((res, rej) => {
    if (!("geolocation" in navigator)) { rej(new Error("This device has no location service")); return; }
    const timer = setTimeout(() => rej(new Error("No GPS fix yet — step outside or pin the note on the map")), 20_000);
    const ok = res, ko = rej;
    res = (v) => { clearTimeout(timer); ok(v); };
    rej = (e) => { clearTimeout(timer); ko(e); };
    navigator.geolocation.getCurrentPosition(
      (p) => res({ lon: p.coords.longitude, lat: p.coords.latitude, acc: p.coords.accuracy, heading: p.coords.heading ?? null, ts: p.timestamp }),
      (e) => rej(new Error(geoError(e))),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 },
    );
  });
}

type OrientationEvt = DeviceOrientationEvent & { webkitCompassHeading?: number };

/** Compass heading (degrees from north) on phones; null on desktops. iOS needs `requestCompass()` from a tap. */
export function useCompass(on: boolean): number | null {
  const [h, setH] = useState<number | null>(null);
  useEffect(() => {
    if (!on || typeof window === "undefined") return;
    const handler = (e: Event) => {
      const o = e as OrientationEvt;
      if (typeof o.webkitCompassHeading === "number") setH(o.webkitCompassHeading);
      else if (o.absolute && o.alpha != null) setH((360 - o.alpha) % 360);
    };
    window.addEventListener("deviceorientationabsolute", handler);
    window.addEventListener("deviceorientation", handler);
    return () => { window.removeEventListener("deviceorientationabsolute", handler); window.removeEventListener("deviceorientation", handler); };
  }, [on]);
  return h;
}

export async function requestCompass(): Promise<void> {
  const D = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
  if (D?.requestPermission) { try { await D.requestPermission(); } catch { /* denied */ } }
}

/** Pre-load the basemap tiles of an area (zoom 12–18) so the field map works offline (the service worker keeps them). */
export async function saveAreaOffline(bbox: [number, number, number, number], tileTemplates: string[], onProgress?: (done: number, total: number) => void): Promise<number> {
  const tpl = tileTemplates[0];
  if (!tpl) return 0;
  const pad = 0.003;
  const [w, s, e, n] = [bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad];
  const tx = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
  const ty = (lat: number, z: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);
  const urls: string[] = [];
  for (let z = 12; z <= 18; z++) {
    for (let x = tx(w, z); x <= tx(e, z); x++) for (let y = ty(n, z); y <= ty(s, z); y++) {
      urls.push(tpl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
    }
    if (urls.length > 2500) break;
  }
  let done = 0;
  const queue = [...urls];
  const worker = async () => {
    while (queue.length) {
      const u = queue.shift()!;
      try { await fetch(u, { mode: "cors", credentials: "omit" }); } catch { /* offline / blocked: skip */ }
      onProgress?.(++done, urls.length);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return urls.length;
}

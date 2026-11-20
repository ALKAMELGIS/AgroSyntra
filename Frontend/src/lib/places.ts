import { useEffect, useState } from "react";
import { getLang } from "@/lib/i18n";

/**
 * Finding a place by name or coordinates, shared by the top-bar search and the map's own search button.
 * Names come from Photon (OpenStreetMap data, free, no key); coordinates are read locally and need no network.
 */
export type Place = { key: string; name: string; sub: string; bbox: [number, number, number, number] };

/** "30.44, 38.14" (lat, lon — as phones and Google Maps copy it) or "38.14 30.44" when only that order is valid. */
export function parseCoords(q: string): Place | null {
  const m = q.trim().match(/^(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  let lat = Number(m[1]), lon = Number(m[2]);
  if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) [lat, lon] = [lon, lat];
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const d = 0.008;
  return { key: `c:${lat},${lon}`, name: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, sub: "Coordinates", bbox: [lon - d, lat - d, lon + d, lat + d] };
}

/** Places by name (OpenStreetMap / Photon — free, no key): a new farm is found without panning across the world. */
export function usePlaces(q: string): Place[] {
  const [out, setOut] = useState<Place[]>([]);
  useEffect(() => {
    const s = q.trim();
    if (s.length < 3 || parseCoords(s)) { setOut([]); return; }
    const ctl = new AbortController();
    const t = window.setTimeout(() => {
      fetch(`https://photon.komoot.io/api/?limit=5&lang=${getLang() === "ar" ? "default" : "en"}&q=${encodeURIComponent(s)}`, { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { features?: { geometry: { coordinates: [number, number] }; properties: Record<string, string | number[] | undefined> }[] } | null) => {
          setOut((j?.features ?? []).map((f, i) => {
            const pr = f.properties;
            const [lon, lat] = f.geometry.coordinates;
            const ext = pr.extent as number[] | undefined; // [west, north, east, south]
            const d = 0.02;
            const bbox: [number, number, number, number] = ext && ext.length === 4 ? [ext[0], ext[3], ext[2], ext[1]] : [lon - d, lat - d, lon + d, lat + d];
            const sub = [pr.city, pr.state, pr.country].filter((x) => typeof x === "string" && x && x !== pr.name).join(", ");
            return { key: `p:${i}:${lon},${lat}`, name: String(pr.name ?? s), sub, bbox };
          }));
        })
        .catch(() => { /* offline or blocked: only fields and coordinates */ });
    }, 350);
    return () => { window.clearTimeout(t); ctl.abort(); };
  }, [q]);
  return out;
}


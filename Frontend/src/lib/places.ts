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
/** `near` ([lon, lat]) ranks places close to what is on screen first, as map search does; the whole world still answers. */
export function usePlaces(q: string, near?: [number, number] | null, limit = 5): Place[] {
  const [out, setOut] = useState<Place[]>([]);
  useEffect(() => {
    const s = q.trim();
    if (s.length < 2 || parseCoords(s)) { setOut([]); return; }
    const ctl = new AbortController();
    const t = window.setTimeout(() => {
      const bias = near ? `&lon=${near[0].toFixed(3)}&lat=${near[1].toFixed(3)}&location_bias_scale=0.2` : "";
      fetch(`https://photon.komoot.io/api/?limit=${limit}&lang=${getLang() === "ar" ? "default" : "en"}${bias}&q=${encodeURIComponent(s)}`, { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { features?: { geometry: { coordinates: [number, number] }; properties: Record<string, string | number[] | undefined> }[] } | null) => {
          const seen = new Set<string>();
          setOut((j?.features ?? []).map((f, i) => {
            const pr = f.properties;
            const [lon, lat] = f.geometry.coordinates;
            const ext = pr.extent as number[] | undefined; // [west, north, east, south]
            const d = 0.02;
            const bbox: [number, number, number, number] = ext && ext.length === 4 ? [ext[0], ext[3], ext[2], ext[1]] : [lon - d, lat - d, lon + d, lat + d];
            const sub = [pr.city, pr.state, pr.country].filter((x) => typeof x === "string" && x && x !== pr.name).join(", ");
            return { key: `p:${i}:${lon},${lat}`, name: String(pr.name ?? s), sub, bbox };
          }).filter((p) => { const k = `${p.name}|${p.sub}`; if (seen.has(k)) return false; seen.add(k); return true; }));
        })
        .catch(() => { /* offline or blocked: only fields and coordinates */ });
    }, 350);
    return () => { window.clearTimeout(t); ctl.abort(); };
  }, [q, near?.[0], near?.[1], limit]); // eslint-disable-line react-hooks/exhaustive-deps
  return out;
}


const nameCache = new Map<string, string>();
/** The place a point is in, as a weather app names it: "Habshan, Abu Dhabi Emirate" (Photon reverse, OpenStreetMap,
 *  free, no key). Cached per ~1 km; offline or blocked → null and the card shows the coordinates only. */
export function usePlaceName(lon: number | null | undefined, lat: number | null | undefined): string | null {
  const lang = getLang() === "ar" ? "default" : "en";
  const key = lon == null || lat == null ? "" : `${lang}:${lon.toFixed(2)},${lat.toFixed(2)}`;
  const [name, setName] = useState<string | null>(() => nameCache.get(key) ?? null);
  useEffect(() => {
    if (!key) { setName(null); return; }
    const hit = nameCache.get(key);
    if (hit != null) { setName(hit || null); return; }
    setName(null);
    const ctl = new AbortController();
    fetch(`https://photon.komoot.io/reverse?lon=${lon!.toFixed(5)}&lat=${lat!.toFixed(5)}&lang=${lang}&limit=1`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { features?: { properties: Record<string, string | undefined> }[] } | null) => {
        const pr = j?.features?.[0]?.properties;
        if (!pr) { nameCache.set(key, ""); return; }
        const town = pr.city ?? pr.town ?? pr.village ?? pr.district ?? pr.county ?? (pr.type !== "house" && pr.type !== "street" ? pr.name : undefined);
        const parts = [town, pr.state ?? pr.country].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
        const n = parts.join(", ");
        nameCache.set(key, n);
        setName(n || null);
      })
      .catch(() => { /* offline or blocked: coordinates only */ });
    return () => ctl.abort();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return name;
}

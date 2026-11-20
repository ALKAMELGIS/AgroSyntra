import { MapPin, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { parseCoords, usePlaces, type Place } from "@/lib/places";

/**
 * The map's place search, opened from the search button of the map controls: a plain search box like a map app's.
 * Any place in the world (OpenStreetMap through Photon), closest to the map's view first, or "lat, lon".
 * Arrows move through the results, Enter takes the highlighted one, Esc closes.
 */
export function MapSearch({ onPick, onClose, near }: { onPick: (p: Place) => void; onClose: () => void; near?: [number, number] | null }) {
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const named = usePlaces(q, near, 8);
  const results = useMemo(() => {
    const c = parseCoords(q);
    return c ? [c] : named;
  }, [q, named]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { setHi(0); }, [results]);
  // no answer a moment after the last key: say so instead of waiting forever
  const [quiet, setQuiet] = useState(false);
  useEffect(() => { setQuiet(false); const t = window.setTimeout(() => setQuiet(true), 1800); return () => window.clearTimeout(t); }, [q]);

  const pick = (p: Place | undefined) => { if (p) onPick(p); };
  const none = q.trim().length >= 2 && !results.length && quiet;

  return (
    <div className="gis-search-panel" role="dialog" aria-label="Search a place">
      <div className="gis-search-box">
        <Search size={15} aria-hidden />
        <input ref={input} dir="auto" type="search" value={q} placeholder="Search places" aria-label="Search a place or coordinates"
          role="combobox" aria-expanded={results.length > 0} aria-controls="gis-search-results"
          aria-activedescendant={results[hi] ? `gis-search-${hi}` : undefined}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setHi((i) => Math.min(i + 1, results.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setHi((i) => Math.max(i - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); pick(results[hi]); }
            else if (e.key === "Escape") { e.preventDefault(); onClose(); }
          }} />
        <button type="button" className="gis-search-close" onClick={() => (q ? (setQ(""), input.current?.focus()) : onClose())}
          aria-label={q ? "Clear" : "Close search"} title={q ? "Clear" : "Close search"}><X size={14} /></button>
      </div>
      {results.length > 0 && (
        <ul id="gis-search-results" className="gis-search-results" role="listbox">
          {results.map((p, i) => (
            <li key={p.key} id={`gis-search-${i}`} role="option" aria-selected={i === hi}>
              <button type="button" className={i === hi ? "is-hi" : undefined} onMouseEnter={() => setHi(i)} onClick={() => pick(p)}>
                <MapPin size={14} aria-hidden />
                <span><b dir="auto">{p.name}</b>{p.sub && <small dir="auto">{p.sub}</small>}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {none && <p className="gis-search-hint">No places found</p>}
    </div>
  );
}

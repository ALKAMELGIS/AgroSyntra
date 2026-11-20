import { MapPin, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { parseCoords, usePlaces, type Place } from "@/lib/places";

/**
 * The map's place search, opened from the search button at the top of the map controls: type a town, a region or
 * "lat, lon" and the map flies there. Arrows move through the results, Enter takes the highlighted one, Esc closes.
 */
export function MapSearch({ onPick, onClose }: { onPick: (p: Place) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const named = usePlaces(q);
  const results = useMemo(() => {
    const c = parseCoords(q);
    return c ? [c] : named;
  }, [q, named]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { setHi(0); }, [results]);
  // no answer a moment after the last key: say so instead of "Searching…" forever
  const [quiet, setQuiet] = useState(false);
  useEffect(() => { setQuiet(false); const t = window.setTimeout(() => setQuiet(true), 1800); return () => window.clearTimeout(t); }, [q]);

  const pick = (p: Place | undefined) => { if (p) onPick(p); };
  const searching = q.trim().length >= 3 && !results.length;

  return (
    <div className="gis-search-panel" role="dialog" aria-label="Search a place">
      <div className="gis-search-box">
        <Search size={16} aria-hidden />
        <input ref={input} dir="auto" type="search" value={q} placeholder="Search a place or coordinates" aria-label="Search a place or coordinates"
          role="combobox" aria-expanded={results.length > 0} aria-controls="gis-search-results"
          aria-activedescendant={results[hi] ? `gis-search-${hi}` : undefined}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setHi((i) => Math.min(i + 1, results.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setHi((i) => Math.max(i - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); pick(results[hi]); }
            else if (e.key === "Escape") { e.preventDefault(); onClose(); }
          }} />
        <button type="button" className="gis-search-close" onClick={onClose} aria-label="Close search" title="Close search"><X size={15} /></button>
      </div>
      {results.length > 0 && (
        <ul id="gis-search-results" className="gis-search-results" role="listbox">
          {results.map((p, i) => (
            <li key={p.key} id={`gis-search-${i}`} role="option" aria-selected={i === hi}>
              <button type="button" className={i === hi ? "is-hi" : undefined} onMouseEnter={() => setHi(i)} onClick={() => pick(p)}>
                <MapPin size={15} aria-hidden />
                <span><b dir="auto">{p.name}</b>{p.sub && <small>{p.sub}</small>}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {searching && <p className="gis-search-hint">{quiet ? "No places found" : "Searching…"}</p>}
      {q.trim().length < 3 && <p className="gis-search-hint">A town, a region or “24.45, 54.38”</p>}
    </div>
  );
}

import { Building2, CalendarDays, Languages, LogOut, MapPin, Moon, Satellite, Search, Settings, Sprout, Sun, Tractor, BookmarkPlus } from "lucide-react";
import { getLang, setLang } from "@/lib/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Farm, FieldT, Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, ha } from "@/lib/format";
import { AlertsBell } from "./AlertsBell";
import { useTheme } from "@/lib/theme";
import { Dropdown } from "./Dropdown";
import { FieldThumb } from "./FieldExplorer";

type Props = {
  fields: FieldT[];
  farms: Farm[];
  seasons: Season[];
  farmId: string;
  setFarmId: (id: string) => void;
  seasonId: string;
  setSeasonId: (id: string) => void;
  crop: string;
  setCrop: (c: string) => void;
  selected: FieldT | null;
  onOpenField: (id: string) => void;
  imagery: { label: string; date: string | null } | null;
  onImageryClick: () => void;
  /** keep what the map shows (index / band combination of this date) as a GIS layer */
  onSaveLayer?: () => void;
  /** fly the map to a searched place / coordinates */
  onPlace?: (bbox: [number, number, number, number]) => void;
  savingLayer?: boolean;
};

function useOutside(ref: React.RefObject<HTMLElement>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open, close, ref]);
}

type Place = { key: string; name: string; sub: string; bbox: [number, number, number, number] };

/** "30.44, 38.14" (lat, lon — as phones and Google Maps copy it) or "38.14 30.44" when only that order is valid. */
function parseCoords(q: string): Place | null {
  const m = q.trim().match(/^(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  let lat = Number(m[1]), lon = Number(m[2]);
  if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) [lat, lon] = [lon, lat];
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const d = 0.008;
  return { key: `c:${lat},${lon}`, name: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, sub: "Coordinates", bbox: [lon - d, lat - d, lon + d, lat + d] };
}

/** Places by name (OpenStreetMap / Photon — free, no key): a new farm is found without panning across the world. */
function usePlaces(q: string): Place[] {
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

function FieldSearch({ fields, onOpen, selected, onPlace }: { fields: FieldT[]; onOpen: (id: string) => void; selected: FieldT | null; onPlace?: (bbox: [number, number, number, number]) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, open, () => setOpen(false));
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    return fields.filter((f) => !s || f.name.toLowerCase().includes(s) || (f.crops[0]?.crop ?? "").toLowerCase().includes(s)).slice(0, 8);
  }, [q, fields]);
  const named = usePlaces(onPlace ? q : "");
  const places = useMemo(() => {
    if (!onPlace) return [];
    const c = parseCoords(q);
    return c ? [c] : named;
  }, [q, named, onPlace]);
  const total = hits.length + places.length;
  const go = (id: string) => { onOpen(id); setOpen(false); setQ(""); };
  const goPlace = (p: Place) => { onPlace?.(p.bbox); setOpen(false); setQ(""); (document.activeElement as HTMLElement | null)?.blur(); };
  const pick = (i: number) => (i < hits.length ? go(hits[i].id) : places[i - hits.length] && goPlace(places[i - hits.length]));
  return (
    <div className="wx-top-search" ref={ref}>
      <Search size={15} aria-hidden />
      <input
        value={q} placeholder={selected ? selected.name : onPlace ? "Find a field or place…" : "Find a field…"} aria-label={onPlace ? "Find a field or place" : "Find a field"} role="combobox" aria-expanded={open}
        onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); setHi(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, total - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          if (e.key === "Enter" && total) pick(Math.min(hi, total - 1));
          if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && total > 0 && (
        <ul className="wx-pop wx-top-search-list" role="listbox">
          {hits.map((f, i) => (
            <li key={f.id} role="option" aria-selected={i === hi}>
              <button type="button" className={i === hi ? "is-hi" : undefined} onMouseEnter={() => setHi(i)} onClick={() => go(f.id)}>
                <FieldThumb field={f} size={28} />
                <span className="col" style={{ gap: 0, minWidth: 0 }}><b className="truncate">{f.name}</b><span className="subtle num">{ha(f.area_ha)}{f.crops[0] ? ` · ${f.crops[0].crop}` : ""}</span></span>
              </button>
            </li>
          ))}
          {places.length > 0 && <li className="wx-top-search-sep" role="presentation">Places</li>}
          {places.map((p, j) => {
            const i = hits.length + j;
            return (
              <li key={p.key} role="option" aria-selected={i === hi}>
                <button type="button" className={i === hi ? "is-hi" : undefined} onMouseEnter={() => setHi(i)} onClick={() => goPlace(p)}>
                  <span className="wx-place-ic" aria-hidden><MapPin size={15} /></span>
                  <span className="col" style={{ gap: 0, minWidth: 0 }}><b className="truncate" data-no-i18n>{p.name}</b><span className="subtle truncate" data-no-i18n={p.sub !== "Coordinates" || undefined}>{p.sub}</span></span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Light / dark, right after the notifications bell. */
function ThemeToggle() {
  const [theme, toggle] = useTheme();
  const dark = theme === "dark";
  return (
    <button type="button" className="al-bell wx-theme" onClick={toggle} aria-label={dark ? "Light theme" : "Dark theme"} title={dark ? "Light theme" : "Dark theme"}>
      {dark ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

function UserMenu() {
  const { me, org, switchOrg, logout } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, open, () => setOpen(false));
  const initials = (me?.user.full_name || me?.user.email || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join("");
  return (
    <div className="wx-user" ref={ref}>
      <button type="button" className="wx-avatar" aria-label="Account menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{initials}</button>
      {open && (
        <div className="wx-pop wx-user-menu" role="menu">
          <div className="wx-user-id">
            <b className="truncate">{me?.user.full_name || "Account"}</b>
            <span className="subtle truncate">{me?.user.email}</span>
          </div>
          {me && me.memberships.length > 1 && (
            <>
              <p className="wx-pop-heading">Organization</p>
              {me.memberships.map((m) => (
                <button key={m.org_id} type="button" role="menuitemradio" aria-checked={m.org_id === org?.org_id} className={m.org_id === org?.org_id ? "is-on" : undefined}
                  onClick={() => { switchOrg(m.org_id); setOpen(false); }}>
                  <Building2 size={14} /> <span className="truncate">{m.org_name}</span> <span className="subtle">{m.role}</span>
                </button>
              ))}
            </>
          )}
          <hr />
          <button type="button" role="menuitem" onClick={() => { nav("/settings"); setOpen(false); }}><Settings size={14} /> Settings</button>
          <button type="button" role="menuitem" onClick={() => setLang(getLang() === "ar" ? "en" : "ar")} data-no-i18n>
            <Languages size={14} /> {getLang() === "ar" ? "English" : "العربية"}
          </button>
          <button type="button" role="menuitem" onClick={logout}><LogOut size={14} /> Sign out</button>
        </div>
      )}
    </div>
  );
}

export function WorkspaceTopBar(p: Props) {
  const { me, org } = useAuth();
  const crops = useMemo(() => [...new Set(p.fields.map((x) => x.crops[0]?.crop).filter(Boolean) as string[])].sort(), [p.fields]);
  const orgName = me?.memberships.find((m) => m.org_id === org?.org_id)?.org_name;
  return (
    <header className="wx-topbar">
      {orgName && <span className="wx-org truncate" title={orgName}><Building2 size={15} /> {orgName}</span>}
      <Dropdown label="Farm" icon={<Tractor size={15} />} allLabel="All farms" value={p.farmId} onChange={p.setFarmId}
        options={p.farms.map((f) => ({ value: f.id, label: f.name }))} />
      <Dropdown label="Season" icon={<CalendarDays size={15} />} allLabel="All seasons" value={p.seasonId} onChange={p.setSeasonId}
        options={p.seasons.map((x) => ({ value: x.id, label: x.name, hint: `${date(x.start_date)} – ${date(x.end_date)}` }))} />
      <Dropdown label="Crop" className="wx-hide-md" icon={<Sprout size={15} />} allLabel="All crops" value={p.crop} onChange={p.setCrop}
        options={crops.map((c) => ({ value: c, label: c }))} />
      <FieldSearch fields={p.fields} onOpen={p.onOpenField} selected={p.selected} onPlace={p.onPlace} />
      <span className="grow" />
      {p.selected && p.imagery && (
        <button type="button" className="wx-imagery-chip" onClick={p.onImageryClick} title="Satellite timeline">
          <Satellite size={15} /> <b>{p.imagery.label}</b> <span className="num">{p.imagery.date ? date(p.imagery.date) : "no image yet"}</span>
        </button>
      )}
      {p.selected && p.imagery?.date && p.onSaveLayer && (
        <button type="button" className="wx-icon-btn wx-save-layer" onClick={p.onSaveLayer} disabled={p.savingLayer}
          title="Save this map as a layer" aria-label="Save this map as a layer">
          <BookmarkPlus size={17} />
        </button>
      )}
      <AlertsBell onOpenField={p.onOpenField} />
      <ThemeToggle />
      <UserMenu />
    </header>
  );
}

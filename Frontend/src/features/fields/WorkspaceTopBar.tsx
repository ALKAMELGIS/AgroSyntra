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
import { parseCoords, usePlaces, type Place } from "@/lib/places";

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
  /** the map date as a calendar (replaces the plain chip) */
  imageryControl?: React.ReactNode;
  onImageryClick: () => void;
  /** keep what the map shows (index / band combination of this date) as a GIS layer */
  onSaveLayer?: () => void;
  /** fly the map to a searched place / coordinates */
  onPlace?: (bbox: [number, number, number, number]) => void;
  savingLayer?: boolean;
};

function useOutside(ref: React.RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open, close, ref]);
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

/** Phones: the theme lives in the account menu (the floating search bar keeps only alerts and the account). */
function UserThemeItem() {
  const [theme, toggle] = useTheme();
  const dark = theme === "dark";
  return <button type="button" role="menuitem" className="wx-user-theme" onClick={toggle}>{dark ? <Sun size={14} /> : <Moon size={14} />} {dark ? "Light theme" : "Dark theme"}</button>;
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
          <UserThemeItem />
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
      <div className="wx-top-filters">
      <Dropdown label="Farm" icon={<Tractor size={15} />} allLabel="All farms" value={p.farmId} onChange={p.setFarmId}
        options={p.farms.map((f) => ({ value: f.id, label: f.name }))} />
      <Dropdown label="Season" icon={<CalendarDays size={15} />} allLabel="All seasons" value={p.seasonId} onChange={p.setSeasonId}
        options={p.seasons.map((x) => ({ value: x.id, label: x.name, hint: `${date(x.start_date)} – ${date(x.end_date)}` }))} />
      </div>
      <Dropdown label="Crop" className="wx-hide-md" icon={<Sprout size={15} />} allLabel="All crops" value={p.crop} onChange={p.setCrop}
        options={crops.map((c) => ({ value: c, label: c }))} />
      <FieldSearch fields={p.fields} onOpen={p.onOpenField} selected={p.selected} onPlace={p.onPlace} />
      <span className="grow" />
      {p.selected && p.imagery && (p.imageryControl ?? (
        <button type="button" className="wx-imagery-chip" onClick={p.onImageryClick} title="Satellite timeline">
          <Satellite size={15} /> <b>{p.imagery.label}</b> <span className="num">{p.imagery.date ? date(p.imagery.date) : "no image yet"}</span>
        </button>
      ))}
      {p.selected && p.imagery?.date && p.onSaveLayer && (
        <button type="button" className="wx-icon-btn wx-save-layer" onClick={p.onSaveLayer} disabled={p.savingLayer}
          title="Save this map as a layer" aria-label="Save this map as a layer">
          <BookmarkPlus size={17} />
        </button>
      )}
      <div className="wx-top-end">
        <AlertsBell onOpenField={p.onOpenField} />
        <ThemeToggle />
        <UserMenu />
      </div>
    </header>
  );
}

import { BarChart3, Bell, CalendarRange, ChevronDown, ChevronRight, ClipboardList, Layers, ChevronLeft, RadioTower, Repeat2, CreditCard, FlaskConical, LogOut, Map, Menu, Moon, Plug, Search, Settings, Shield, MessagesSquare, Sun, Tractor, Users, X, House, MapPinned, BookOpen } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { useApi } from "@/lib/hooks";
import { num } from "@/lib/format";
import { currentLang } from "@/lib/i18n";
import type { FieldT } from "@/lib/api";
import { useTheme } from "@/lib/theme";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { preloadAllPages, preloadPage } from "@/lib/pages";
import { Logo } from "@/design-system/components";
import { AlertsBell, openAlerts } from "@/features/fields/AlertsBell";
import { signedInAs, useAuth } from "@/lib/auth";
import { CommandPalette } from "./CommandPalette";
import "./shell.css";

/** While a page's code arrives: its outline (title, a row of figures, two cards) in quiet placeholders, not a blank. */
function PageSkeleton() {
  return (
    <div className="shell-wait page-sk" aria-busy="true" aria-label="Loading">
      <span className="sk page-sk-title" /><span className="sk page-sk-sub" />
      <div className="page-sk-row">{[0, 1, 2, 3].map((i) => <span key={i} className="sk page-sk-stat" />)}</div>
      <div className="page-sk-cards"><span className="sk page-sk-card" /><span className="sk page-sk-card" /></div>
    </div>
  );
}

/** `primary` items stay in the phone's bottom bar; the rest move into the "More" sheet there. On the phone the bar reads
 *  Map · Fields · Home · Advisor · More (`ph`: its name there, `po`: its place).
 *  `rail: false` items live in the account menu at the bottom of the side rail (organisation tools, used now and then). */
const NAV = [
  { to: "/dashboard", label: "Home", long: "Home", icon: House, primary: true, group: "", po: 3 },
  { to: "/fields", label: "Fields", long: "Fields", icon: Map, primary: true, group: "", ph: "Map", po: 1 },
  { to: "/manage", label: "List", long: "Field list", icon: Layers, primary: true, group: "", ph: "Fields", po: 2 },
  { to: "/assistant", label: "Advisor", long: "Advisor", icon: MessagesSquare, primary: true, group: "", po: 4 },
  { to: "/planning", label: "Plan", long: "Season plan", icon: CalendarRange, primary: false, group: "Planning" },
  { to: "/rotation", label: "Rotation", long: "Crop rotation", icon: Repeat2, primary: false, group: "Planning" },
  { to: "/operations", label: "Operations", long: "Operations", icon: ClipboardList, primary: false, group: "Planning" },
  { to: "/trials", label: "Trials", long: "Trials", icon: FlaskConical, primary: false, group: "Planning" },
  { to: "/sensors", label: "Sensors", long: "Sensors", icon: RadioTower, primary: false, group: "Monitoring" },
  { to: "/fleet", label: "Fleet", long: "Fleet", icon: Tractor, primary: false, group: "Monitoring" },
  { to: "/locations", label: "Locations", long: "Locations", icon: MapPinned, primary: false, group: "Monitoring" },
  { to: "/analytics", label: "Analytics", long: "Analytics", icon: BarChart3, primary: false, group: "Monitoring" },
  { to: "/guide", label: "Guide", long: "Guide", icon: BookOpen, primary: false, group: "Monitoring" },
  { to: "/integrations", label: "Integrations", long: "Integrations", icon: Plug, primary: false, rail: false, group: "Organization" },
  { to: "/team", label: "Team", long: "Team", icon: Users, primary: false, rail: false, group: "Organization" },
  { to: "/billing", label: "Billing", long: "Billing", icon: CreditCard, primary: false, rail: false, group: "Organization" },
] as const;
// Organization tools (integrations, team, billing) live in the account menu and Settings, not in the sidebar
const GROUPS = ["", "Planning", "Monitoring"] as const;
/** wide sidebar (labels, groups) or the slim icon rail (option A: icons only, names in tooltips); remembered per
 *  browser, slim by default */
function useWideRail(): [boolean, () => void] {
  const [wide, setWide] = useState(() => {
    try { const v = localStorage.getItem("ags.rail.wide"); if (v != null) return v === "1"; } catch { /* private mode */ }
    return false;
  });
  const toggle = useCallback(() => setWide((w) => { try { localStorage.setItem("ags.rail.wide", w ? "0" : "1"); } catch { /* ignore */ } return !w; }), []);
  return [wide, toggle];
}
const inRail = (n: (typeof NAV)[number]) => !("rail" in n) || n.rail !== false;

/** The fields opened last (this browser), for the sidebar; the first three by name until any is opened. */
const RECENT_KEY = "ags.recentFields";
function useRecentFields(orgId: string | undefined): FieldT[] {
  const loc = useLocation();
  const fields = useApi<FieldT[]>(orgId ? "/fields" : null, [orgId]);
  const [ids, setIds] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); } catch { return []; } });
  useEffect(() => {
    const m = loc.pathname.match(/^\/(?:fields|manage)\/([0-9a-f-]{36})/);
    if (!m) return;
    setIds((old) => {
      const next = [m[1], ...old.filter((x) => x !== m[1])].slice(0, 6);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
  }, [loc.pathname]);
  const list = fields.data ?? [];
  const byId = new globalThis.Map(list.map((f) => [f.id, f]));
  const recent = ids.map((id) => byId.get(id)).filter((f): f is FieldT => !!f);
  const rest = [...list].sort((a, b) => a.name.localeCompare(b.name)).filter((f) => !recent.includes(f));
  return [...recent, ...rest].slice(0, 3);
}
const ndviColor = (v: number | null) => (v == null ? "#9AA59E" : v >= 0.6 ? "#1A9850" : v >= 0.4 ? "#91CF60" : v >= 0.25 ? "#E0C04A" : "#FC8D59");

function useFarmSummary(orgId: string | undefined) {
  const fields = useApi<FieldT[]>(orgId ? "/fields" : null, [orgId]);
  const list = fields.data ?? [];
  return list.length ? { n: list.length, ha: list.reduce((a, f) => a + (f.area_ha || 0), 0) } : null;
}

export function AppShell() {
  const { me, org, switchOrg, logout: endSession } = useAuth();
  const nav = useNavigate();
  // signing out returns to the front door (the landing page), not to a login form
  const logout = () => { void endSession(); };
  const loc = useLocation();
  const inWorkspace = loc.pathname.startsWith("/fields") || loc.pathname.startsWith("/fleet") || loc.pathname.startsWith("/sensors") || loc.pathname.startsWith("/models"); // the workspace top bar has its own org switcher
  const [theme, toggleTheme] = useTheme();
  const [acct, setAcct] = useState(false);
  const [wide, toggleWide] = useWideRail();
  const recent = useRecentFields(org?.org_id);
  const farm = useFarmSummary(org?.org_id);
  const ar = currentLang() === "ar";
  const [orgMenu, setOrgMenu] = useState(false);
  const orgName = me?.memberships.find((m) => m.org_id === org?.org_id)?.org_name ?? "";
  const orgRole = me?.memberships.find((m) => m.org_id === org?.org_id)?.role ?? "";
  const [more, setMore] = useState(false);
  useEffect(() => { preloadAllPages(); }, []);
  useEffect(() => { setMore(false); setAcct(false); }, [loc.pathname]);
  const initials = (me?.user.full_name || me?.user.email || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((x) => x[0]!.toUpperCase()).join("");
  useEffect(() => {
    if (!acct) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setAcct(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [acct]);
  const acctActive = NAV.some((n) => !inRail(n) && loc.pathname.startsWith(n.to)) || ["/settings", "/admin"].some((p) => loc.pathname.startsWith(p));
  const [cmdk, setCmdk] = useState(false);
  const closeCmdk = useCallback(() => setCmdk(false), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmdk((o) => !o); }
      // Ctrl+B folds or opens the sidebar (not while typing)
      const el = e.target as HTMLElement | null;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b" && !(el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)))) { e.preventDefault(); toggleWide(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleWide]);
  const secondaryActive = NAV.some((n) => !n.primary && loc.pathname.startsWith(n.to)) || ["/settings", "/admin"].some((p) => loc.pathname.startsWith(p));
  const supportAs = signedInAs();
  return (
    <div className="shell">
      {supportAs && <SupportBanner who={supportAs} />}
      <nav className={`rail ${wide ? "rail--wide" : ""}`} aria-label="Main">
        <div className="rail-top">
          {wide ? (
            <div className="rail-org-wrap">
              <button type="button" className="rail-org" aria-haspopup="menu" aria-expanded={orgMenu} onClick={() => setOrgMenu((o) => !o)} title={orgName}>
                <span className="rail-org-mark" aria-hidden>{(orgName || "A").charAt(0).toUpperCase()}</span>
                <span className="rail-org-text"><b className="truncate">{orgName || "AgroSyntra"}</b><small className="truncate">{orgRole || "Organization"}</small></span>
                <ChevronDown size={15} className="rail-org-chev" aria-hidden />
              </button>
              {orgMenu && (
                <>
                  <div className="rail-org-backdrop" onClick={() => setOrgMenu(false)} role="presentation" />
                  <div className="rail-org-menu" role="menu" aria-label="Organization">
                    {(me?.memberships ?? []).map((m) => (
                      <button key={m.org_id} type="button" role="menuitemradio" aria-checked={m.org_id === org?.org_id} className={m.org_id === org?.org_id ? "is-on" : ""}
                        onClick={() => { setOrgMenu(false); if (m.org_id !== org?.org_id) switchOrg(m.org_id); }}>
                        <span className="rail-org-mark rail-org-mark--sm" aria-hidden>{m.org_name.charAt(0).toUpperCase()}</span><span className="truncate">{m.org_name}</span><small>{m.role}</small>
                      </button>
                    ))}
                    <hr />
                    <NavLink to="/settings" role="menuitem" onClick={() => setOrgMenu(false)}><Settings size={15} aria-hidden /><span>Organization settings</span></NavLink>
                  </div>
                </>
              )}
            </div>
          ) : <div className="rail-logo"><Logo size={40} withText={false} light={theme === "dark"} /></div>}
          <button type="button" className="rail-collapse" onClick={toggleWide} aria-label={wide ? "Collapse sidebar" : "Expand sidebar"} title={`${wide ? "Collapse sidebar" : "Expand sidebar"} (Ctrl+B)`} aria-keyshortcuts="Control+B">
            {wide ? <ChevronLeft size={17} strokeWidth={2} aria-hidden /> : <ChevronRight size={17} strokeWidth={2} aria-hidden />}
          </button>
        </div>
        {wide && (
          <button type="button" className="rail-search" onClick={() => setCmdk(true)} aria-keyshortcuts="Control+K">
            <Search size={16} aria-hidden /><span>Search</span><kbd>Ctrl K</kbd>
          </button>
        )}
        {wide && farm && (
          <NavLink to="/manage" end className="rail-farm" onPointerEnter={() => preloadPage("/manage")}>
            <span className="rail-farm-text"><small>{ar ? "المزرعة" : "Farm"}</small>
              <b className="num">{ar ? `${farm.n} ${farm.n === 1 ? "حقل" : "حقول"} · ${num(farm.ha, 0)} هكتار` : `${farm.n} field${farm.n === 1 ? "" : "s"} · ${num(farm.ha, 0)} ha`}</b></span>
            <ChevronRight size={15} aria-hidden className="rail-farm-chev" />
          </NavLink>
        )}
        <div className="rail-items">
          {GROUPS.map((g) => {
            const items = NAV.filter((n) => n.group === g && inRail(n));
            if (!items.length) return null;
            return (
              <div key={g || "main"} className="rail-group">
                {g && wide && <span className="rail-heading">{g}</span>}
                {g && !wide && <span className="rail-sep" aria-hidden />}
                <div className="rail-group-items">
                  {items.map((n) => { const { to, label, long, icon: Icon, primary } = n; const ph = "ph" in n ? n.ph : undefined; return (
                    <NavLink key={to} to={to} className={`rail-item ${primary ? "" : "rail-secondary"}`} title={wide ? undefined : long}
                      style={"po" in n ? ({ "--ph-order": n.po } as CSSProperties) : undefined}
                      onPointerEnter={() => preloadPage(to)} onFocus={() => preloadPage(to)}>
                      <Icon size={22} strokeWidth={1.75} aria-hidden />
                      <span className={`rail-label${ph ? " rail-label--wide" : ""}`}>{wide ? long : label}</span>
                      {ph && <span className="rail-label rail-label--ph">{ph}</span>}
                    </NavLink>
                  ); })}
                </div>
              </div>
            );
          })}
          {recent.length > 0 && (
            <div className="rail-group rail-recent rail-secondary-group">
              {wide ? <span className="rail-heading">Recent fields</span> : <span className="rail-sep" aria-hidden />}
              <div className="rail-group-items">
                {recent.map((f) => (
                  <NavLink key={f.id} to={`/fields/${f.id}`} className="rail-item rail-secondary rail-field" title={`${f.name}${f.latest_ndvi != null ? ` · NDVI ${f.latest_ndvi.toFixed(2)}` : ""}`}
                    aria-label={`${f.name}${f.latest_ndvi != null ? `, NDVI ${f.latest_ndvi.toFixed(2)}` : ""}`}>
                    <i className="rail-field-dot" style={{ background: ndviColor(f.latest_ndvi) }} aria-hidden />
                    {wide ? <><span className="rail-label truncate">{f.name}</span><span className="rail-field-ndvi num">{f.latest_ndvi != null ? f.latest_ndvi.toFixed(2) : "—"}</span></>
                      : <span className="rail-label">{f.name}</span>}
                  </NavLink>
                ))}
              </div>
            </div>
          )}
          <button type="button" className={`rail-item rail-more ${secondaryActive || more ? "active" : ""}`} aria-expanded={more} aria-controls="rail-sheet" onClick={() => setMore((m) => !m)}>
            {more ? <X size={22} strokeWidth={1.75} aria-hidden /> : <Menu size={22} strokeWidth={1.75} aria-hidden />}
            <span className="rail-label">More</span>
          </button>
        </div>
        <div className="rail-items rail-bottom">
          {!inWorkspace && <AlertsBell variant="rail" label={wide ? "Notifications" : "Alerts"} onOpenField={(id) => nav(`/fields/${id}`)} />}
          {wide && (
            <NavLink to="/settings" className="rail-item rail-secondary">
              <Settings size={22} strokeWidth={1.75} aria-hidden /><span className="rail-label">Settings</span>
            </NavLink>
          )}
          <button type="button" className={`rail-item rail-acct ${acctActive || acct ? "active" : ""}`} aria-haspopup="menu" aria-expanded={acct}
            title="Account and organization" onClick={() => setAcct((o) => !o)}>
            <span className="rail-avatar" aria-hidden>{initials}</span>
            {wide ? <span className="rail-user"><b className="truncate">{me?.user.full_name || "Account"}</b><small className="truncate">{me?.user.email}</small></span>
              : <span className="rail-label">Account</span>}
          </button>
        </div>
      </nav>
      {acct && (
        <div className="acct-backdrop" role="presentation" onClick={() => setAcct(false)}>
          <div className="acct-menu" role="menu" aria-label="Account and organization" onClick={(e) => e.stopPropagation()}>
            <div className="acct-id">
              <span className="rail-avatar rail-avatar--lg" aria-hidden>{initials}</span>
              <span className="col" style={{ gap: 0, minWidth: 0 }}><b className="truncate">{me?.user.full_name || me?.user.email}</b>
                <small className="truncate subtle">{me?.memberships.find((m) => m.org_id === org?.org_id)?.org_name}</small></span>
            </div>
            {me && me.memberships.length > 1 && (
              <select className="select" value={org?.org_id} onChange={(e) => { switchOrg(e.target.value); setAcct(false); }} aria-label="Organization">
                {me.memberships.map((m) => <option key={m.org_id} value={m.org_id}>{m.org_name} · {m.role}</option>)}
              </select>
            )}
            <p className="acct-heading">Organization</p>
            {NAV.filter((n) => !inRail(n)).map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} role="menuitem" className="acct-item" onPointerEnter={() => preloadPage(to)}><Icon size={17} aria-hidden /><span>{label}</span></NavLink>
            ))}
            <NavLink to="/settings" role="menuitem" className="acct-item"><Settings size={17} aria-hidden /><span>Settings</span></NavLink>
            {(me?.user.is_superadmin || me?.user.platform_role === "support") && <NavLink to="/admin" role="menuitem" className="acct-item"><Shield size={17} aria-hidden /><span>{me?.user.is_superadmin ? "Owner console" : "Support console"}</span></NavLink>}
            <hr />
            <button type="button" role="menuitem" className="acct-item" onClick={() => { setAcct(false); setCmdk(true); }}><Search size={17} aria-hidden /><span>Search</span><kbd>Ctrl K</kbd></button>
            <button type="button" role="menuitem" className="acct-item" onClick={toggleTheme}>{theme === "dark" ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}<span>{theme === "dark" ? "Light theme" : "Dark theme"}</span></button>
            <button type="button" role="menuitem" className="acct-item" onClick={logout}><LogOut size={17} aria-hidden /><span>Sign out</span></button>
          </div>
        </div>
      )}
      {more && (
        <div className="rail-sheet-backdrop" onClick={() => setMore(false)} role="presentation">
          <div id="rail-sheet" className="rail-sheet" role="menu" aria-label="More" onClick={(e) => e.stopPropagation()}>
            <span className="rail-sheet-handle" aria-hidden />
            <div className="rail-sheet-id">
              <Logo size={34} withText={false} />
              <span className="col" style={{ gap: 0, minWidth: 0 }}><b className="truncate">{me?.user.full_name || me?.user.email}</b>
                <span className="truncate">{me?.memberships.find((m) => m.org_id === org?.org_id)?.org_name}</span></span>
            </div>
            <div className="rail-sheet-grid">
              {NAV.filter((n) => !n.primary).map(({ to, label, icon: Icon }) => (
                <NavLink key={to} to={to} className="rail-sheet-item" role="menuitem"><Icon size={20} aria-hidden /><span>{label}</span></NavLink>
              ))}
              {(me?.user.is_superadmin || me?.user.platform_role === "support") && <NavLink to="/admin" className="rail-sheet-item" role="menuitem"><Shield size={20} aria-hidden /><span>Admin</span></NavLink>}
              {!inWorkspace && <button type="button" className="rail-sheet-item" role="menuitem" onClick={() => { setMore(false); openAlerts(); }}><Bell size={20} aria-hidden /><span>Notifications</span></button>}
              <button type="button" className="rail-sheet-item" role="menuitem" onClick={() => { setMore(false); setCmdk(true); }}><Search size={20} aria-hidden /><span>Search</span></button>
              <NavLink to="/settings" className="rail-sheet-item" role="menuitem"><Settings size={20} aria-hidden /><span>Settings</span></NavLink>
              <button type="button" className="rail-sheet-item" role="menuitem" onClick={toggleTheme}>
                {theme === "dark" ? <Sun size={20} aria-hidden /> : <Moon size={20} aria-hidden />}<span>{theme === "dark" ? "Light theme" : "Dark theme"}</span>
              </button>
            </div>
            {me && me.memberships.length > 1 && (
              <select className="select" value={org?.org_id} onChange={(e) => switchOrg(e.target.value)} aria-label="Organization">
                {me.memberships.map((m) => <option key={m.org_id} value={m.org_id}>{m.org_name} · {m.role}</option>)}
              </select>
            )}
            <button type="button" className="rail-sheet-signout" onClick={logout}><LogOut size={18} aria-hidden /> Sign out</button>
          </div>
        </div>
      )}
      <div className="shell-main">
        {me && me.memberships.length > 1 && !inWorkspace && (
          <div className="org-switch">
            <select className="select" value={org?.org_id} onChange={(e) => switchOrg(e.target.value)} aria-label="Organization">
              {me.memberships.map((m) => <option key={m.org_id} value={m.org_id}>{m.org_name} · {m.role}</option>)}
            </select>
          </div>
        )}
        {/* only the page area waits (rarely: chunks are preloaded); the rail and the top stay put */}
        <Suspense fallback={<PageSkeleton />}>
          <Outlet key={org?.org_id} />
        </Suspense>
      </div>
      <CommandPalette open={cmdk} onClose={closeCmdk} toggleTheme={toggleTheme} />
      <LazyAssistant />
    </div>
  );
}

const Assistant = lazy(() => import("@/features/assistant/Assistant").then((m) => ({ default: m.Assistant })));
/** The advisor (button + conversation) loads once the page is idle, or at once when something opens it. */
function LazyAssistant() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (on) return;
    const go = () => setOn(true);
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    const h = w.requestIdleCallback ? w.requestIdleCallback(go, { timeout: 1500 }) : window.setTimeout(go, 800);
    window.addEventListener("ags:assistant", go);
    return () => { window.removeEventListener("ags:assistant", go); if (w.cancelIdleCallback) w.cancelIdleCallback(h); else window.clearTimeout(h); };
  }, [on]);
  return on ? <Suspense fallback={null}><Assistant /></Suspense> : null;
}

/** Support is looking at a customer's account (signed in as its owner from the console): always visible, one click back. */
function SupportBanner({ who }: { who: string }) {
  const { endSignInAs } = useAuth();
  const nav = useNavigate();
  return (
    <div className="support-banner" role="status">
      <span>Signed in as {who} · support session, recorded</span>
      <button type="button" onClick={async () => { await endSignInAs(); nav("/admin/accounts"); }}>Back to the console</button>
    </div>
  );
}

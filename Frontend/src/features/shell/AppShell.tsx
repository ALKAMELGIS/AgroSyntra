import { BarChart3, ClipboardList, RadioTower, Repeat2, CreditCard, FlaskConical, LogOut, Map, Menu, Moon, Plug, Search, Settings, Shield, Sparkles, Sun, Tractor, Users, X } from "lucide-react";
import { Suspense, useCallback, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { preloadAllPages, preloadPage } from "@/lib/pages";
import { Alert, Button, Logo } from "@/design-system/components";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Assistant } from "@/features/assistant/Assistant";
import { CommandPalette } from "./CommandPalette";
import "./shell.css";

/** `primary` items stay in the phone's bottom bar; the rest move into the "More" sheet there. */
const NAV = [
  { to: "/fields", label: "Fields", icon: Map, primary: true },
  { to: "/rotation", label: "Rotation", icon: Repeat2, primary: false },
  { to: "/sensors", label: "Sensors", icon: RadioTower, primary: false },
  { to: "/fleet", label: "Fleet", icon: Tractor, primary: true },
  { to: "/operations", label: "Operations", icon: ClipboardList, primary: true },
  { to: "/trials", label: "Trials", icon: FlaskConical, primary: false },
  { to: "/analytics", label: "Analytics", icon: BarChart3, primary: true },
  { to: "/assistant", label: "Assistant", icon: Sparkles, primary: false },
  { to: "/integrations", label: "Integrations", icon: Plug, primary: false },
  { to: "/team", label: "Team", icon: Users, primary: false },
  { to: "/billing", label: "Billing", icon: CreditCard, primary: false },
] as const;

export function AppShell() {
  const { me, org, switchOrg, logout } = useAuth();
  const loc = useLocation();
  const inWorkspace = loc.pathname.startsWith("/fields") || loc.pathname.startsWith("/fleet"); // the workspace top bar has its own org switcher
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? "light");
  const [more, setMore] = useState(false);
  useEffect(() => { preloadAllPages(); }, []);
  useEffect(() => setMore(false), [loc.pathname]);
  const toggleTheme = useCallback(() => {
    const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem("ags.theme", t); } catch { /* ignore */ }
    setTheme(t);
  }, []);
  const [verifySent, setVerifySent] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyHidden, setVerifyHidden] = useState(() => { try { return sessionStorage.getItem("ags.verify.hide") === "1"; } catch { return false; } });
  const [cmdk, setCmdk] = useState(false);
  const closeCmdk = useCallback(() => setCmdk(false), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmdk((o) => !o); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const secondaryActive = NAV.some((n) => !n.primary && loc.pathname.startsWith(n.to)) || ["/settings", "/admin"].some((p) => loc.pathname.startsWith(p));
  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <div className="rail-logo"><Logo size={40} withText={false} light /></div>
        <div className="rail-items">
          {NAV.map(({ to, label, icon: Icon, primary }) => (
            <NavLink key={to} to={to} className={`rail-item ${primary ? "" : "rail-secondary"}`} title={label} onPointerEnter={() => preloadPage(to)} onFocus={() => preloadPage(to)}>
              <Icon size={22} strokeWidth={1.75} aria-hidden />
              <span className="rail-label">{label}</span>
            </NavLink>
          ))}
          <button type="button" className={`rail-item rail-more ${secondaryActive || more ? "active" : ""}`} aria-expanded={more} aria-controls="rail-sheet" onClick={() => setMore((m) => !m)}>
            {more ? <X size={22} strokeWidth={1.75} aria-hidden /> : <Menu size={22} strokeWidth={1.75} aria-hidden />}
            <span className="rail-label">More</span>
          </button>
        </div>
        <div className="rail-items rail-bottom">
          <button type="button" className="rail-item" onClick={() => setCmdk(true)} title="Search (Ctrl K)" aria-keyshortcuts="Control+K">
            <Search size={22} strokeWidth={1.75} aria-hidden />
            <span className="rail-label">Search</span>
          </button>
          {me?.user.is_superadmin && (
            <NavLink to="/admin" className="rail-item" title="Owner admin">
              <Shield size={22} strokeWidth={1.75} aria-hidden />
              <span className="rail-label">Admin</span>
            </NavLink>
          )}
          <button type="button" className="rail-item" onClick={toggleTheme} title="Toggle theme">
            {theme === "dark" ? <Sun size={22} strokeWidth={1.75} aria-hidden /> : <Moon size={22} strokeWidth={1.75} aria-hidden />}
            <span className="rail-label">Theme</span>
          </button>
          <NavLink to="/settings" className="rail-item" title="Settings">
            <Settings size={22} strokeWidth={1.75} aria-hidden />
            <span className="rail-label">Settings</span>
          </NavLink>
          <button type="button" className="rail-item" onClick={logout} title="Sign out">
            <LogOut size={22} strokeWidth={1.75} aria-hidden />
            <span className="rail-label">Sign out</span>
          </button>
        </div>
      </nav>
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
              {me?.user.is_superadmin && <NavLink to="/admin" className="rail-sheet-item" role="menuitem"><Shield size={20} aria-hidden /><span>Admin</span></NavLink>}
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
        {me && !me.user.email_verified_at && !verifyHidden && !inWorkspace && (
          <div className="verify-banner">
            <Alert tone="warning">
              <span className="row gap-3" style={{ alignItems: "center", flexWrap: "wrap" }}>
                <span>Please verify your e-mail address{verifySent ? " — a new link is on its way." : "."}</span>
                {!verifySent && (
                  <Button variant="ghost" loading={verifyBusy} onClick={async () => {
                    setVerifyBusy(true);
                    try { await api("/auth/verify/request", { method: "POST" }); setVerifySent(true); } catch { /* shown on retry */ } finally { setVerifyBusy(false); }
                  }}>Resend link</Button>
                )}
                <Button variant="ghost" onClick={() => { setVerifyHidden(true); try { sessionStorage.setItem("ags.verify.hide", "1"); } catch { /* ignore */ } }}>Later</Button>
              </span>
            </Alert>
          </div>
        )}
        {/* only the page area waits (rarely: chunks are preloaded); the rail and the top stay put */}
        <Suspense fallback={<div className="shell-wait" aria-busy="true" />}>
          <Outlet key={org?.org_id} />
        </Suspense>
      </div>
      <CommandPalette open={cmdk} onClose={closeCmdk} toggleTheme={toggleTheme} />
      <Assistant />
    </div>
  );
}

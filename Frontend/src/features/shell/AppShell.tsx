import { BarChart3, ClipboardList, CreditCard, FlaskConical, LogOut, Map, Moon, Settings, Shield, Sun, Users } from "lucide-react";
import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { Logo } from "@/design-system/components";
import { useAuth } from "@/lib/auth";
import "./shell.css";

const NAV = [
  { to: "/fields", label: "Fields", icon: Map },
  { to: "/operations", label: "Operations", icon: ClipboardList },
  { to: "/trials", label: "Trials", icon: FlaskConical },
  { to: "/analytics", label: "Analytics", icon: BarChart3 },
  { to: "/team", label: "Team", icon: Users },
  { to: "/billing", label: "Billing", icon: CreditCard },
];

export function AppShell() {
  const { me, org, switchOrg, logout } = useAuth();
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? "light");
  const toggleTheme = () => {
    const t = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem("ags.theme", t); } catch { /* ignore */ }
    setTheme(t);
  };
  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <div className="rail-logo"><Logo size={36} withText={false} /></div>
        <div className="rail-items">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className="rail-item" title={label}>
              <Icon size={22} strokeWidth={1.75} aria-hidden />
              <span className="rail-label">{label}</span>
            </NavLink>
          ))}
        </div>
        <div className="rail-items rail-bottom">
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
      <div className="shell-main">
        {me && me.memberships.length > 1 && (
          <div className="org-switch">
            <select className="select" value={org?.org_id} onChange={(e) => switchOrg(e.target.value)} aria-label="Organization">
              {me.memberships.map((m) => <option key={m.org_id} value={m.org_id}>{m.org_name} · {m.role}</option>)}
            </select>
          </div>
        )}
        <Outlet key={org?.org_id} />
      </div>
    </div>
  );
}

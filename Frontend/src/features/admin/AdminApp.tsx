import { Activity, ArrowLeft, Bug, Building2, CreditCard, FileText, Gauge, Receipt, ScrollText, Settings2, Tags, Users } from "lucide-react";
import { AccountsPage, ConsoleOverview } from "./ConsolePages";
import { useAuth } from "@/lib/auth";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { Logo } from "@/design-system/components";
import { PlatformSettingsPage } from "./PlatformSettings";
import { AuditPage, ErrorsPage, InvoicesPage, OverviewPage, PaymentsPage, PlansPage, SubscriptionsPage, UsagePage, UsersPage } from "./AdminPages";
import "./admin.css";

// support staff see the first group only (no money, no platform settings)
const NAV: { group?: string; to: string; label: string; icon: typeof Gauge; staff?: boolean }[] = [
  { to: "overview", label: "Overview", icon: Gauge, staff: true },
  { to: "accounts", label: "Accounts", icon: Building2, staff: true },
  { to: "users", label: "Users", icon: Users },
  { group: "Money", to: "plans", label: "Plans and prices", icon: Tags },
  { to: "subscriptions", label: "Subscriptions", icon: CreditCard },
  { to: "invoices", label: "Invoices", icon: FileText },
  { to: "payments", label: "Payments and refunds", icon: Receipt },
  { group: "Platform", to: "usage", label: "Usage", icon: Activity },
  { to: "metrics", label: "Platform figures", icon: Gauge },
  { to: "settings", label: "Settings and keys", icon: Settings2 },
  { to: "audit", label: "Audit log", icon: ScrollText },
  { to: "errors", label: "Errors", icon: Bug },
];

export default function AdminApp() {
  const { me } = useAuth();
  const owner = !!me?.user.is_superadmin;
  const nav = NAV.filter((n) => owner || n.staff);
  return (
    <div className="admin">
      <aside className="admin-nav">
        <div className="row" style={{ padding: "4px 8px 16px" }}><Logo size={28} /><span className="admin-role">{owner ? "Owner" : "Support"}</span></div>
        {nav.map(({ to, label, icon: Icon, group }) => (
          <span key={to} className="admin-navitem">{group && <small className="admin-group">{group}</small>}<NavLink to={to} className="admin-link"><Icon size={17} />{label}</NavLink></span>
        ))}
        <NavLink to="/fields" className="admin-link" style={{ marginTop: "auto" }}><ArrowLeft size={17} />Back to workspace</NavLink>
      </aside>
      <main className="admin-main">
        <Routes>
          <Route index element={<Navigate to="overview" replace />} />
          <Route path="overview" element={<ConsoleOverview />} />
          <Route path="accounts" element={<AccountsPage />} />
          <Route path="organizations" element={<Navigate to="../accounts" replace />} />
          <Route path="metrics" element={<OverviewPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="plans" element={<PlansPage />} />
          <Route path="subscriptions" element={<SubscriptionsPage />} />
          <Route path="invoices" element={<InvoicesPage />} />
          <Route path="payments" element={<PaymentsPage />} />
          <Route path="usage" element={<UsagePage />} />
          <Route path="settings" element={<PlatformSettingsPage />} />
          <Route path="audit" element={<AuditPage />} />
          <Route path="errors" element={<ErrorsPage />} />
        </Routes>
      </main>
    </div>
  );
}

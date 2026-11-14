import { Activity, ArrowLeft, Bug, Building2, CreditCard, FileText, Gauge, Receipt, ScrollText, Settings2, Tags, Users } from "lucide-react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { Logo } from "@/design-system/components";
import { AuditPage, ErrorsPage, InvoicesPage, OrgsPage, OverviewPage, PaymentsPage, PlansPage, PlatformSettingsPage, SubscriptionsPage, UsagePage, UsersPage } from "./AdminPages";
import "./admin.css";

const NAV = [
  { to: "overview", label: "Overview", icon: Gauge },
  { to: "users", label: "Users", icon: Users },
  { to: "organizations", label: "Organizations", icon: Building2 },
  { to: "plans", label: "Plans & pricing", icon: Tags },
  { to: "subscriptions", label: "Subscriptions", icon: CreditCard },
  { to: "invoices", label: "Invoices", icon: FileText },
  { to: "payments", label: "Payments & refunds", icon: Receipt },
  { to: "usage", label: "Usage analytics", icon: Activity },
  { to: "settings", label: "Platform settings", icon: Settings2 },
  { to: "audit", label: "Audit log", icon: ScrollText },
  { to: "errors", label: "Errors", icon: Bug },
];

export default function AdminApp() {
  return (
    <div className="admin">
      <aside className="admin-nav">
        <div className="row" style={{ padding: "4px 8px 16px" }}><Logo size={28} light /><span className="badge badge-lime">Owner</span></div>
        {NAV.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} className="admin-link"><Icon size={17} />{label}</NavLink>)}
        <NavLink to="/fields" className="admin-link" style={{ marginTop: "auto" }}><ArrowLeft size={17} />Back to workspace</NavLink>
      </aside>
      <main className="admin-main">
        <Routes>
          <Route index element={<Navigate to="overview" replace />} />
          <Route path="overview" element={<OverviewPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="organizations" element={<OrgsPage />} />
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

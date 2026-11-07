import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Spinner } from "./design-system/components";
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage } from "./features/auth/AuthPages";
import { AppShell } from "./features/shell/AppShell";
import { AssistantPage } from "./features/assistant/Assistant";
import { useAuth } from "./lib/auth";

const FieldsWorkspace = lazy(() => import("./features/fields/FieldsWorkspace"));
const OperationsPage = lazy(() => import("./features/operations/OperationsPage"));
const TrialsPage = lazy(() => import("./features/trials/TrialsPage"));
const AnalyticsPage = lazy(() => import("./features/analytics/AnalyticsPage"));
const BillingPage = lazy(() => import("./features/billing/BillingPage"));
const TeamPage = lazy(() => import("./features/team/TeamPage"));
const SettingsPage = lazy(() => import("./features/settings/SettingsPage"));
const IntegrationsPage = lazy(() => import("./features/integrations/IntegrationsPage"));
const AdminApp = lazy(() => import("./features/admin/AdminApp"));

function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Spinner label="Loading AgroSyntra…" />;
  if (!me) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return <>{children}</>;
}

function RequireOwner({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  if (!me?.user.is_superadmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/admin/*" element={<RequireAuth><RequireOwner><AdminApp /></RequireOwner></RequireAuth>} />
        <Route element={<RequireAuth><AppShell /></RequireAuth>}>
          <Route index element={<Navigate to="/fields" replace />} />
          <Route path="/fields" element={<FieldsWorkspace />} />
          <Route path="/fields/:fieldId" element={<FieldsWorkspace />} />
          <Route path="/fleet" element={<FieldsWorkspace />} />
          <Route path="/fleet/:assetId" element={<FieldsWorkspace />} />
          <Route path="/operations" element={<OperationsPage />} />
          <Route path="/trials" element={<TrialsPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/assistant" element={<AssistantPage />} />
          <Route path="/billing" element={<BillingPage />} />
          <Route path="/team" element={<TeamPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/integrations" element={<IntegrationsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

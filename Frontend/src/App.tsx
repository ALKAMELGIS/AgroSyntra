import { toSite } from "@/lib/site";
import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Spinner } from "./design-system/components";
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage } from "./features/auth/AuthPages";
import { AppShell } from "./features/shell/AppShell";
import { justSignedOut, useAuth } from "./lib/auth";
import { pages } from "./lib/pages";

const AssistantPage = lazy(() => import("./features/assistant/Assistant").then((m) => ({ default: m.AssistantPage })));
const HomePage = lazy(pages.home);
const FieldsWorkspace = lazy(pages.fields);
const OperationsPage = lazy(pages.operations);
const TrialsPage = lazy(pages.trials);
const AnalyticsPage = lazy(pages.analytics);
const LocationsPage = lazy(pages.locations);
const GuidePage = lazy(pages.guide);
const BillingPage = lazy(pages.billing);
const TeamPage = lazy(pages.team);
const SettingsPage = lazy(pages.settings);
const IntegrationsPage = lazy(pages.integrations);
const RotationPage = lazy(pages.rotation);
const PlanningPage = lazy(pages.planning);
const ManagePage = lazy(pages.manage);
const AdminApp = lazy(pages.admin);
const WelcomePage = lazy(() => import("./features/auth/WelcomePage").then((m) => ({ default: m.WelcomePage })));

function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Spinner label="Loading AgroSyntra…" />;
  if (!me) return justSignedOut() ? <Navigate to="/" replace /> : <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return <>{children}</>;
}

function RequireOwner({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  if (!me?.user.is_superadmin && me?.user.platform_role !== "support") return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

/** The app has no landing page of its own: "/" is the public site. */
function SiteRedirect() {
  useEffect(() => { toSite(); }, []);
  return null;
}

export function App() {
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        {/* the front door: open to everyone, never redirected to /login */}
        <Route path="/" element={<SiteRedirect />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/welcome" element={<RequireAuth><WelcomePage /></RequireAuth>} />
        <Route path="/admin/*" element={<RequireAuth><RequireOwner><AdminApp /></RequireOwner></RequireAuth>} />
        <Route element={<RequireAuth><AppShell /></RequireAuth>}>
          <Route path="/dashboard" element={<HomePage />} />
          <Route path="/home" element={<Navigate to="/dashboard" replace />} />
          <Route path="/fields" element={<FieldsWorkspace />} />
          <Route path="/planning/*" element={<PlanningPage />} />
          <Route path="/rotation/*" element={<RotationPage />} />
          <Route path="/manage/*" element={<ManagePage />} />
          <Route path="/fields/:fieldId" element={<FieldsWorkspace />} />
          <Route path="/fleet" element={<FieldsWorkspace />} />
          <Route path="/fleet/:assetId" element={<FieldsWorkspace />} />
          <Route path="/operations" element={<OperationsPage />} />
          <Route path="/trials" element={<TrialsPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/locations" element={<LocationsPage />} />
          <Route path="/guide" element={<GuidePage />} />
          <Route path="/assistant/*" element={<AssistantPage />} />
          <Route path="/billing" element={<BillingPage />} />
          <Route path="/team" element={<TeamPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/integrations" element={<IntegrationsPage />} />
          <Route path="/sensors" element={<FieldsWorkspace />} />
          <Route path="/models" element={<FieldsWorkspace />} />
          <Route path="/greenhouses" element={<FieldsWorkspace />} />
          <Route path="/greenhouses/:ghId" element={<FieldsWorkspace />} />
        </Route>
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Suspense>
  );
}

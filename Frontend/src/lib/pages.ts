// Page code is split per screen. Every chunk is fetched in the background right after sign-in (and on hover of its
// menu item), and navigation runs as a React transition: the current page stays on screen until the next one is ready,
// so moving between pages never blanks the window.
export const pages = {
  home: () => import("../features/home/HomePage"),
  fields: () => import("../features/fields/FieldsWorkspace"),
  operations: () => import("../features/operations/OperationsPage"),
  trials: () => import("../features/trials/TrialsPage"),
  analytics: () => import("../features/analytics/AnalyticsPage"),
  locations: () => import("../features/locations/LocationsPage"),
  guide: () => import("../features/guide/GuidePage"),
  billing: () => import("../features/billing/BillingPage"),
  team: () => import("../features/team/TeamPage"),
  settings: () => import("../features/settings/SettingsPage"),
  integrations: () => import("../features/integrations/IntegrationsPage"),
  rotation: () => import("../features/fields/RotationPage"),
  planning: () => import("../features/planning/PlanningPage"),
  manage: () => import("../features/fields/ManagePage"),
  admin: () => import("../features/admin/AdminApp"),
};
const once = new Map<string, Promise<unknown>>();
export function preloadPage(key: keyof typeof pages | string): void {
  const k = key.replace(/^\//, "").split("/")[0] as keyof typeof pages;
  if (!pages[k] || once.has(k)) return;
  once.set(k, pages[k]().catch(() => { once.delete(k); }));
}
export function preloadAllPages(): void {
  const go = () => Object.keys(pages).forEach((k) => preloadPage(k));
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(go, { timeout: 2500 }); else setTimeout(go, 1200);
}

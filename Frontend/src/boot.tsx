import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { useEffect } from "react";
import { BrowserRouter, MemoryRouter, useNavigate } from "react-router-dom";
import { App } from "./App";
import { ToastProvider } from "./design-system/components";
import { ErrorBoundary } from "./design-system/ErrorBoundary";
import { AuthProvider } from "./lib/auth";
import { installErrorReporting } from "./lib/errorReport";
import { initI18n } from "./lib/i18n";

installErrorReporting();
initI18n();

try {
  const t = localStorage.getItem("ags.theme");
  if (t) document.documentElement.dataset.theme = t;
} catch { /* storage unavailable */ }

// offline: app shell + basemap tiles cached by the service worker (production builds only — Vite dev serves modules live)
if (import.meta.env.PROD && import.meta.env.BASE_URL === "/" && "serviceWorker" in navigator && !(window as { __AGS_DEMO__?: boolean }).__AGS_DEMO__) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => { /* unsupported / blocked */ }); });
}

// the demo keeps its routes in memory: it runs inside an iframe, at any path, and never touches the address bar
/** Hands the router to the demo tour driver (demo mode only). */
function DemoBridge() {
  const nav = useNavigate();
  useEffect(() => { void import("./demo/tour").then((m) => m.registerNavigate((to) => nav(to))); }, [nav]);
  return null;
}
const isDemo = Boolean((window as { __AGS_DEMO__?: boolean }).__AGS_DEMO__);
const Router = (window as { __AGS_DEMO__?: boolean }).__AGS_DEMO__ ? MemoryRouter : BrowserRouter;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Router {...(isDemo ? { initialEntries: ["/fields"] } : { basename: import.meta.env.BASE_URL.replace(/\/$/, "") || undefined })}>
      {isDemo && <DemoBridge />}
      <AuthProvider>
        <ToastProvider>
          <ErrorBoundary><App /></ErrorBoundary>
        </ToastProvider>
      </AuthProvider>
    </Router>
  </StrictMode>,
);

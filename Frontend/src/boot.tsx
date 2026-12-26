import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { useEffect } from "react";
import { BrowserRouter, MemoryRouter, useNavigate } from "react-router-dom";
import { App } from "./App";
import { ToastProvider } from "./design-system/components";
import { ErrorBoundary, reloadIfStale } from "./design-system/ErrorBoundary";
import { AuthProvider } from "./lib/auth";
import { installErrorReporting } from "./lib/errorReport";
import { i18nReady, initI18n } from "./lib/i18n";

// a lazy page whose file was replaced by an update: reload once instead of failing
window.addEventListener("vite:preloadError", (e) => { if (reloadIfStale(String((e as Event & { payload?: Error }).payload?.message ?? "dynamically imported module"))) e.preventDefault(); });

installErrorReporting();

// one theme for the landing, the sign-in page and the app: dark unless the person chose light. The landing passes its
// theme and language in the link (?theme=, ?lang=), so they hold even when the site and the app are on different addresses.
{
  const q = new URLSearchParams(location.search);
  const qt = q.get("theme"), ql = q.get("lang");
  let t = "dark";
  try {
    if (qt === "dark" || qt === "light") localStorage.setItem("ags.theme", qt);
    if (ql === "ar" || ql === "en") localStorage.setItem("ags.lang", ql);
    t = localStorage.getItem("ags.theme") || "dark";
  } catch { t = qt === "light" ? "light" : "dark"; }
  document.documentElement.dataset.theme = t;
  if (qt || ql) { q.delete("theme"); q.delete("lang"); history.replaceState(history.state, "", location.pathname + (q.toString() ? `?${q}` : "") + location.hash); }
}
initI18n();

// offline: app shell + basemap tiles cached by the service worker (production builds only — Vite dev serves modules live)
if ((process.env.NODE_ENV === "production") && process.env.AGS_BASE_URL === "/" && "serviceWorker" in navigator && !(window as { __AGS_DEMO__?: boolean }).__AGS_DEMO__) {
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

// Arabic: render once its dictionary is in, so the first paint is already translated (English renders at once)
void i18nReady().then(() => createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Router {...(isDemo ? { initialEntries: ["/fields"] } : { basename: process.env.AGS_BASE_URL.replace(/\/$/, "") || undefined })}>
      {isDemo && <DemoBridge />}
      <AuthProvider>
        <ToastProvider>
          <ErrorBoundary><App /></ErrorBoundary>
        </ToastProvider>
      </AuthProvider>
    </Router>
  </StrictMode>,
));


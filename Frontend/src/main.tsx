import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "./design-system/base.css";
import "./design-system/rtl.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { ToastProvider } from "./design-system/components";
import { AuthProvider } from "./lib/auth";
import { initI18n } from "./lib/i18n";

initI18n();

try {
  const t = localStorage.getItem("ags.theme");
  if (t) document.documentElement.dataset.theme = t;
} catch { /* storage unavailable */ }

// offline: app shell + basemap tiles cached by the service worker (production builds only — Vite dev serves modules live)
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => { /* unsupported / blocked */ }); });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);

import "@fontsource/ibm-plex-sans/300.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/noto-sans-arabic/300.css";
import "@fontsource/noto-sans-arabic/400.css";
import "@fontsource/noto-sans-arabic/500.css";
import "@fontsource/noto-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "./tokens.css";
import "./home.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Home } from "./Home";
import { LEGAL_PATHS, Legal } from "./legal/Legal";

// the site can be served under a path (/site/ beside the app on the online link): its pages are found below it
const base = import.meta.env.BASE_URL.replace(/\/$/, "");
const path = window.location.pathname.startsWith(base) ? window.location.pathname.slice(base.length) : window.location.pathname;
// the home opens at its top and stays there: no restored scroll position sliding the page down on load or reload
// (a link to a section, #pricing, still goes there)
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
if (!window.location.hash) window.scrollTo(0, 0);
const legal = LEGAL_PATHS[path.replace(/\/+$/, "")];
createRoot(document.getElementById("root")!).render(<StrictMode>{legal ? <Legal id={legal} /> : <Home />}</StrictMode>);

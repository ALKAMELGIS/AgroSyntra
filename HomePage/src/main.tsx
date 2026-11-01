import "@fontsource/ibm-plex-sans-arabic/300.css";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "@fontsource/instrument-serif/400-italic.css";
import "./tokens.css";
import "./home.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Home } from "./Home";

createRoot(document.getElementById("root")!).render(<StrictMode><Home /></StrictMode>);

import "@fontsource-variable/inter";
import "@fontsource-variable/plus-jakarta-sans";
import "./tokens.css";
import "./home.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Home } from "./Home";

createRoot(document.getElementById("root")!).render(<StrictMode><Home /></StrictMode>);

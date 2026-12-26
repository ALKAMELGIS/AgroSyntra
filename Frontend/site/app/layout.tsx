import "@fontsource/ibm-plex-sans/300.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/noto-sans-arabic/300.css";
import "@fontsource/noto-sans-arabic/400.css";
import "@fontsource/noto-sans-arabic/500.css";
import "@fontsource/noto-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@/tokens.css";
import "@/home.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

const base = process.env.AGS_BASE_URL;
const site = process.env.AGS_SITE_ORIGIN;

export const metadata: Metadata = {
  ...(site ? { metadataBase: new URL(site) } : {}),
  title: "AgroSyntra — Precision agriculture platform",
  description: "AgroSyntra — satellite crop monitoring, productivity zones, variable-rate prescriptions and soil sampling for Web, Android and iOS.",
  icons: { icon: [{ url: `${base}favicon.ico`, sizes: "48x48" }, { url: `${base}favicon.svg`, type: "image/svg+xml" }], apple: `${base}brand/apple-touch-icon.png` },
  openGraph: { type: "website", siteName: "AgroSyntra", title: "AgroSyntra — Precision agriculture platform",
    description: "Satellite crop monitoring, productivity zones, variable-rate prescriptions and soil sampling." },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#EFEEEA" };

// Before the first paint: the visitor's theme, and — when their language is not English, the language the page is
// prerendered in — the page stays hidden until the browser has switched it (no English flash for an Arabic reader).
const HEAD = `(function(){var d=document.documentElement;try{d.dataset.theme=localStorage.getItem("ags.theme")||"dark"}catch(e){d.dataset.theme="dark"}
var l;try{l=localStorage.getItem("ags.lang")}catch(e){}if(!l){var n=(navigator.language||"en").slice(0,2);l=(n==="ar"||n==="fr"||n==="sr"||n==="hr"||n==="bs")?n:"en"}
if(l!=="en"){d.classList.add("ags-pending");setTimeout(function(){d.classList.remove("ags-pending")},4000)}})()`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: HEAD }} />
        <style>{"html.ags-pending body{visibility:hidden}"}</style>
      </head>
      <body>{children}</body>
    </html>
  );
}

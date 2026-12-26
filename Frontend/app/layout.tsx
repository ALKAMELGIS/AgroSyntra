import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/700.css";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@/design-system/base.css";
import "@/design-system/rtl.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

const base = process.env.AGS_BASE_URL;

export const metadata: Metadata = {
  title: "AgroSyntra",
  icons: { icon: [{ url: `${base}favicon.ico`, sizes: "48x48" }, { url: `${base}favicon.svg`, type: "image/svg+xml" }], apple: `${base}brand/apple-touch-icon.png` },
  manifest: `${base}manifest.webmanifest`,
  appleWebApp: { capable: true, title: "AgroSyntra" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#0F4A36" };

// the theme is set before the first paint (dark unless the person chose light), so the page never flashes
const THEME = `try{var q=new URLSearchParams(location.search).get("theme");document.documentElement.dataset.theme=(q==="light"||q==="dark")?q:(localStorage.getItem("ags.theme")||"dark")}catch(e){document.documentElement.dataset.theme="dark"}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME }} /></head>
      <body>{children}</body>
    </html>
  );
}

import { useCallback, useEffect, useState } from "react";

const EVT = "ags:theme";

/** Light / dark theme shared by every toggle (top bar icon, account menu, command palette). */
export function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "light");
  useEffect(() => {
    const h = () => setTheme(document.documentElement.dataset.theme ?? "light");
    window.addEventListener(EVT, h);
    return () => window.removeEventListener(EVT, h);
  }, []);
  const toggle = useCallback(() => {
    const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem("ags.theme", t); } catch { /* private mode */ }
    window.dispatchEvent(new Event(EVT));
  }, []);
  return [theme, toggle];
}

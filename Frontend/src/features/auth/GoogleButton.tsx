import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { getLang } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

type Gis = { accounts: { id: { initialize: (o: object) => void; renderButton: (el: HTMLElement, o: object) => void } } };

let providers: Promise<{ google_client_id: string; signup_enabled: boolean }> | null = null;
let script: Promise<void> | null = null;
function loadGis(): Promise<void> {
  script ??= new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.onload = () => ok(); s.onerror = () => { script = null; fail(new Error("Google could not be reached")); };
    document.head.appendChild(s);
  });
  return script;
}

/** "Continue with Google": shown only when the platform owner has set a Google client ID (Admin → Settings), and
 *  followed by an "or" line. Google's own button (its rules require it); the ID token goes to /auth/google. */
export function GoogleButton({ onCredential, label = "continue_with", divider = true }: { onCredential: (credential: string) => void; label?: "signin_with" | "signup_with" | "continue_with"; divider?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [clientId, setClientId] = useState("");
  const [theme] = useTheme();
  const cb = useRef(onCredential);
  cb.current = onCredential;
  useEffect(() => {
    providers ??= api<{ google_client_id: string; signup_enabled: boolean }>("/auth/providers").catch(() => ({ google_client_id: "", signup_enabled: true }));
    void providers.then((p) => setClientId(p.google_client_id || ""));
  }, []);
  useEffect(() => {
    if (!clientId || !box.current) return;
    let live = true;
    loadGis().then(() => {
      const g = (window as unknown as { google?: Gis }).google;
      if (!live || !g || !box.current) return;
      g.accounts.id.initialize({ client_id: clientId, callback: (r: { credential: string }) => cb.current(r.credential), ux_mode: "popup" });
      box.current.innerHTML = "";
      g.accounts.id.renderButton(box.current, { type: "standard", shape: "pill", size: "large", text: label, theme: theme === "dark" ? "filled_black" : "outline", width: Math.min(400, box.current.clientWidth || 360), locale: getLang() });
    }).catch(() => { /* no Google: the e-mail form stays */ });
    return () => { live = false; };
  }, [clientId, theme, label]);
  if (!clientId) return null;
  return (
    <>
      <div ref={box} className="auth-google" />
      {divider && <div className="auth-or"><span>{getLang() === "ar" ? "أو" : "or"}</span></div>}
    </>
  );
}

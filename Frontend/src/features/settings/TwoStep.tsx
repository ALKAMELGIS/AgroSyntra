import qrcode from "qrcode-generator";
import { ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { Alert, Button, Input, useToast } from "@/design-system/components";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/hooks";

/** Two-step sign-in with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…):
 *  scan the code, type the 6 digits it shows, done. Turning it off asks for a current code too. */
export function TwoStep() {
  const { me, reload } = useAuth();
  const toast = useToast();
  const on = !!me?.user.two_factor;
  const [setup, setSetup] = useState<{ secret: string; otpauth_url: string } | null>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const svg = useMemo(() => {
    if (!setup) return "";
    const q = qrcode(0, "M");
    q.addData(setup.otpauth_url);
    q.make();
    return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [setup]);
  const go = async (f: () => Promise<unknown>, done: string) => {
    setBusy(true); setErr("");
    try { await f(); toast(done); setSetup(null); setCode(""); await reload(); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <section className="card col gap-3 twostep">
      <div className="row between"><h3><ShieldCheck size={17} aria-hidden /> Two-step sign-in</h3><span className={on ? "twostep-on" : "subtle"}>{on ? "On" : "Off"}</span></div>
      <p className="subtle" style={{ margin: 0 }}>{on ? "Signing in asks for your password and a code from your authenticator app." : "After your password, ask for a 6-digit code from an authenticator app on your phone. Recommended for owners and admins."}</p>
      {err && <Alert tone="error">{err}</Alert>}
      {!on && !setup && <Button onClick={() => void api<{ secret: string; otpauth_url: string }>("/auth/2fa/setup", { method: "POST" }).then(setSetup, (e) => setErr(errorMessage(e)))}>Turn on</Button>}
      {!on && setup && (
        <div className="twostep-setup">
          <div className="twostep-qr" aria-label="QR code to scan with the authenticator app" dangerouslySetInnerHTML={{ __html: svg }} />
          <div className="col gap-3">
            <p style={{ margin: 0 }}>1. Scan this with the authenticator app, or type the key:</p>
            <code className="twostep-key" dir="ltr">{setup.secret.replace(/(.{4})/g, "$1 ").trim()}</code>
            <p style={{ margin: 0 }}>2. Type the 6 digits it shows:</p>
            <div className="row gap-2"><Input inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={7} value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))} aria-label="6-digit code" />
              <Button variant="primary" loading={busy} disabled={code.length !== 6} onClick={() => void go(() => api("/auth/2fa/enable", { body: { secret: setup.secret, code } }), "Two-step sign-in is on")}>Confirm</Button></div>
          </div>
        </div>
      )}
      {on && (
        <div className="row gap-2"><Input inputMode="numeric" dir="ltr" maxLength={7} placeholder="Current 6-digit code" value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))} aria-label="Current code" />
          <Button loading={busy} disabled={code.length !== 6} onClick={() => void go(() => api("/auth/2fa/disable", { body: { code } }), "Two-step sign-in is off")}>Turn off</Button></div>
      )}
    </section>
  );
}

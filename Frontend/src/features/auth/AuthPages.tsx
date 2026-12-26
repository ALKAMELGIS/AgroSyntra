import { HAS_SITE, SITE_URL } from "@/lib/site";
import { ArrowLeft, Globe, Moon, Sun } from "lucide-react";
import { getLang, setLang } from "@/lib/i18n";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "@/lib/api";
import { Alert, Button, Field, Input, Logo } from "@/design-system/components";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import { fullWidth, startBloom } from "../../../site/src/motion/bloomMotion";
import { errorMessage } from "@/lib/hooks";
import { ApiError } from "@/lib/api";
import { OAUTH_ERRORS, SocialSignIn } from "./SocialSignIn";
import "./auth.css";

// the public site's first picture and line, so signing in reads as the next page of the landing
const HERO: Record<string, [string, string]> = { en: ["See what grows", "before it shows."], ar: ["ترى ما ينمو", "قبل أن يظهر."] };
const TRIAL_HERO: Record<string, [string, string]> = { en: ["Start free for 14 days", "no card needed."], ar: ["ابدأ مجاناً لمدة 14 يوماً", "دون بطاقة دفع."] };

/** The flowering branch, alive: its flowers grow, sway and shed petals that fall behind the card (as on the landing). */
function Bloom({ dark }: { dark: boolean }) {
  const flowers = useRef<HTMLCanvasElement>(null), petals = useRef<HTMLCanvasElement>(null);
  const [live, setLive] = useState(false);
  // the landing's own pictures: the branch photographed on its night in the dark theme, cut out on paper in the light one;
  // below the app's base path, so they load wherever the app is served (/, /app/, GitHub Pages)
  const dir = `${process.env.AGS_BASE_URL}auth/`, v = dark ? "bloom" : "bloom-l";
  useEffect(() => {
    if (!flowers.current) return;
    setLive(false);
    return startBloom(flowers.current, { bare: `${dir}${v}-bare.webp`, atlas: `${dir}${v}-flowers.webp`, meta: `${dir}bloom-flowers.json` },
      { fit: fullWidth, petals: petals.current, mirrored: () => document.documentElement.dir === "rtl", onReady: () => setLive(true) });
  }, [dir, v]);
  return (
    <>
      <canvas ref={petals} className="auth-petals" />
      <div className={`auth-photo${live ? " live" : ""}`} style={{ backgroundImage: `url(${dir}${v}.webp)` }}><canvas ref={flowers} className="auth-flowers" /></div>
    </>
  );
}

/** Back from Google / GitHub (?oauth=<one-time code> or ?oauth_error=<reason>): sign in with the code, or say why not.
 *  The code leaves the address bar at once, so it is never bookmarked or shared. */
function useOAuthReturn(setErr: (m: string) => void, done: () => void) {
  const [params, setParams] = useSearchParams();
  const { loginWithOAuthCode } = useAuth();
  const ran = useRef(false);
  useEffect(() => {
    const code = params.get("oauth"), fail = params.get("oauth_error");
    if ((!code && !fail) || ran.current) return;
    ran.current = true;
    setParams((q) => { q.delete("oauth"); q.delete("oauth_error"); return q; }, { replace: true });
    if (fail) { setErr(OAUTH_ERRORS[fail] ?? OAUTH_ERRORS.sign_in_refused); return; }
    loginWithOAuthCode(code!).then(done, (e) => setErr(errorMessage(e)));
  }, [params, setParams, loginWithOAuthCode, setErr, done]);
}

function Frame({ title, subtitle, children, hero = HERO }: { title: string; subtitle: string; children: ReactNode; hero?: Record<string, [string, string]> }) {
  const [theme, toggleTheme] = useTheme();
  const ar = getLang() === "ar";
  const [l1, l2] = hero[ar ? "ar" : "en"];
  return (
    <div className="auth">
      <main className="auth-panel">
        <div className="auth-top">
          <a href={SITE_URL} className="auth-logo" aria-label="AgroSyntra — home"><Logo size={30} /></a>
          <div className="auth-tools">
            <button type="button" className="auth-ic" data-no-i18n aria-label={ar ? "English" : "العربية"} title={ar ? "English" : "العربية"} onClick={() => setLang(ar ? "en" : "ar")}><Globe size={16} /></button>
            <button type="button" className="auth-ic" aria-label={theme === "dark" ? "Light theme" : "Dark theme"} title={theme === "dark" ? "Light theme" : "Dark theme"} onClick={toggleTheme}>{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}</button>
          </div>
        </div>
        <div className="auth-card">
          <h2>{title}</h2>
          <p className="muted">{subtitle}</p>
          {children}
        </div>
        <p className="auth-foot subtle">© {new Date().getFullYear()} AgroSyntra</p>
      </main>
      <aside className="auth-hero" aria-hidden>
        <Bloom dark={theme === "dark"} />
        <div className="auth-hero-copy">
          <h1>{l1}<span>{l2}</span></h1>
        </div>
      </aside>
    </div>
  );
}

export function LoginPage() {
  const { login, me } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as { state?: { from?: string } };
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState<string | null>(null); // asked for when the account has two-step sign-in
  const { loginWithGoogle } = useAuth();
  useOAuthReturn(setErr, () => nav(loc.state?.from ?? "/dashboard", { replace: true }));
  // signed in already: straight to the dashboard (or the page that asked for a sign-in)
  if (me) return <Navigate to={loc.state?.from ?? "/dashboard"} replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try { await login(email.trim(), password, remember, otp ?? undefined); nav(loc.state?.from ?? "/dashboard", { replace: true }); }
    catch (e) {
      if (e instanceof ApiError && e.code === "two_factor_required" && otp === null) setOtp("");
      else setErr(errorMessage(e));
    }
    finally { setBusy(false); }
  };
  const google = async (credential: string) => {
    setErr("");
    try { await loginWithGoogle(credential); nav(loc.state?.from ?? "/dashboard", { replace: true }); } catch (e) { setErr(errorMessage(e)); }
  };
  return (
    <Frame title="Sign in" subtitle="To your AgroSyntra workspace">
      <form className="col gap-4" onSubmit={submit}>
        {err && <Alert tone="error">{err}</Alert>}
        {otp === null && <SocialSignIn onGoogleCredential={google} onError={setErr} />}
        <Field label="Email"><Input type="email" autoComplete="username" inputMode="email" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" dir="ltr" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {otp !== null && (
          <Field label="Code from your authenticator app" hint="6 digits; it changes every 30 seconds">
            <Input autoFocus inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={7} required value={otp} onChange={(e) => setOtp(e.target.value.replace(/[^0-9 ]/g, ""))} />
          </Field>
        )}
        <div className="auth-opts">
          <label className="auth-remember"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /><span>Remember me</span></label>
          <Link to="/forgot-password">Forgot password?</Link>
        </div>
        <Button variant="primary" size="lg" loading={busy} type="submit">Login</Button>
        <p className="muted" style={{ textAlign: "center", margin: 0 }}>New to AgroSyntra? <Link to="/register">Create a free account</Link></p>
        {HAS_SITE && <p style={{ textAlign: "center", margin: 0 }}><a href={SITE_URL} className="auth-home"><ArrowLeft size={15} className="auth-flip" aria-hidden />Back to home</a></p>}
      </form>
    </Frame>
  );
}

export function RegisterPage() {
  const { register, loginWithGoogle, me } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ full_name: "", email: "", password: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const fresh = useRef(false); // just created here: the first steps come next, not the dashboard
  useOAuthReturn(setErr, () => { fresh.current = true; nav("/welcome", { replace: true }); });
  if (me) return <Navigate to={fresh.current ? "/welcome" : "/dashboard"} replace />;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  // the farm is named in the first step after this (/welcome), so this page asks only who you are
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.password.length < 10) { setErr("Password must be at least 10 characters"); return; }
    setBusy(true); setErr("");
    fresh.current = true;
    try { await register({ ...f, email: f.email.trim() }); nav("/welcome", { replace: true }); }
    catch (e) { fresh.current = false; setErr(errorMessage(e)); }
    finally { setBusy(false); }
  };
  const google = async (credential: string) => {
    setErr("");
    fresh.current = true;
    try { await loginWithGoogle(credential); nav("/welcome", { replace: true }); } catch (e) { setErr(errorMessage(e)); }
  };
  return (
    <Frame title="Create your account" subtitle="Every tool open for 14 days. No card needed." hero={TRIAL_HERO}>
      <form className="col gap-4" onSubmit={submit}>
        {err && <Alert tone="error">{err}</Alert>}
        <SocialSignIn onGoogleCredential={google} onError={setErr} />
        <Field label="Your name"><Input autoComplete="name" value={f.full_name} onChange={set("full_name")} /></Field>
        <Field label="Work email"><Input type="email" autoComplete="email" inputMode="email" dir="ltr" required value={f.email} onChange={set("email")} /></Field>
        <Field label="Password" hint="At least 10 characters"><Input type="password" autoComplete="new-password" dir="ltr" required value={f.password} onChange={set("password")} /></Field>
        <Button variant="primary" size="lg" loading={busy} type="submit">Start free trial</Button>
        {HAS_SITE && (
          <p className="muted auth-legal" data-no-i18n>{getLang() === "ar"
            ? <>بإنشاء الحساب فإنك توافق على <a href={`${SITE_URL}terms`} target="_blank" rel="noopener">شروط الخدمة</a> و<a href={`${SITE_URL}privacy`} target="_blank" rel="noopener">سياسة الخصوصية</a>.</>
            : <>By creating an account you agree to the <a href={`${SITE_URL}terms`} target="_blank" rel="noopener">Terms of service</a> and the <a href={`${SITE_URL}privacy`} target="_blank" rel="noopener">Privacy policy</a>.</>}</p>
        )}
        <p className="muted" style={{ textAlign: "center", margin: 0 }}>Already have an account? <Link to="/login">Sign in</Link></p>
      </form>
    </Frame>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try { await api("/auth/password/forgot", { body: { email } }); setSent(true); }
    catch (e) { setErr(errorMessage(e)); }
    finally { setBusy(false); }
  };
  return (
    <Frame title="Reset your password" subtitle="We'll e-mail you a link to choose a new one">
      {sent ? (
        <div className="col gap-4">
          <Alert tone="success">{`If an account exists for ${email}, a reset link is on its way. Check your inbox.`}</Alert>
          <p className="muted" style={{ textAlign: "center" }}><Link to="/login">Back to sign in</Link></p>
        </div>
      ) : (
        <form className="col gap-4" onSubmit={submit}>
          {err && <Alert tone="error">{err}</Alert>}
          <Field label="Email"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Button variant="primary" size="lg" loading={busy} type="submit">Send reset link</Button>
          <p className="muted" style={{ textAlign: "center" }}><Link to="/login">Back to sign in</Link></p>
        </form>
      )}
    </Frame>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 10) { setErr("Password must be at least 10 characters"); return; }
    setBusy(true); setErr("");
    try { await api("/auth/password/reset", { body: { token, new_password: password } }); setDone(true); }
    catch (e) { setErr(errorMessage(e)); }
    finally { setBusy(false); }
  };
  if (!token) return <Navigate to="/forgot-password" replace />;
  return (
    <Frame title="Choose a new password" subtitle="At least 10 characters">
      {done ? (
        <Alert tone="success">Your password was changed. <Link to="/login">Sign in</Link> with your new password.</Alert>
      ) : (
        <form className="col gap-4" onSubmit={submit}>
          {err && <Alert tone="error">{err}</Alert>}
          <Field label="New password"><Input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Button variant="primary" size="lg" loading={busy} type="submit">Set new password</Button>
        </form>
      )}
    </Frame>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const { reload } = useAuth();
  const [state, setState] = useState<"pending" | "ok" | "error">("pending");
  useEffect(() => {
    if (!token) { setState("error"); return; }
    let cancelled = false;
    api("/auth/verify/confirm", { body: { token } })
      .then(() => { if (!cancelled) { setState("ok"); void reload(); } })
      .catch(() => { if (!cancelled) setState("error"); });
    return () => { cancelled = true; };
  }, [token, reload]);
  return (
    <Frame title="E-mail verification" subtitle="">
      {state === "pending" && <Alert tone="info">Confirming your e-mail…</Alert>}
      {state === "ok" && <Alert tone="success">Your e-mail is verified. <Link to="/dashboard">Continue to AgroSyntra</Link></Alert>}
      {state === "error" && <Alert tone="error">This link is invalid or has expired. You can request a new one from Settings.</Alert>}
    </Frame>
  );
}

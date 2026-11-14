import { HAS_SITE, SITE_URL } from "@/lib/site";
import { ArrowLeft } from "lucide-react";
import { getLang, setLang } from "@/lib/i18n";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "@/lib/api";
import { Alert, Button, Field, Input, Logo } from "@/design-system/components";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/hooks";
import "./auth.css";

function Scene() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let off: (() => void) | undefined;
    let alive = true;
    if (window.matchMedia("(max-width: 480px)").matches) return; // hidden on phones: don't download or run the 3D scene
    import("@/scene/treeScene").then(({ mountTree }) => {
      const dark = document.documentElement.dataset.theme === "dark";
      if (alive && ref.current) off = mountTree(ref.current, { theme: dark ? "dark" : "light", moon: false });
    });
    return () => { alive = false; off?.(); };
  }, []);
  return <div ref={ref} className="auth-scene" />;
}

function Frame({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="auth">
      <main className="auth-panel">
        <div className="auth-top">
          <a href={SITE_URL} className="auth-logo" aria-label="AgroSyntra — home"><Logo size={30} /></a>
          <button type="button" className="auth-lang" data-no-i18n onClick={() => setLang(getLang() === "ar" ? "en" : "ar")}>{getLang() === "ar" ? "English" : "العربية"}</button>
        </div>
        <div className="auth-card">
          <h2>{title}</h2>
          <p className="muted">{subtitle}</p>
          {children}
        </div>
        <p className="auth-foot subtle">© {new Date().getFullYear()} AgroSyntra</p>
      </main>
      <aside className="auth-hero" aria-hidden>
        <Scene />
        <div className="auth-hero-copy">
          <h1>Every field.<br /><span>Seen from space.</span></h1>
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
  // signed in already: straight to the dashboard (or the page that asked for a sign-in)
  if (me) return <Navigate to={loc.state?.from ?? "/dashboard"} replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try { await login(email.trim(), password, remember); nav(loc.state?.from ?? "/dashboard", { replace: true }); }
    catch (e) { setErr(errorMessage(e)); }
    finally { setBusy(false); }
  };
  return (
    <Frame title="Sign in" subtitle="To your AgroSyntra workspace">
      <form className="col gap-4" onSubmit={submit}>
        {err && <Alert tone="error">{err}</Alert>}
        <Field label="Email"><Input type="email" autoComplete="username" inputMode="email" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" dir="ltr" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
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
  const { register, me } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ full_name: "", email: "", password: "", org_name: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (me) return <Navigate to="/dashboard" replace />;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.password.length < 10) { setErr("Password must be at least 10 characters"); return; }
    setBusy(true); setErr("");
    try { await register(f); nav("/dashboard", { replace: true }); }
    catch (e) { setErr(errorMessage(e)); }
    finally { setBusy(false); }
  };
  return (
    <Frame title="Create your workspace" subtitle="Free to start">
      <form className="col gap-4" onSubmit={submit}>
        {err && <Alert tone="error">{err}</Alert>}
        <Field label="Your name"><Input autoComplete="name" value={f.full_name} onChange={set("full_name")} /></Field>
        <Field label="Farm or company name"><Input required minLength={2} value={f.org_name} onChange={set("org_name")} /></Field>
        <Field label="Email"><Input type="email" autoComplete="email" required value={f.email} onChange={set("email")} /></Field>
        <Field label="Password" hint="At least 10 characters"><Input type="password" autoComplete="new-password" required value={f.password} onChange={set("password")} /></Field>
        <Button variant="primary" size="lg" loading={busy} type="submit">Create account</Button>
        {HAS_SITE && (
          <p className="muted auth-legal" data-no-i18n>{getLang() === "ar"
            ? <>بإنشاء الحساب فإنك توافق على <a href={`${SITE_URL}terms`} target="_blank" rel="noopener">شروط الخدمة</a> و<a href={`${SITE_URL}privacy`} target="_blank" rel="noopener">سياسة الخصوصية</a>.</>
            : <>By creating an account you agree to the <a href={`${SITE_URL}terms`} target="_blank" rel="noopener">Terms of service</a> and the <a href={`${SITE_URL}privacy`} target="_blank" rel="noopener">Privacy policy</a>.</>}</p>
        )}
        <p className="muted" style={{ textAlign: "center" }}>Already have an account? <Link to="/login">Sign in</Link></p>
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

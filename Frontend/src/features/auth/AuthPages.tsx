import { getLang, setLang } from "@/lib/i18n";
import { Leaf, Satellite, Sprout } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { Alert, Button, Field, Input, Logo } from "@/design-system/components";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/hooks";
import "./auth.css";

function Frame({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-hero">
        <Logo size={34} light />
        <div className="auth-hero-copy">
          <h1>See every hectare.<br /><span>Decide with precision.</span></h1>
          <p>Satellite monitoring, productivity zones, variable-rate prescriptions and soil sampling — in one workspace for web, Android and iOS.</p>
          <ul>
            <li><Satellite size={16} /> Sentinel-2 NDVI · NDMI · NDWI every few days</li>
            <li><Sprout size={16} /> Productivity zones and task maps for any terminal</li>
            <li><Leaf size={16} /> Scouting notes and lab results synced from the field</li>
          </ul>
        </div>
        <div className="auth-orbit" aria-hidden><span /><span /><span /></div>
      </aside>
      <main className="auth-panel">
        <button type="button" className="auth-lang" data-no-i18n onClick={() => setLang(getLang() === "ar" ? "en" : "ar")}>{getLang() === "ar" ? "English" : "العربية"}</button>
        <div className="auth-card">
          <h2>{title}</h2>
          <p className="muted" style={{ marginBottom: 20 }}>{subtitle}</p>
          {children}
        </div>
      </main>
    </div>
  );
}

export function LoginPage() {
  const { login, me } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as { state?: { from?: string } };
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (me) return <Navigate to="/" replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try { await login(email, password); nav(loc.state?.from ?? "/", { replace: true }); }
    catch (e) { setErr(errorMessage(e)); }
    finally { setBusy(false); }
  };
  return (
    <Frame title="Welcome back" subtitle="Sign in to your AgroSyntra workspace">
      <form className="col gap-4" onSubmit={submit}>
        {err && <Alert tone="error">{err}</Alert>}
        <Field label="Email"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Button variant="primary" size="lg" loading={busy} type="submit">Sign in</Button>
        <p className="muted" style={{ textAlign: "center" }}>New to AgroSyntra? <Link to="/register">Create a free account</Link></p>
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
  if (me) return <Navigate to="/" replace />;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.password.length < 10) { setErr("Password must be at least 10 characters"); return; }
    setBusy(true); setErr("");
    try { await register(f); nav("/fields", { replace: true }); }
    catch (e) { setErr(errorMessage(e)); }
    finally { setBusy(false); }
  };
  return (
    <Frame title="Create your workspace" subtitle="Free plan · 5 fields · 20 analysis credits every month">
      <form className="col gap-4" onSubmit={submit}>
        {err && <Alert tone="error">{err}</Alert>}
        <Field label="Your name"><Input autoComplete="name" value={f.full_name} onChange={set("full_name")} /></Field>
        <Field label="Farm or company name"><Input required minLength={2} value={f.org_name} onChange={set("org_name")} /></Field>
        <Field label="Email"><Input type="email" autoComplete="email" required value={f.email} onChange={set("email")} /></Field>
        <Field label="Password" hint="At least 10 characters"><Input type="password" autoComplete="new-password" required value={f.password} onChange={set("password")} /></Field>
        <Button variant="primary" size="lg" loading={busy} type="submit">Create account</Button>
        <p className="muted" style={{ textAlign: "center" }}>Already have an account? <Link to="/login">Sign in</Link></p>
      </form>
    </Frame>
  );
}

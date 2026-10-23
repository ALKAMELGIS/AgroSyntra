import { X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "dark";

export function Button({ variant = "secondary", size, loading, icon, children, className = "", ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "lg"; loading?: boolean; icon?: ReactNode }) {
  const iconOnly = !children && icon;
  return (
    <button className={`btn btn-${variant} ${size ? `btn-${size}` : ""} ${iconOnly ? "btn-icon" : ""} ${className}`} disabled={loading || rest.disabled} {...rest}>
      {loading ? <span className="spinner" style={{ width: 14, height: 14 }} /> : icon}
      {children}
    </button>
  );
}

export function Field({ label, error, hint, children }: { label?: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <label style={{ display: "block" }}>
      {label && <span className="field-label">{label}</span>}
      {children}
      {error ? <div className="error-text">{error}</div> : hint ? <div className="subtle" style={{ marginTop: 4 }}>{hint}</div> : null}
    </label>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input className="input" {...props} />;
}

export function Select({ options, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[] }) {
  return (
    <select className="select" {...props}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Badge({ tone, children }: { tone?: "green" | "warn" | "danger" | "navy" | "lime"; children: ReactNode }) {
  return <span className={`badge ${tone ? `badge-${tone}` : ""}`}>{children}</span>;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" className="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}>{t.label}</button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => <button key={o.id} aria-pressed={o.id === value} onClick={() => onChange(o.id)}>{o.label}</button>)}
    </div>
  );
}

export function Modal({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="row between" style={{ marginBottom: 16 }}>
          <h2>{title}</h2>
          <Button variant="ghost" size="sm" icon={<X size={16} />} onClick={onClose} aria-label="Close" />
        </div>
        <div className="col gap-4">{children}</div>
        {footer && <div className="row" style={{ justifyContent: "flex-end", marginTop: 20, gap: 8 }}>{footer}</div>}
      </div>
    </div>
  );
}

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <h3 style={{ color: "var(--text)" }}>{title}</h3>
      {text && <p style={{ maxWidth: 360 }}>{text}</p>}
      {action}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return <div className="row" style={{ padding: 16, justifyContent: "center" }}><span className="spinner" />{label && <span className="muted">{label}</span>}</div>;
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="card stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {hint && <span className="subtle">{hint}</span>}
    </div>
  );
}

export function Alert({ tone = "info", children }: { tone?: "info" | "warning" | "critical" | "error" | "success"; children: ReactNode }) {
  return <div className={`alert alert-${tone}`}>{children}</div>;
}

export function Progress({ value }: { value: number }) {
  return <div className="progress"><div style={{ width: `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%` }} /></div>;
}

// ---------- toasts
type Toast = { id: number; text: string; error?: boolean };
const ToastCtx = createContext<(text: string, error?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, error?: boolean) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, error }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.error ? "toast-error" : ""}`}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

export function Logo({ size = 28, withText = true, light }: { size?: number; withText?: boolean; light?: boolean }) {
  return (
    <span className="row" style={{ gap: 10 }}>
      <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
        <defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3BCB7F" /><stop offset="1" stopColor="#087443" /></linearGradient></defs>
        <rect width="64" height="64" rx="16" fill="#0A1628" />
        <path d="M14 44 L30 14 L50 44 Z" fill="none" stroke="url(#lg)" strokeWidth="5" strokeLinejoin="round" />
        <path d="M22 44 C28 34 36 34 42 44" fill="none" stroke="#BEF264" strokeWidth="4" strokeLinecap="round" />
        <circle cx="30" cy="27" r="3.5" fill="#BEF264" />
      </svg>
      {withText && <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: size * 0.68, letterSpacing: "-0.03em", color: light ? "#fff" : "var(--text)" }}>Agro<span style={{ color: "var(--c-green-400)" }}>Syntra</span></span>}
    </span>
  );
}

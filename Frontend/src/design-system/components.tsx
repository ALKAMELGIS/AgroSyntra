import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { Children, createContext, isValidElement, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { scrollInside } from "@/lib/scrollInside";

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

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      className={`switch ${checked ? "switch-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-knob" />
      {label && <span className="switch-label">{label}</span>}
    </button>
  );
}

export function Badge({ tone, children }: { tone?: "green" | "warn" | "danger" | "navy" | "lime"; children: ReactNode }) {
  return <span className={`badge ${tone ? `badge-${tone}` : ""}`}>{children}</span>;
}

/** A row of tabs. When they don't fit (a phone), the row scrolls sideways: the chosen tab is kept in view, and a soft
 *  fade shows on whichever side has more tabs (the left in Arabic, the right in English). */
/** A row of tabs that scrolls when it does not fit: the hidden ends fade; with `arrows`, a ‹ / › button at each end
 *  shows while something is hidden on that side and moves the row by most of its width (a mouse wheel turns it too). */
export function Tabs<T extends string>({ tabs, value, onChange, arrows }: {
  /** with an icon, a tab is its icon alone and the open one adds its name; the name is the tooltip and the accessible name */
  tabs: { id: T; label: string; icon?: ReactNode }[]; value: T; onChange: (t: T) => void; arrows?: boolean;
}) {
  const icons = tabs.some((t) => t.icon);
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const fades = useCallback(() => {
    const el = row.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const pos = Math.abs(el.scrollLeft); // negative in a right-to-left row
    const rtl = getComputedStyle(el).direction === "rtl";
    const moreStart = max > 2 && pos > 2, moreEnd = max > 2 && pos < max - 2;
    const l = rtl ? moreEnd : moreStart, r = rtl ? moreStart : moreEnd;
    el.style.setProperty("--fade-l", l ? "28px" : "0px");
    el.style.setProperty("--fade-r", r ? "28px" : "0px");
    setMore((m) => (m.left === l && m.right === r ? m : { left: l, right: r }));
  }, []);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    scrollInside(el.querySelector<HTMLElement>('[aria-selected="true"]'));
    fades();
    const ro = new ResizeObserver(fades);
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, fades]);
  useEffect(() => {
    const el = row.current;
    if (!el || !arrows) return;
    // a vertical wheel over the row moves it sideways (only while it overflows)
    const wheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollBy({ left: e.deltaY, behavior: "auto" });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [arrows]);
  const step = (dir: 1 | -1) => { const el = row.current; if (el) el.scrollBy({ left: dir * Math.max(120, el.clientWidth * 0.7), behavior: "smooth" }); };
  const list = (
    <div className={`tabs${icons ? " tabs--icons" : ""}`} role="tablist" ref={row} onScroll={fades}>
      {tabs.map((t) => (
        <button key={t.id} role="tab" className="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          title={t.icon && value !== t.id ? t.label : undefined} aria-label={t.icon ? t.label : undefined}>
          {t.icon ? <>{t.icon}<span className="tab-label">{t.label}</span></> : t.label}
        </button>
      ))}
    </div>
  );
  if (!arrows) return list;
  return (
    <div className="tabs-nav">
      <button type="button" className="tabs-arrow" aria-label="Previous tabs" hidden={!more.left} onClick={() => step(-1)}><ChevronLeft size={16} aria-hidden /></button>
      {list}
      <button type="button" className="tabs-arrow" aria-label="More tabs" hidden={!more.right} onClick={() => step(1)}><ChevronRight size={16} aria-hidden /></button>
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

export function Modal({ title, onClose, children, wide, footer, side }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode;
  /** keep what is behind visible: no blur or dim, the dialog sits at the top-right (e.g. naming a shape just drawn on the map);
   *  a click beside it does not close it, so a stray click on the map never throws the drawing away */
  side?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  // portal: a modal opened from inside a panel must not be trapped under the top bar by the panel's stacking context
  return createPortal(
    <div className={`modal-backdrop${side ? " modal-side" : ""}`} onMouseDown={(e) => !side && e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="row between" style={{ marginBottom: 16 }}>
          <h2>{title}</h2>
          <Button variant="ghost" size="sm" icon={<X size={16} />} onClick={onClose} aria-label="Close" />
        </div>
        <div className="col gap-4">{children}</div>
        {footer && <div className="row" style={{ justifyContent: "flex-end", marginTop: 20, gap: 8 }}>{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <span className="empty-icon">{icon}</span>}
      <h3 style={{ color: "var(--text)" }}>{title}</h3>
      {text && <p style={{ maxWidth: 360 }}>{text}</p>}
      {action}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return <div className="row" style={{ padding: 16, justifyContent: "center" }}><span className="spinner" />{label && <span className="muted">{label}</span>}</div>;
}

/** Loading placeholders shaped like what is coming, so the page doesn't jump when data lands. */
export function Skeleton({ kind = "table", rows = 5 }: { kind?: "table" | "cards" | "page"; rows?: number }) {
  const bar = (w: string, h = 12) => <span className="sk" style={{ width: w, height: h }} />;
  if (kind === "page") return (
    <div className="page" aria-busy="true" aria-label="Loading">
      <div className="row" style={{ gap: 16 }}><span className="sk" style={{ width: 44, height: 44, borderRadius: 14 }} /><div className="col" style={{ gap: 10 }}>{bar("220px", 26)}{bar("320px")}</div></div>
      <div className="grid grid-4">{[0, 1, 2, 3].map((i) => <div key={i} className="card col" style={{ gap: 14 }}>{bar("40%")}{bar("55%", 26)}</div>)}</div>
      <div className="grid grid-2">{[0, 1].map((i) => <div key={i} className="card col" style={{ gap: 14, minHeight: 240 }}>{bar("35%", 16)}<span className="sk" style={{ flex: 1, borderRadius: 12 }} /></div>)}</div>
    </div>
  );
  if (kind === "cards") return (
    <div className="col" style={{ gap: 12 }} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="card col" style={{ gap: 10 }}>{bar("45%", 14)}{bar("70%")}</div>)}
    </div>
  );
  return (
    <div className="card sk-table" aria-busy="true" aria-label="Loading">
      <div className="sk-row sk-head">{bar("14%", 10)}{bar("18%", 10)}{bar("12%", 10)}{bar("16%", 10)}</div>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="sk-row" style={{ opacity: 1 - i * 0.12 }}>{bar("18%")}{bar("24%")}{bar("10%")}{bar("20%")}</div>)}
    </div>
  );
}

/** A small "?" that explains a term in plain words, on hover, focus or tap. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className={`infotip${open ? " open" : ""}`} onMouseLeave={() => setOpen(false)}>
      <button type="button" className="infotip-btn" aria-label={label} aria-describedby={id} aria-expanded={open}
        onClick={() => setOpen((o) => !o)} onBlur={() => setOpen(false)} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>?</button>
      <span role="tooltip" id={id} className="infotip-pop">{children}</span>
    </span>
  );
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
  // the text (with any link inside it) flows as one paragraph; only a leading icon stands beside it
  const kids = Children.toArray(children);
  const lead = kids.length > 1 && isValidElement(kids[0]) && typeof kids[0].type !== "string" ? kids[0] : null;
  return <div className={`alert alert-${tone}`}>{lead}<div className="alert-body">{lead ? kids.slice(1) : kids}</div></div>;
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

/** AgroSyntra mark — the brand logo (hexagon · G · wheat ear · orbit · drop), traced 1:1 from the supplied artwork.
 *  `onDark` uses the white version (dark-green rail, login hero), otherwise the brand green #1B4329. */
function LogoMark({ size = 28, onDark }: { size?: number; onDark?: boolean }) {
  return <img src={`${process.env.AGS_BASE_URL}brand/agrosyntra-mark${onDark ? "-white" : ""}.svg`} width={size} height={size} alt="" aria-hidden className="logo-mark" draggable={false} />;
}

export function Logo({ size = 28, withText = true, light }: { size?: number; withText?: boolean; light?: boolean }) {
  return (
    <span className="row" style={{ gap: 10 }}>
      <LogoMark size={size} onDark={light} />
      {withText && <span style={{ fontFamily: "var(--font-display)", fontWeight: 600, fontSize: size * 0.68, letterSpacing: "-0.03em", color: light ? "#fff" : "var(--text)" }}>Agro<span style={{ color: light ? "#3BCB7F" : "var(--wordmark-green, #3BCB7F)" }}>Syntra</span></span>}
    </span>
  );
}

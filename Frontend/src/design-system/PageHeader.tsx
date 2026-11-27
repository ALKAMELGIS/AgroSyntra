import type { ReactNode } from "react";

/**
 * One header for every list/settings page: title, a short line of context, the page's actions on the right and an
 * optional toolbar row (search, filters, segmented views) under it. Keeps spacing and alignment identical everywhere.
 * `icon` is accepted for old callers but not drawn: the title carries the page, a tinted icon tile beside it was decoration.
 */
export function PageHeader({ title, sub, actions, toolbar }: {
  title: string; sub?: ReactNode; actions?: ReactNode; toolbar?: ReactNode; icon?: ReactNode;
}) {
  return (
    <header className="ph">
      <div className="ph-row">
        <div className="ph-title">
          <div className="ph-text"><h1>{title}</h1>{sub && <p className="ph-sub">{sub}</p>}</div>
        </div>
        {actions && <div className="ph-actions">{actions}</div>}
      </div>
      {toolbar && <div className="ph-toolbar">{toolbar}</div>}
    </header>
  );
}

/** Search box for toolbars: icon, clear button, Escape clears. */
export function SearchBox({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label?: string }) {
  return (
    <label className="sbox">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input type="search" value={value} placeholder={placeholder} aria-label={label ?? placeholder}
        onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") onChange(""); }} />
    </label>
  );
}

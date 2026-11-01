import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export type DropdownOption = { value: string; label: string; hint?: string };

/** Styled replacement for the native <select> in the workspace top bar: aligned rows, check mark, optional search. */
export function Dropdown({ icon, value, options, onChange, label, allLabel, className }: {
  icon?: ReactNode; value: string; options: DropdownOption[]; onChange: (v: string) => void; label: string;
  /** First entry with value "" (e.g. "All farms"). */
  allLabel?: string; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const list = useMemo(() => {
    const all = allLabel ? [{ value: "", label: allLabel }, ...options] : options;
    const s = q.trim().toLowerCase();
    return s ? all.filter((o) => o.label.toLowerCase().includes(s)) : all;
  }, [options, allLabel, q]);
  const current = (allLabel && !value ? allLabel : options.find((o) => o.value === value)?.label) ?? allLabel ?? label;
  const searchable = options.length > 7;
  useEffect(() => {
    if (!open) return;
    setHi(Math.max(0, list.findIndex((o) => o.value === value)));
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (v: string) => { onChange(v); setOpen(false); setQ(""); };
  const onKey = (e: React.KeyboardEvent) => {
    if (!open && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) { e.preventDefault(); setOpen(true); return; }
    if (!open) return;
    if (e.key === "Escape") { setOpen(false); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
    if (e.key === "Enter" && list[hi]) { e.preventDefault(); pick(list[hi].value); }
  };
  return (
    <div className={`dd ${className ?? ""}`} ref={ref} onKeyDown={onKey}>
      <button type="button" className={`dd-btn ${value ? "is-set" : ""}`} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${current}`} title={label} onClick={() => setOpen((o) => !o)}>
        {icon && <span className="dd-icon">{icon}</span>}
        <span className="dd-value truncate">{current}</span>
        <ChevronDown size={14} className="dd-chev" />
      </button>
      {open && (
        <div className="dd-pop" role="listbox" aria-label={label}>
          <p className="dd-head">{label}</p>
          {searchable && (
            <label className="dd-search"><Search size={14} /><input autoFocus value={q} placeholder="Search…" onChange={(e) => { setQ(e.target.value); setHi(0); }} /></label>
          )}
          <div className="dd-list">
            {list.map((o, i) => (
              <button key={o.value || "__all"} type="button" role="option" aria-selected={o.value === value}
                className={`dd-opt ${i === hi ? "is-hi" : ""} ${!o.value && allLabel ? "dd-opt--all" : ""}`} onMouseEnter={() => setHi(i)} onClick={() => pick(o.value)}>
                <span className="dd-opt-text"><span className="truncate">{o.label}</span>{o.hint && <small className="truncate">{o.hint}</small>}</span>
                {o.value === value && <Check size={15} className="dd-check" />}
              </button>
            ))}
            {!list.length && <p className="dd-empty">Nothing found</p>}
          </div>
        </div>
      )}
    </div>
  );
}

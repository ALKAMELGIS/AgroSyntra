import { type LucideIcon, MessagesSquare, BarChart3, ClipboardList, CornerDownLeft, CreditCard, FlaskConical, Languages, LogOut, Map, MapPin, Moon, Search, Settings, Shield, Tractor, Users } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type FieldT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { openAssistant } from "@/features/assistant/Assistant";
import { currentLang, setLang, t } from "@/lib/i18n";
import { scrollInside } from "@/lib/scrollInside";

type Item = { id: string; group: string; label: string; hint?: string; icon: LucideIcon; run: () => void };

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[ً-ٟ]/g, "").replace(/\s+/g, " ").trim();

/** Ctrl/⌘ K: jump to any page or field, or run a common action, from anywhere in the app. */
export function CommandPalette({ open, onClose, toggleTheme }: { open: boolean; onClose: () => void; toggleTheme: () => void }) {
  const nav = useNavigate();
  const { me, logout } = useAuth();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [fields, setFields] = useState<FieldT[] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQ(""); setSel(0);
    requestAnimationFrame(() => input.current?.focus());
    if (!fields) api<FieldT[]>("/fields").then(setFields).catch(() => setFields([]));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo<Item[]>(() => {
    const go = (to: string) => () => { nav(to); onClose(); };
    const pages: Item[] = [
      { id: "p-fields", group: "Pages", label: "Fields", icon: Map, run: go("/fields") },
      { id: "p-fleet", group: "Pages", label: "Fleet", icon: Tractor, run: go("/fleet") },
      { id: "p-ops", group: "Pages", label: "Operations", icon: ClipboardList, run: go("/operations") },
      { id: "p-trials", group: "Pages", label: "Trials", icon: FlaskConical, run: go("/trials") },
      { id: "p-an", group: "Pages", label: "Analytics", icon: BarChart3, run: go("/analytics") },
      { id: "p-ai", group: "Pages", label: "Assistant", icon: MessagesSquare, run: go("/assistant") },
      { id: "p-team", group: "Pages", label: "Team", icon: Users, run: go("/team") },
      { id: "p-bill", group: "Pages", label: "Billing", icon: CreditCard, run: go("/billing") },
      { id: "p-set", group: "Pages", label: "Settings", icon: Settings, run: go("/settings") },
      ...(me?.user.is_superadmin ? [{ id: "p-adm", group: "Pages", label: "Admin", icon: Shield, run: go("/admin") }] : []),
    ];
    const fl: Item[] = (fields ?? []).map((f) => ({
      id: `f-${f.id}`, group: "Fields", label: f.name, icon: MapPin,
      hint: [`${f.area_ha.toFixed(1)} ha`, f.crops?.[0]?.crop].filter(Boolean).join(" · "), run: go(`/fields/${f.id}`),
    }));
    const actions: Item[] = [
      { id: "a-ai", group: "Actions", label: "Ask the farm assistant", icon: MessagesSquare, run: () => { onClose(); openAssistant(q.trim() || undefined); } },
      { id: "a-theme", group: "Actions", label: "Switch theme", icon: Moon, run: () => { toggleTheme(); onClose(); } },
      { id: "a-lang", group: "Actions", label: currentLang() === "ar" ? "English" : "العربية", icon: Languages, run: () => setLang(currentLang() === "ar" ? "en" : "ar") },
      { id: "a-out", group: "Actions", label: "Sign out", icon: LogOut, run: () => { onClose(); logout(); } },
    ];
    return [...pages, ...fl, ...actions];
  }, [fields, me, nav, onClose, toggleTheme, logout, q]);

  const shown = useMemo(() => {
    const n = norm(q);
    if (!n) { const f = items.filter((i) => i.group === "Fields").slice(0, 6); return [...items.filter((i) => i.group === "Pages"), ...f, ...items.filter((i) => i.group === "Actions")]; }
    return items.filter((i) => norm(i.label).includes(n) || norm(t(i.label)).includes(n) || (i.hint && norm(i.hint).includes(n)));
  }, [items, q]);
  useEffect(() => setSel(0), [q]);
  useEffect(() => { scrollInside(list.current?.querySelector(`[data-i="${sel}"]`)); }, [sel]);

  if (!open) return null;
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(shown.length - 1, s + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); shown[sel]?.run(); }
    else if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };
  let last = "";
  return (
    <div className="cmdk-backdrop" onMouseDown={onClose} role="presentation">
      <div className="cmdk" role="dialog" aria-modal="true" aria-label="Search" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="cmdk-input">
          <Search size={18} aria-hidden />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages, fields and actions" aria-label="Search"
            role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-activedescendant={shown[sel] ? `cmdk-${shown[sel].id}` : undefined} />
          <kbd>Esc</kbd>
        </div>
        <div className="cmdk-list" id="cmdk-list" role="listbox" ref={list}>
          {shown.length === 0 && <div className="cmdk-empty">No results</div>}
          {shown.map((it, i) => {
            const head = it.group !== last ? (last = it.group) : null;
            const Icon = it.icon;
            return (
              <div key={it.id}>
                {head && <div className="cmdk-group">{head}</div>}
                <div id={`cmdk-${it.id}`} data-i={i} role="option" aria-selected={i === sel} className={`cmdk-item${i === sel ? " on" : ""}`}
                  onMouseMove={() => setSel(i)} onClick={it.run}>
                  <span className="cmdk-ico"><Icon size={16} aria-hidden /></span>
                  <span className="cmdk-label" {...(it.group === "Fields" ? { "data-no-i18n": "" } : {})}>{it.label}</span>
                  {it.hint && <span className="cmdk-hint" dir="auto">{it.hint}</span>}
                  {i === sel && <CornerDownLeft size={14} className="cmdk-enter" aria-hidden />}
                </div>
              </div>
            );
          })}
        </div>
        <div className="cmdk-foot"><span><kbd>↑</kbd><kbd>↓</kbd> to move</span><span><kbd>↵</kbd> to open</span><span><kbd>Ctrl</kbd><kbd>K</kbd> anytime</span></div>
      </div>
    </div>
  );
}

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useLocalState } from "@/lib/hooks";

/** One view inside a field page: icon, name and the headline reading of that view (a date, a value, a warning). */
export type SubTab<T extends string> = { id: T; label: string; Icon: LucideIcon; reading?: ReactNode; warn?: boolean };

/** The open view of a page, remembered per page so the page opens where it was left. */
export function useSubTab<T extends string>(page: string, ids: readonly T[], def: T): [T, (v: T) => void] {
  const [v, setV] = useLocalState<T>(`ags.fp.sub.${page}`, def);
  return [ids.includes(v) ? v : def, setV];
}

/** Underlined inner tabs of a field page, each with its reading (design "B · Underlined tabs with a reading"). */
export function SubTabs<T extends string>({ tabs, value, onChange, label }: { tabs: SubTab<T>[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="fp-sub" role="tablist" aria-label={label}>
      {tabs.map(({ id, label: name, Icon, reading, warn }) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} className="fp-sub-tab" onClick={() => onChange(id)}>
          <Icon size={15} aria-hidden />
          <span>{name}</span>
          {reading != null && reading !== "" && <em className={`num ${warn ? "is-warn" : ""}`}>{reading}</em>}
        </button>
      ))}
    </div>
  );
}

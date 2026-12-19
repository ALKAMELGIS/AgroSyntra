import { Check, Lock } from "lucide-react";
import { useState } from "react";
import { INDEX_GROUPS, INDEX_INFO, indexChipCss, type FieldIndex, type IndexGroup } from "./indices";

/** The index families as one row of colour tabs, and under it only the chosen family's indices (2–5), so a layer
 *  menu stays short instead of listing every index. Opens on the family of the index on the map. */
export function IndexFamilyTabs({ value, onPick, locked, onLocked }: {
  value: FieldIndex | null;
  onPick: (ix: FieldIndex) => void;
  locked?: (ix: FieldIndex) => boolean;
  onLocked?: (ix: FieldIndex) => void;
}) {
  const groups = INDEX_GROUPS.filter((g) => g.indices.length);
  const [tab, setTab] = useState<IndexGroup>(() => (value && INDEX_INFO[value]?.group) || groups[0].id);
  const g = groups.find((x) => x.id === tab) ?? groups[0];
  return (
    <div className="ift">
      <div className="ift-tabs" role="tablist" aria-label="Index families">
        {groups.map((x) => {
          const on = x.id === g.id;
          const has = !!value && INDEX_INFO[value]?.group === x.id;
          return (
            <button key={x.id} type="button" role="tab" aria-selected={on} title={x.label} aria-label={x.label}
              className={`${on ? "is-on" : ""}${has ? " has" : ""}`} onClick={() => setTab(x.id)}>
              <i style={{ background: indexChipCss(x.indices[0]) }} />
            </button>
          );
        })}
      </div>
      <p className="ift-name">{g.label}</p>
      <div className="ift-list" role="tabpanel" aria-label={g.label}>
        {g.indices.map((k) => {
          const lock = !!locked?.(k);
          const on = k === value;
          return (
            <button key={k} type="button" role="menuitemradio" aria-checked={on} aria-disabled={lock || undefined} className={lock ? "is-locked" : undefined}
              onClick={() => (lock ? onLocked?.(k) : onPick(k))} title={INDEX_INFO[k].formula}>
              <span className="ift-ramp" style={{ background: indexChipCss(k) }} />
              <span className="ift-text"><b>{INDEX_INFO[k].label}</b><small>{INDEX_INFO[k].desc}</small></span>
              {lock ? <Lock size={13} aria-label="Not in your plan" /> : on && <Check size={15} aria-hidden />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

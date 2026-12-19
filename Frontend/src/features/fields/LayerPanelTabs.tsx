import { useState, type ReactNode } from "react";

export type LayerTab = "index" | "map" | "labels";
const NAMES: Record<LayerTab, string> = { index: "Index", map: "Map", labels: "Labels" };

/** The one map-layer panel, the same on the farm map and on a field: Index · Map · Labels as tabs across the top,
 *  only the chosen tab's options under them. */
export function LayerPanelTabs({ initial, panes }: { initial: LayerTab; panes: Record<LayerTab, ReactNode> }) {
  const [tab, setTab] = useState<LayerTab>(initial);
  return (
    <div className="lpt">
      <div className="lpt-tabs" role="tablist" aria-label="Map layer">
        {(Object.keys(NAMES) as LayerTab[]).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : undefined} onClick={() => setTab(t)}>{NAMES[t]}</button>
        ))}
      </div>
      <div className="lpt-pane" role="tabpanel" aria-label={NAMES[tab]}>{panes[tab]}</div>
    </div>
  );
}

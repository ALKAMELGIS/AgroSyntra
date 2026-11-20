import { Columns2, X } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import type { FieldT } from "@/lib/api";
import { CompareTab } from "./tabs/CompareTab";
import "./split-view.css";

/**
 * Split view, opened from the map's controls: the selected field twice, side by side and moving together, each side
 * with its own date and index. The same tool also swipes one over the other or shows the change between them.
 */
export function SplitView({ field, onClose }: { field: FieldT; onClose: () => void }) {
  useEffect(() => {
    // capture: this window is on top, so its Esc wins over the field panel underneath
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  // on top of everything: the map sits under the field panel, so the window goes to the page body
  return createPortal(
    <div className="fd-weather-overlay split-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="split-panel" role="dialog" aria-modal="true" aria-label="Split view">
        <header className="split-head">
          <Columns2 size={16} aria-hidden />
          <h2>Split view</h2>
          <span className="split-field" dir="auto">{field.name}</span>
          <button type="button" className="split-close" onClick={onClose} aria-label="Close" title="Close"><X size={18} /></button>
        </header>
        <div className="split-body"><CompareTab field={field} initialMode="side" /></div>
      </div>
    </div>,
    document.body,
  );
}

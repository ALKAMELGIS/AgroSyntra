import { ArrowLeft } from "lucide-react";
import { useEffect, type ReactNode } from "react";

/**
 * A full page inside Crop rotation (field editing, automatic allocation, season, yield insights): back link and title
 * at the top, the content in a readable column, and the actions in a bar fixed at the bottom — no pop-up windows.
 */
export function RotPage({ title, onClose, footer, children, wide, kicker }: {
  title: string; onClose: () => void; footer?: ReactNode; children: ReactNode; wide?: boolean; kicker?: string;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !(e.target as HTMLElement).closest?.("input, textarea, [role=listbox], [role=dialog]")) onClose(); };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className={`rpg ${footer ? "rpg--bar" : ""}`}>
      <div className={`rpg-col ${wide ? "rpg-col--wide" : ""}`}>
        <nav className="rpg-crumbs">
          <button type="button" className="rpg-back" onClick={onClose}><ArrowLeft size={15} /> Crop rotation</button>
          {kicker && <><span aria-hidden>›</span><span className="subtle">{kicker}</span></>}
        </nav>
        <h1 className="rpg-title">{title}</h1>
        <div className="rpg-body">{children}</div>
      </div>
      {footer && (
        <div className="rpg-bar" role="toolbar" aria-label="Actions">
          <span className="rpg-bar-title"><small>{kicker ?? "Crop rotation"}</small><b className="truncate">{title}</b></span>
          <span className="rpg-bar-actions">{footer}</span>
        </div>
      )}
    </div>
  );
}

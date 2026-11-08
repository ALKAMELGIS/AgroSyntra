import { ArrowLeft, PenLine } from "lucide-react";
import { useEffect, type ReactNode } from "react";

/**
 * A full page inside Crop rotation (field editing, automatic allocation, season, yield insights): back link and title
 * at the top, the content in a readable column, and the actions in a bar fixed at the bottom — no pop-up windows.
 */
export function RotPage({ title, onClose, footer, children, wide, kicker, titleNode, topAction, backLabel = "Crop rotation" }: {
  /** where the back link goes, as the reader knows it ("Crop rotation", "Field management", …) */ backLabel?: string;
  title: string; onClose: () => void; footer?: ReactNode; children: ReactNode; wide?: boolean; kicker?: string;
  /** replaces the plain heading (e.g. an editable field name) */ titleNode?: ReactNode; /** right end of the breadcrumb row */ topAction?: ReactNode;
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
          <button type="button" className="rpg-back" onClick={onClose}><ArrowLeft size={15} /> {backLabel}</button>
          {kicker && <><span aria-hidden>›</span><span className="subtle">{kicker}</span></>}
          {topAction && <span className="rpg-top-action">{topAction}</span>}
        </nav>
        {titleNode ?? <h1 className="rpg-title">{title}</h1>}
        <div className="rpg-body">{children}</div>
      </div>
      {footer && (
        <div className="rpg-bar" role="toolbar" aria-label="Actions">
          <div className={`rpg-bar-in ${wide ? "rpg-col--wide" : ""}`}>
            <span className="rpg-bar-ico" aria-hidden><PenLine size={17} /></span>
            <span className="rpg-bar-title"><small>{kicker ?? backLabel}</small><b className="truncate">{title}</b></span>
            <span className="rpg-bar-actions">{footer}</span>
          </div>
        </div>
      )}
    </div>
  );
}

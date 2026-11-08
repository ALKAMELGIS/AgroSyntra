import { ArrowLeft } from "lucide-react";
import { useEffect, type ReactNode } from "react";

/**
 * A full page (field editing, season, automatic allocation, yield insights): a plain header (back link, where you are)
 * that scrolls with the page, then the page itself — its title with the page's own actions (Cancel / Save …) on the
 * same line, part of the content they act on — and the content. Nothing frozen, no separate action bar, no pop-ups.
 */
export function RotPage({ title, onClose, footer, children, wide, kicker, titleNode, topAction, backLabel = "Crop rotation" }: {
  /** where the back link goes, as the reader knows it ("Crop rotation", "Field management", …) */ backLabel?: string;
  title: string; onClose: () => void; footer?: ReactNode; children: ReactNode; wide?: boolean; kicker?: string;
  /** replaces the plain heading (e.g. an editable field name) */ titleNode?: ReactNode; /** next to the actions */ topAction?: ReactNode;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !(e.target as HTMLElement).closest?.("input, textarea, [role=listbox], [role=dialog]")) onClose(); };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className={`rpg ${wide ? "rpg--wide" : ""}`}>
      <header className="rpg-head">
        <div className="rpg-head-in">
          <nav className="rpg-crumbs" aria-label="Breadcrumb">
            <button type="button" className="rpg-back" onClick={onClose}><ArrowLeft size={15} /> {backLabel}</button>
            {kicker && <><span aria-hidden className="rpg-sep">/</span><span className="rpg-kicker">{kicker}</span></>}
          </nav>
          <span className="grow" />
          {topAction && <span className="rpg-top-action">{topAction}</span>}
        </div>
      </header>
      <div className="rpg-col">
        <div className="rpg-title-row">
          <div className="rpg-title-main">{titleNode ?? <h1 className="rpg-title">{title}</h1>}</div>
          {footer && <span className="rpg-actions" role="toolbar" aria-label="Actions">{footer}</span>}
        </div>
        <div className="rpg-body">{children}</div>
      </div>
    </div>
  );
}

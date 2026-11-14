import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

const PHONE = "(max-width: 640px)";

/**
 * A menu or popover drawn above the whole page, next to its trigger: no panel, map or scroll box can cut it or sit over it.
 * It opens below the trigger, or above when there is no room below, and is kept inside the window; on phones it is a
 * bottom sheet. It follows the trigger when anything scrolls, and closes on Esc or a click outside both of them.
 * Any class styles it (its own position rules are overridden); `align` is the trigger edge it lines up with.
 */
export function Floating({ anchor, open, onClose, align = "start", className, children, role = "menu", label, sheet = true, fit = false }: {
  anchor: RefObject<HTMLElement | null>; open: boolean; onClose: () => void; align?: "start" | "end"; className?: string;
  children: ReactNode; role?: string; label?: string; sheet?: boolean;
  /** at least as wide as the trigger (a form field's list) */
  fit?: boolean;
}) {
  const pop = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ position: "fixed", visibility: "hidden", left: 0, top: 0 });
  const cap = useRef<number | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node;
      if (anchor.current?.contains(t) || pop.current?.contains(t)) return;
      close.current();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close.current(); };
    document.addEventListener("mousedown", down);
    document.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("touchstart", down); window.removeEventListener("keydown", esc); };
  }, [open, anchor]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const a = anchor.current, p = pop.current;
      if (!a || !p) return;
      const base: CSSProperties = { position: "fixed", margin: 0, right: "auto", bottom: "auto", transform: "none", zIndex: 400 };
      if (sheet && window.matchMedia(PHONE).matches) {
        setStyle({ ...base, left: 0, right: 0, top: "auto", bottom: 0, width: "auto", maxWidth: "none", maxHeight: "75dvh", overflowY: "auto",
          borderRadius: "16px 16px 0 0", paddingBottom: "calc(12px + env(safe-area-inset-bottom))", boxShadow: "0 -8px 32px rgba(0,0,0,.25)" });
        return;
      }
      if (cap.current == null) cap.current = parseFloat(getComputedStyle(p).maxHeight) || Infinity; // the class's own limit
      const r = a.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight, m = 8, gap = 6;
      const w = Math.min(Math.max(p.offsetWidth, fit ? r.width : 0), vw - 2 * m);
      const below = vh - r.bottom - gap - m, above = r.top - gap - m;
      const natural = p.scrollHeight;
      const down = natural <= below || below >= above;
      const room = Math.min(cap.current, Math.max(120, down ? below : above));
      const h = Math.min(natural, room);
      const rtl = getComputedStyle(a).direction === "rtl";
      let left = (align === "start") !== rtl ? r.left : r.right - w;
      left = Math.max(m, Math.min(left, vw - w - m));
      let top = down ? r.bottom + gap : r.top - gap - h;
      top = Math.max(m, Math.min(top, vh - h - m));
      setStyle({ ...base, left, top, maxWidth: vw - 2 * m, maxHeight: room, overflowY: "auto", ...(fit ? { width: w } : {}) });
    };
    place();
    const ro = new ResizeObserver(place);
    if (pop.current) ro.observe(pop.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { ro.disconnect(); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, anchor, align, sheet, fit]);

  useEffect(() => { if (!open) cap.current = null; }, [open]);
  useEffect(() => { if (!open) setStyle({ position: "fixed", visibility: "hidden", left: 0, top: 0 }); }, [open]);
  if (!open) return null;
  return createPortal(
    <div ref={pop} className={className} role={role} aria-label={label} style={style}>{children}</div>,
    document.body,
  );
}

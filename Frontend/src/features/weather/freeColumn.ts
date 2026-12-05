import { useEffect, useRef } from "react";

/**
 * Keeps a floating column clear of everything else on the map. It measures the map's own chrome (chips, strips,
 * legends, pills — anything positioned over the map that is not ours and not the map tool column) and sets the
 * column's top and bottom to the largest free band on the map's left, as `--wt-top` / `--wt-bottom`.
 * Re-measured on resize and on any change around the map (throttled to one frame).
 */
export function useFreeColumn(host: HTMLElement | null, active: boolean) {
  const col = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host || !active) return;
    const stage = host.closest(".gis-map")?.parentElement?.parentElement ?? host.parentElement ?? host;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const el = col.current;
      if (!el) return;
      const m = host.getBoundingClientRect();
      // a side panel lying over the map's left edge (the fields list, a field page): the column starts after it
      let inset = 0;
      for (const o of document.querySelectorAll<HTMLElement>(".wx-explorer, .wx-detail, .fdx, [data-map-cover]")) {
        if (o.contains(host)) continue;
        const r = o.getBoundingClientRect(), s = getComputedStyle(o);
        if (s.display === "none" || s.visibility === "hidden" || r.width < 40 || r.height < m.height * 0.5) continue;
        if (r.left <= m.left + 4 && r.right > m.left && r.right < m.left + m.width * 0.6) inset = Math.max(inset, r.right - m.left);
      }
      el.style.setProperty("--wt-left", `${Math.round(inset)}px`);
      const left = m.left + el.offsetLeft, right = left + el.offsetWidth;
      const gap = 8;
      // horizontal bands taken by other chrome over the column's x-range
      const taken: [number, number][] = [];
      for (const o of stage.querySelectorAll<HTMLElement>("*")) {
        if (o === el || el.contains(o) || o.contains(host) || o.closest(".wt-root, .gis-map-tools, .maplibregl-canvas-container, .maplibregl-control-container")) continue;
        const pos = getComputedStyle(o).position;
        if (pos !== "absolute" && pos !== "fixed" && pos !== "sticky") continue;
        const r = o.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.width * r.height > m.width * m.height * 0.5) continue; // skip covering panels and slivers
        if (r.right <= left || r.left >= right || r.bottom <= m.top || r.top >= m.bottom) continue;
        const s = getComputedStyle(o);
        if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) === 0) continue;
        taken.push([Math.max(0, r.top - m.top - gap), Math.min(m.height, r.bottom - m.top + gap)]);
      }
      // the largest free band from the top down (merge the taken bands, then pick the tallest gap)
      taken.sort((a, b) => a[0] - b[0]);
      let best: [number, number] = [0, m.height], bestH = -1, y = 0;
      for (const [a, b] of [...taken, [m.height, m.height] as [number, number]]) {
        if (a - y > bestH) { bestH = a - y; best = [y, a]; }
        y = Math.max(y, b);
      }
      const top = Math.max(12, best[0]), bottom = Math.max(12, m.height - best[1]);
      el.style.setProperty("--wt-top", `${Math.round(top)}px`);
      el.style.setProperty("--wt-bottom", `${Math.round(bottom)}px`);
    };
    const later = () => { if (!raf) raf = requestAnimationFrame(measure); };
    measure();
    const ro = new ResizeObserver(later);
    ro.observe(host);
    const mo = new MutationObserver((list) => { if (list.some((r) => !(r.target instanceof Element && r.target.closest(".wt-root, .maplibregl-canvas-container")))) later(); });
    mo.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden", "data-sheet"] });
    const t = window.setInterval(later, 1500); // transitions that change no attribute
    return () => { ro.disconnect(); mo.disconnect(); window.clearInterval(t); if (raf) cancelAnimationFrame(raf); };
  }, [host, active]);
  return col;
}

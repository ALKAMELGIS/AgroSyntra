/** Brings `el` into view inside its own scrolling box only. Element.scrollIntoView also scrolls every ancestor,
 *  the page and, when the app runs in an iframe (the landing page shows it live), the page around it too. */
export function scrollInside(el: Element | null | undefined, opts: { block?: "start" | "nearest"; smooth?: boolean } = {}) {
  if (!el) return;
  let box = el.parentElement;
  while (box && box !== document.body) {
    const s = getComputedStyle(box);
    if (/(auto|scroll)/.test(`${s.overflowY}${s.overflowX}`) && (box.scrollHeight > box.clientHeight || box.scrollWidth > box.clientWidth)) break;
    box = box.parentElement;
  }
  if (!box || box === document.body) return; // the page itself: leave it where the user put it
  const r = el.getBoundingClientRect(), c = box.getBoundingClientRect();
  let dy = 0, dx = 0;
  if (opts.block === "start") dy = r.top - c.top;
  else if (r.top < c.top) dy = r.top - c.top - 8;
  else if (r.bottom > c.bottom) dy = r.bottom - c.bottom + 8;
  if (r.left < c.left) dx = r.left - c.left - 8;
  else if (r.right > c.right) dx = r.right - c.right + 8;
  if (dx || dy) box.scrollBy({ left: dx, top: dy, behavior: opts.smooth ? "smooth" : "auto" });
}

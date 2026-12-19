import { useEffect, useState } from "react";

/** True once the first screen has loaded and the browser is idle: pictures of the later scenes wait for it, so a
    phone on a slow link shows the first screen first instead of fetching every scene at once. */
let done = false;
const waiters = new Set<() => void>();
function release() { done = true; waiters.forEach((f) => f()); waiters.clear(); }
if (typeof window !== "undefined") {
  const go = () => {
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (idle) idle(release, { timeout: 2500 }); else window.setTimeout(release, 800);
  };
  if (document.readyState === "complete") go(); else window.addEventListener("load", go, { once: true });
}

export function useAfterFirstView(wait = true) {
  const [ready, setReady] = useState(!wait || done);
  useEffect(() => {
    if (ready) return;
    const f = () => setReady(true);
    waiters.add(f);
    return () => { waiters.delete(f); };
  }, [ready]);
  return ready;
}

/**
 * How this page load began. Opening the app afresh (a new tab, a restored browser, or after half an hour away)
 * starts on the farm map even when the address still names the field that was open last time; a field opens
 * straight away only from an explicit link (one with a query, such as an alert's ?open=1) or inside a session.
 */
const SEEN = "ags.lastSeen", SESSION = "ags.tabOpen", AWAY_MS = 30 * 60_000;

function compute(): { fresh: boolean; path: string; search: string } {
  let fresh = true;
  try {
    const last = Number(localStorage.getItem(SEEN) || 0);
    fresh = !sessionStorage.getItem(SESSION) || Date.now() - last > AWAY_MS;
    sessionStorage.setItem(SESSION, "1");
  } catch { /* storage blocked: treat as a fresh open */ }
  const touch = () => { try { localStorage.setItem(SEEN, String(Date.now())); } catch { /* blocked */ } };
  touch();
  window.setInterval(touch, 60_000);
  document.addEventListener("visibilitychange", touch);
  return { fresh, path: window.location.pathname, search: window.location.search };
}

export const landing = { ...compute(), used: false };

/** True once, for the page the app was opened on, when that opening was fresh and the address has no query. */
export function openedAfreshHere(): boolean {
  const hit = landing.fresh && !landing.used && !landing.search && window.location.pathname === landing.path && !window.location.search;
  landing.used = true;
  return hit;
}

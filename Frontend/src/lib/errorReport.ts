/**
 * Unexpected errors in the browser go to the API (Admin → Errors), so they are known without waiting for a complaint.
 * Only the error itself, the page path (no query string) and the build are sent: no user data. At most 10 different
 * errors per page load; noise the browser itself makes (ResizeObserver loops, cross-origin "Script error.") is skipped.
 */
import { API_BASE } from "./api";

const RELEASE = (process.env.VITE_RELEASE as string | undefined) || "dev";
const NOISE = [/ResizeObserver loop/i, /^Script error\.?$/i, /AbortError/i, /The user aborted a request/i, /Load failed$/];
const seen = new Set<string>();

export function reportError(err: unknown, kind?: string): void {
  try {
    const e = err instanceof Error ? err : null;
    const message = (e?.message ?? String(err ?? "")).slice(0, 2000);
    if (!message || NOISE.some((r) => r.test(message))) return;
    const key = `${kind ?? e?.name}|${message}`;
    if (seen.has(key) || seen.size >= 10) return;
    seen.add(key);
    const body = JSON.stringify({ kind: (kind ?? e?.name ?? "Error").slice(0, 120), message, stack: e?.stack?.slice(0, 8000) ?? null,
      url: `${location.origin}${location.pathname}`, release: RELEASE });
    void fetch(`${API_BASE}/api/v1/client-errors`, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => undefined);
  } catch { /* reporting must never throw */ }
}

export function installErrorReporting(): void {
  if (!(process.env.NODE_ENV === "production") || (window as { __AGS_DEMO__?: boolean }).__AGS_DEMO__) return;
  window.addEventListener("error", (ev) => reportError(ev.error ?? ev.message));
  window.addEventListener("unhandledrejection", (ev) => reportError(ev.reason, "UnhandledRejection"));
}

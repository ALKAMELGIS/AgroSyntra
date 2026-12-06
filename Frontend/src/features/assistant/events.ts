// Opening the advisor from anywhere. The advisor's code loads after the page (or on the first call here), so a call
// made before it is mounted is kept and taken by the advisor when it mounts.
let pending: string | null = null;
let mounted = false;

export function openAssistant(question?: string) {
  if (!mounted) pending = question ?? "";
  window.dispatchEvent(new CustomEvent("ags:assistant", { detail: question ?? "" }));
}

/** Called once by the advisor when it mounts: the call made before it was there, if any. */
export function takePendingOpen(): string | null {
  mounted = true;
  const p = pending;
  pending = null;
  return p;
}

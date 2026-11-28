import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportError } from "@/lib/errorReport";
import { currentLang } from "@/lib/i18n";

/** A screen that failed to draw shows a calm message with a way back instead of a blank page, and the error is reported. */
/** After an update the open page may ask for code files that no longer exist: a fresh load fixes it, so reload once. */
const STALE = /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk|Unable to preload CSS/i;
export function reloadIfStale(message: string): boolean {
  if (!STALE.test(message)) return false;
  try {
    const last = Number(sessionStorage.getItem("ags.staleReload") || 0);
    if (Date.now() - last < 30_000) return false; // already tried: show the message instead of looping
    sessionStorage.setItem("ags.staleReload", String(Date.now()));
  } catch { return false; }
  location.reload();
  return true;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean; message: string }> {
  state = { failed: false, message: "" };

  static getDerivedStateFromError(error: unknown) { return { failed: true, message: error instanceof Error ? error.message : String(error) }; }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (reloadIfStale(error?.message ?? "")) return;
    if (error instanceof Error && info.componentStack) error.stack = `${error.stack ?? ""}\n--- component stack ---${info.componentStack}`.slice(0, 8000);
    reportError(error, "RenderError");
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const ar = currentLang() === "ar";
    return (
      <div className="crash" role="alert" dir={ar ? "rtl" : "ltr"}>
        <h1>{ar ? "حدث خطأ في عرض هذه الصفحة" : "This page could not be shown"}</h1>
        <p>{ar ? "تم إبلاغنا بالخطأ تلقائياً. أعد تحميل الصفحة، وإذا تكرر جرّب صفحة أخرى." : "We've been told about it automatically. Reload the page; if it happens again, try another page."}</p>
        <div className="crash-actions">
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>{ar ? "إعادة التحميل" : "Reload"}</button>
          <a className="btn" href={`${import.meta.env.BASE_URL}dashboard`}>{ar ? "لوحة التحكم" : "Dashboard"}</a>
        </div>
        {this.state.message && <details className="crash-detail"><summary>{ar ? "التفاصيل" : "Details"}</summary><code dir="ltr">{this.state.message.slice(0, 300)}</code></details>}
      </div>
    );
  }
}

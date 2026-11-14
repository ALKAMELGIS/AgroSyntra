import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportError } from "@/lib/errorReport";
import { currentLang } from "@/lib/i18n";

/** A screen that failed to draw shows a calm message with a way back instead of a blank page, and the error is reported. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  componentDidCatch(error: Error, info: ErrorInfo) {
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
      </div>
    );
  }
}

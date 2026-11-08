import { AlertTriangle } from "lucide-react";
import { createRoot } from "react-dom/client";
import { Button, Modal } from "./components";

/** The app's own confirmation (instead of the browser's grey "localhost says…" box): themed, translated, RTL-aware.
 *  `await askConfirm("Delete Pivot 3?")` → true when the person confirms. Destructive by default. */
export function askConfirm(message: string, opts: { title?: string; confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  const { title = "Are you sure?", confirmLabel = opts.danger === false ? "Confirm" : "Delete", danger = true } = opts;
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let done = false;
    const close = (ok: boolean) => {
      if (done) return;
      done = true;
      resolve(ok);
      window.setTimeout(() => { root.unmount(); host.remove(); }, 0);
    };
    root.render(
      <Modal title={title} onClose={() => close(false)}
        footer={<><Button onClick={() => close(false)}>Cancel</Button><Button autoFocus variant={danger ? "danger" : "primary"} onClick={() => close(true)}>{confirmLabel}</Button></>}>
        <div className="confirm-body">
          {danger && <span className="confirm-icon"><AlertTriangle size={18} /></span>}
          <p className="col" style={{ margin: 0 }}>{message}</p>
        </div>
      </Modal>,
    );
  });
}

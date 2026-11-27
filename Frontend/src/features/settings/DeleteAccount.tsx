import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, Input, Modal } from "@/design-system/components";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { SITE_URL } from "@/lib/site";

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

/** Settings ▸ Security: close the account for good (App Store 5.1.1(v) and Google Play ask for it inside the app), and
 *  the links to the terms and the privacy policy. */
export function DeleteAccount() {
  const { me, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ready = !!me && email.trim().toLowerCase() === me.user.email.toLowerCase() && pw.length > 0;
  const go = async () => {
    setBusy(true); setErr(null);
    try {
      await api("/auth/me/delete", { body: { password: pw, confirm_email: email.trim() } });
      await logout();
      window.location.assign("/");
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <div className="set-danger" data-no-i18n>
      <div className="set-danger-t">
        <b>{L("Delete account", "حذف الحساب")}</b>
        <span>{L("Your account closes for good. Farms where you are the only member are deleted with their fields, imagery, records and files; in shared farms only your access ends.",
          "يُغلق حسابك نهائياً. المزارع التي أنت عضوها الوحيد تُحذف مع حقولها وصورها وسجلاتها وملفاتها؛ وفي المزارع المشتركة ينتهي وصولك فقط.")}</span>
      </div>
      <Button variant="danger" icon={<Trash2 size={15} />} onClick={() => { setOpen(true); setErr(null); }}>{L("Delete account", "حذف الحساب")}</Button>
      <p className="set-legal">
        <a href={`${SITE_URL}terms`} target="_blank" rel="noopener">{L("Terms of service", "شروط الخدمة")}</a>
        <span aria-hidden> · </span>
        <a href={`${SITE_URL}privacy`} target="_blank" rel="noopener">{L("Privacy policy", "سياسة الخصوصية")}</a>
      </p>
      {open && (
        <Modal title={L("Delete your account?", "حذف حسابك؟")} onClose={() => !busy && setOpen(false)}
          footer={<>
            <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{L("Cancel", "إلغاء")}</Button>
            <Button variant="danger" loading={busy} disabled={!ready} onClick={go}>{L("Delete for good", "احذف نهائياً")}</Button>
          </>}>
          <div className="set-del">
            <p>{L("This cannot be undone. Download any reports you want to keep first.", "لا يمكن التراجع عن ذلك. نزّل التقارير التي تريد الاحتفاظ بها أولاً.")}</p>
            <label>{L("Type your email address", "اكتب بريدك الإلكتروني")}<Input type="email" dir="ltr" autoComplete="off" value={email} placeholder={me?.user.email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label>{L("Password", "كلمة المرور")}<Input type="password" dir="ltr" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
            {err && <p className="error-text" role="alert">{err}</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}

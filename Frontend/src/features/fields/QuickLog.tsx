import { Droplets, Leaf, Scissors, SprayCan, Tractor } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button, Modal, useToast } from "@/design-system/components";
import { api, type FieldT } from "@/lib/api";
import { errorMessage } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import "./quick-log.css";

type Kind = "irrigation" | "spraying" | "fertilizing" | "cut" | "harvest";
const KINDS: { id: Kind; en: string; ar: string; hint: [string, string]; icon: ReactNode; units: string[] }[] = [
  { id: "irrigation", en: "Irrigation", ar: "ري", hint: ["Depth, volume or pump hours", "العمق أو الحجم أو ساعات الضخ"], icon: <Droplets size={22} />, units: ["mm", "m3", "h"] },
  { id: "spraying", en: "Spray", ar: "رش", hint: ["Product, rate, waiting period", "المنتج والمعدل وفترة الأمان"], icon: <SprayCan size={22} />, units: ["l/ha", "kg/ha", "ml/ha", "g/ha"] },
  { id: "fertilizing", en: "Fertiliser", ar: "تسميد", hint: ["Product and rate", "المنتج والمعدل"], icon: <Leaf size={22} />, units: ["kg/ha", "l/ha", "t/ha"] },
  { id: "cut", en: "Forage cut", ar: "حشة علف", hint: ["Bales or tonnes", "بالات أو أطنان"], icon: <Scissors size={22} />, units: ["bales", "t", "t DM"] },
  { id: "harvest", en: "Harvest", ar: "حصاد", hint: ["Tonnes from the field", "الأطنان من الحقل"], icon: <Tractor size={22} />, units: ["t", "t/ha", "bales"] },
];
const UNIT_AR: Record<string, string> = { mm: "مم", m3: "م³", h: "ساعة", "l/ha": "لتر/هكتار", "kg/ha": "كغ/هكتار", "ml/ha": "مل/هكتار", "g/ha": "غ/هكتار", "t/ha": "طن/هكتار", bales: "بالة", t: "طن", "t DM": "طن مادة جافة" };
const today = () => new Date().toISOString().slice(0, 10);

/** One tap from the field: what was done today (or another day), saved as a finished operation with the numbers the
    weekly brief, the water use report and the spray record need. */
export function QuickLog({ field, onClose, onSaved, initialKind = null }: { field: FieldT; onClose: () => void; onSaved?: () => void; initialKind?: Kind | null }) {
  const ar = currentLang() === "ar";
  const L = (en: string, a: string) => (ar ? a : en);
  const toast = useToast();
  const [kind, setKind] = useState<Kind | null>(initialKind);
  const [f, setF] = useState({ date: today(), amount: "", unit: "", product: "", target: "", phi_days: "", reentry_h: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const k = KINDS.find((x) => x.id === kind);
  const unit = f.unit || k?.units[0] || "";
  const set = (p: Partial<typeof f>) => setF((c) => ({ ...c, ...p }));
  const save = async () => {
    if (!k) return;
    setBusy(true);
    try {
      await api(`/fields/${field.id}/log`, { body: {
        kind, date: f.date, amount: f.amount === "" ? null : Number(f.amount), unit, product: f.product || null, target: f.target || null,
        phi_days: f.phi_days === "" ? null : Number(f.phi_days), reentry_h: f.reentry_h === "" ? null : Number(f.reentry_h), notes: f.notes,
      } });
      toast(L(`${k.en} saved`, `حُفظ: ${k.ar}`));
      onSaved?.();
      onClose();
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const needsProduct = kind === "spraying" || kind === "fertilizing";
  const ok = !!k && f.amount !== "" && Number(f.amount) >= 0 && (!needsProduct || f.product.trim() !== "");
  return (
    <Modal title={k ? L(`Log ${k.en.toLowerCase()}`, `تسجيل ${k.ar}`) : L(`Log work on ${field.name}`, `سجّل عملاً في ${field.name}`)} onClose={onClose}
      footer={k ? <><Button variant="ghost" onClick={() => setKind(null)}>{L("Back", "رجوع")}</Button><Button variant="primary" loading={busy} disabled={!ok} onClick={save}>{L("Save", "حفظ")}</Button></> : undefined}>
      {!k ? (
        <div className="ql-grid" data-no-i18n>
          {KINDS.map((x) => (
            <button key={x.id} type="button" className={`ql-kind ql-kind--${x.id}`} onClick={() => { setKind(x.id); set({ unit: "" }); }}>
              <span className="ql-ico">{x.icon}</span><b>{ar ? x.ar : x.en}</b><small>{ar ? x.hint[1] : x.hint[0]}</small>
            </button>
          ))}
        </div>
      ) : (
        <div className="ql-form" data-no-i18n>
          {needsProduct && (
            <label className="ql-f ql-wide"><span>{L("Product", "المنتج")}</span>
              <input className="input" value={f.product} onChange={(e) => set({ product: e.target.value })} placeholder={kind === "spraying" ? L("Name on the label", "الاسم على الملصق") : L("e.g. Urea 46 %", "مثل يوريا 46 %")} autoFocus /></label>
          )}
          <label className="ql-f"><span>{kind === "cut" || kind === "harvest" ? L("Amount", "الكمية") : kind === "irrigation" ? L("Water", "الماء") : L("Rate", "المعدل")}</span>
            <span className="ql-amt">
              <input className="input num" inputMode="decimal" type="number" min={0} step="any" value={f.amount} onChange={(e) => set({ amount: e.target.value })} autoFocus={!needsProduct} />
              <select className="select" value={unit} onChange={(e) => set({ unit: e.target.value })} aria-label={L("Unit", "الوحدة")}>
                {k.units.map((u) => <option key={u} value={u}>{ar ? UNIT_AR[u] ?? u : u.replace("m3", "m³")}</option>)}
              </select>
            </span></label>
          <label className="ql-f"><span>{L("Date", "التاريخ")}</span><input className="input" type="date" max={today()} value={f.date} onChange={(e) => set({ date: e.target.value })} /></label>
          {kind === "spraying" && <>
            <label className="ql-f"><span>{L("Target", "الهدف")}</span><input className="input" value={f.target} onChange={(e) => set({ target: e.target.value })} placeholder={L("Pest, disease or weed", "آفة أو مرض أو حشيشة")} /></label>
            <label className="ql-f"><span>{L("Pre-harvest interval (days)", "فترة الأمان قبل الحصاد (يوم)")}</span><input className="input num" type="number" min={0} value={f.phi_days} onChange={(e) => set({ phi_days: e.target.value })} /></label>
            <label className="ql-f"><span>{L("Re-entry (hours)", "العودة للحقل (ساعة)")}</span><input className="input num" type="number" min={0} value={f.reentry_h} onChange={(e) => set({ reentry_h: e.target.value })} /></label>
          </>}
          <label className="ql-f ql-wide"><span>{L("Note", "ملاحظة")}</span><input className="input" value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
          {kind === "spraying" && f.date === today() && <p className="ql-tip ql-wide">{L("The wind, temperature and humidity of now are saved with the spray.", "تُحفظ مع الرشة الرياح والحرارة والرطوبة الآن.")}</p>}
        </div>
      )}
    </Modal>
  );
}

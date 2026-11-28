import { useState } from "react";
import { Alert, Button, Field, Input, Modal, Select } from "@/design-system/components";
import { api, type Farm, type FieldT } from "@/lib/api";
import { errorMessage } from "@/lib/hooks";
import { INFRA, L, label, STATUSES, SYSTEMS, TYPES, type Greenhouse } from "./model";

type Form = Record<string, string | string[]>;
const NUMS = ["total_area_m2", "cultivated_m2", "length_m", "width_m", "height_m", "sections", "rows", "plants"] as const;
const TEXTS = ["code", "gh_type", "structure_type", "status", "manager", "supervisor", "registered_on", "production_system", "structure_material", "roof_type", "ventilation", "shading", "notes"] as const;

const fromGh = (g?: Greenhouse): Form => {
  const f: Form = { name: g?.name ?? "", farm_id: g?.farm_id ?? "", infrastructure: g?.infrastructure ?? [] };
  for (const k of TEXTS) f[k] = (g?.[k] as string | null) ?? (k === "gh_type" ? "plastic" : k === "status" ? "active" : "");
  for (const k of NUMS) f[k] = g?.[k] != null ? String(g[k]) : "";
  return f;
};

function profileOf(f: Form) {
  const p: Record<string, unknown> = { infrastructure: f.infrastructure };
  for (const k of TEXTS) p[k] = k === "registered_on" ? (f[k] || null) : String(f[k]).trim();
  for (const k of NUMS) { const v = String(f[k]).trim(); p[k] = v === "" ? null : Number(v); }
  return p;
}

/**
 * Register a greenhouse (on an existing field, or drawn from its size at the map centre) or edit its profile.
 * General · Size · Production · Infrastructure, short groups with sensible defaults.
 */
export function GreenhouseForm({ gh, farms, fields, center, onClose, onSaved }: {
  gh?: Greenhouse; farms: Farm[]; /** fields that are not a greenhouse yet */ fields: FieldT[]; center: () => [number, number] | null; onClose: () => void; onSaved: (g: Greenhouse) => void;
}) {
  const [f, setF] = useState<Form>(() => fromGh(gh));
  const [where, setWhere] = useState<"draw" | "field">("draw");
  const [fieldId, setFieldId] = useState("");
  const [bearing, setBearing] = useState("0");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string | string[]) => setF((x) => ({ ...x, [k]: v }));
  const txt = (k: string) => String(f[k] ?? "");

  const len = Number(f.length_m), wid = Number(f.width_m);
  const drawn = where === "draw" && len > 0 && wid > 0 ? len * wid : null;

  const save = async () => {
    setErr(null);
    if (!txt("name").trim() || !txt("code").trim()) { setErr(L("Enter the name and the greenhouse ID.", "أدخل الاسم ورقم البيت.")); return; }
    for (const k of NUMS) { const v = txt(k).trim(); if (v !== "" && !(Number(v) > 0 || (Number(v) === 0 && ["sections", "rows", "plants"].includes(k)))) { setErr(L("Sizes and counts must be positive numbers.", "يجب أن تكون المقاسات والأعداد أرقاماً موجبة.")); return; } }
    if (Number(f.cultivated_m2) > 0 && Number(f.total_area_m2) > 0 && Number(f.cultivated_m2) > Number(f.total_area_m2)) { setErr(L("The cultivated area cannot exceed the total area.", "لا يمكن أن تتجاوز المساحة المزروعة المساحة الكلية.")); return; }
    const profile = profileOf(f);
    setBusy(true);
    try {
      let g: Greenhouse;
      if (gh) {
        g = await api<Greenhouse>(`/greenhouses/${gh.field_id}`, { method: "PATCH", body: { name: txt("name").trim(), farm_id: txt("farm_id") || null, profile } });
      } else {
        const body: Record<string, unknown> = { ...profile, name: txt("name").trim(), farm_id: txt("farm_id") || null };
        if (where === "field") {
          if (!fieldId) { setErr(L("Choose the field.", "اختر الحقل.")); setBusy(false); return; }
          body.field_id = fieldId;
        } else {
          const c = center();
          if (!(len > 0 && wid > 0)) { setErr(L("Enter the length and width to draw it.", "أدخل الطول والعرض لرسمه.")); setBusy(false); return; }
          if (!c) { setErr(L("The map is not ready yet.", "الخريطة غير جاهزة بعد.")); setBusy(false); return; }
          body.center = c; body.bearing = Number(bearing) || 0;
        }
        g = await api<Greenhouse>("/greenhouses", { body });
      }
      onSaved(g);
    } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };

  const opt = (list: { id: string }[], blank?: string) => [...(blank != null ? [{ value: "", label: blank }] : []), ...list.map((o) => ({ value: o.id, label: label(list as never, o.id) }))];
  const num = (k: string, lab: string, step = "any") => (
    <Field label={lab}><Input type="number" inputMode="decimal" min={0} step={step} value={txt(k)} onChange={(e) => set(k, e.target.value)} name={k} /></Field>
  );

  return (
    <Modal wide title={gh ? L("Edit greenhouse", "تعديل البيت المحمي") : L("Register a greenhouse", "تسجيل بيت محمي")} onClose={onClose}
      footer={<><Button onClick={onClose}>{L("Cancel", "إلغاء")}</Button><Button variant="primary" loading={busy} onClick={() => void save()}>{gh ? L("Save", "حفظ") : L("Register", "تسجيل")}</Button></>}>
      <div className="gh-form" data-no-i18n>
        <section>
          <h3>{L("General", "عام")}</h3>
          <div className="gh-grid">
            <Field label={L("Name", "الاسم")}><Input value={txt("name")} onChange={(e) => set("name", e.target.value)} name="name" autoFocus /></Field>
            <Field label={L("Greenhouse ID", "رقم البيت")}><Input value={txt("code")} onChange={(e) => set("code", e.target.value)} name="code" placeholder="GH-07" /></Field>
            <Field label={L("Farm", "المزرعة")}><Select value={txt("farm_id")} onChange={(e) => set("farm_id", e.target.value)} name="farm_id" options={[{ value: "", label: L("Without farm", "بدون مزرعة") }, ...farms.map((x) => ({ value: x.id, label: x.name }))]} /></Field>
            <Field label={L("Type", "النوع")}><Select value={txt("gh_type")} onChange={(e) => set("gh_type", e.target.value)} name="gh_type" options={opt(TYPES)} /></Field>
            <Field label={L("Status", "الحالة")}><Select value={txt("status")} onChange={(e) => set("status", e.target.value)} name="status" options={opt(STATUSES)} /></Field>
            <Field label={L("Registered on", "تاريخ التسجيل")}><Input type="date" value={txt("registered_on")} onChange={(e) => set("registered_on", e.target.value)} name="registered_on" /></Field>
            <Field label={L("Manager", "المدير")}><Input value={txt("manager")} onChange={(e) => set("manager", e.target.value)} name="manager" /></Field>
            <Field label={L("Supervisor", "المشرف")}><Input value={txt("supervisor")} onChange={(e) => set("supervisor", e.target.value)} name="supervisor" /></Field>
          </div>
        </section>

        {!gh && (
          <section>
            <h3>{L("Boundary", "الحدود")}</h3>
            <div className="seg gh-seg">
              <button type="button" aria-pressed={where === "draw"} onClick={() => setWhere("draw")}>{L("Draw from its size", "ارسمه من مقاساته")}</button>
              <button type="button" aria-pressed={where === "field"} onClick={() => setWhere("field")}>{L("An existing field", "حقل موجود")}</button>
            </div>
            {where === "field" ? (
              <Field label={L("Field", "الحقل")} hint={L("The greenhouse takes the field's boundary, crops, operations and notes.", "يأخذ البيت حدود الحقل ومحاصيله وعملياته وملاحظاته.")}>
                <Select value={fieldId} onChange={(e) => setFieldId(e.target.value)} name="field_id" options={[{ value: "", label: L("Choose…", "اختر…") }, ...fields.map((x) => ({ value: x.id, label: x.name }))]} />
              </Field>
            ) : (
              <p className="subtle gh-hint">{L("A rectangle of the length and width below, centred on the middle of the map.", "مستطيل بالطول والعرض أدناه، في وسط الخريطة.")}</p>
            )}
          </section>
        )}

        <section>
          <h3>{L("Size", "المقاسات")}</h3>
          <div className="gh-grid gh-grid--4">
            {num("length_m", L("Length, m", "الطول، م"))}
            {num("width_m", L("Width, m", "العرض، م"))}
            {num("height_m", L("Height, m", "الارتفاع، م"))}
            {!gh && where === "draw" && <Field label={L("Direction of the length, °", "اتجاه الطول، °")}><Input type="number" min={0} max={359} value={bearing} onChange={(e) => setBearing(e.target.value)} name="bearing" /></Field>}
            {num("total_area_m2", L("Total area, m²", "المساحة الكلية، م²"))}
            {num("cultivated_m2", L("Cultivated area, m²", "المساحة المزروعة، م²"))}
            {num("sections", L("Sections", "الأقسام"), "1")}
            {num("rows", L("Rows", "الخطوط"), "1")}
            {num("plants", L("Plants", "النباتات"), "1")}
          </div>
          {drawn != null && <p className="subtle gh-hint num">{L(`Drawn area ${Math.round(drawn).toLocaleString()} m²; the total area is taken from it when left empty.`, `المساحة المرسومة ${Math.round(drawn).toLocaleString()} م²، وتُعتمد مساحةً كلية إن تُركت فارغة.`)}</p>}
        </section>

        <section>
          <h3>{L("Production", "الإنتاج")}</h3>
          <div className="gh-grid">
            <Field label={L("Production system", "نظام الإنتاج")}><Select value={txt("production_system")} onChange={(e) => set("production_system", e.target.value)} name="production_system" options={opt(SYSTEMS, "—")} /></Field>
            <Field label={L("Structure", "الهيكل")}><Input value={txt("structure_type")} onChange={(e) => set("structure_type", e.target.value)} name="structure_type" placeholder={L("Gothic arch, Venlo…", "قوس قوطي، فينلو…")} /></Field>
            <Field label={L("Frame material", "مادة الهيكل")}><Input value={txt("structure_material")} onChange={(e) => set("structure_material", e.target.value)} name="structure_material" /></Field>
            <Field label={L("Roof / cover", "السقف / الغطاء")}><Input value={txt("roof_type")} onChange={(e) => set("roof_type", e.target.value)} name="roof_type" /></Field>
            <Field label={L("Ventilation", "التهوية")}><Input value={txt("ventilation")} onChange={(e) => set("ventilation", e.target.value)} name="ventilation" /></Field>
            <Field label={L("Shading", "التظليل")}><Input value={txt("shading")} onChange={(e) => set("shading", e.target.value)} name="shading" /></Field>
          </div>
        </section>

        <section>
          <h3>{L("Infrastructure", "البنية التحتية")}</h3>
          <div className="gh-chips" role="group" aria-label={L("Infrastructure", "البنية التحتية")}>
            {INFRA.map((o) => {
              const on = (f.infrastructure as string[]).includes(o.id);
              return <button key={o.id} type="button" className="gh-chip" aria-pressed={on}
                onClick={() => set("infrastructure", on ? (f.infrastructure as string[]).filter((x) => x !== o.id) : [...(f.infrastructure as string[]), o.id])}>{L(o.en, o.ar)}</button>;
            })}
          </div>
          <Field label={L("Notes", "ملاحظات")}><textarea className="input gh-notes" rows={3} value={txt("notes")} onChange={(e) => set("notes", e.target.value)} name="notes" /></Field>
        </section>
        {err && <Alert tone="error">{err}</Alert>}
      </div>
    </Modal>
  );
}

import { Download, ExternalLink, FileText, Map as MapIcon, MoreHorizontal, Pencil, Trash2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { askConfirm } from "@/design-system/confirm";
import { Alert, Button, Select, Tabs, useToast } from "@/design-system/components";
import { Floating } from "@/design-system/Floating";
import { FieldThumb } from "@/features/fields/FieldExplorer";
import { api, download, imageUrl, releaseImageUrl, type Farm, type FieldT, type Note, type Operation } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { t } from "@/lib/i18n";
import { CATEGORIES, INFRA, L, label, m2, n, STATUS_COLOR, STATUSES, SYSTEMS, TYPES, type Attachment, type Greenhouse } from "./model";

type Page = "overview" | "profile" | "files";

/** One greenhouse: header like the field page (thumb, title, facts, actions), then Overview · Profile · Files. */
export function GreenhousePage({ gh, field, farms, canWrite, onEdit, onShowMap, onClose, onChanged, onDeleted }: {
  gh: Greenhouse; field: FieldT | undefined; farms: Farm[]; canWrite: boolean;
  onEdit: () => void; onShowMap: () => void; onClose: () => void; onChanged: () => void; onDeleted: () => void;
}) {
  const nav = useNavigate();
  const toast = useToast();
  const [page, setPage] = useState<Page>("overview");
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const farm = farms.find((f) => f.id === gh.farm_id);

  const remove = async () => {
    setMenu(false);
    if (!(await askConfirm(L(`Remove the greenhouse profile of ${gh.code}? Its files are deleted; the field, its crops and operations stay.`, `إزالة ملف البيت ${gh.code}؟ تُحذف ملفاته، ويبقى الحقل ومحاصيله وعملياته.`), { confirmLabel: L("Remove", "إزالة") }))) return;
    try { await api(`/greenhouses/${gh.field_id}`, { method: "DELETE" }); toast(L("Greenhouse removed", "أزيل البيت المحمي")); onDeleted(); }
    catch (e) { toast(errorMessage(e), true); }
  };

  const tabs: { id: Page; label: string }[] = [
    { id: "overview", label: L("Overview", "نظرة عامة") }, { id: "profile", label: L("Profile", "الملف") },
    { id: "files", label: gh.files ? L(`Files · ${gh.files}`, `الملفات · ${gh.files}`) : L("Files", "الملفات") },
  ];

  return (
    <div className="fdx fdx--page gh-page" data-no-i18n>
      <header className="fdx-head">
        <div className="fdx-title-row">
          {field && <span className="fdx-thumb"><FieldThumb field={field} size={46} /></span>}
          <div className="grow" style={{ minWidth: 0 }}>
            <h2 className="fdx-title truncate" title={gh.name}><span className="gh-code num">{gh.code}</span> {gh.name}</h2>
            <div className="fdx-meta num">
              {gh.location_id && <span className="fdx-loc" dir="ltr" title={L("Location ID", "رمز الموقع")}>{gh.location_id}</span>}
              <span className="gh-status"><i style={{ background: STATUS_COLOR[gh.status] }} />{label(STATUSES, gh.status)}</span>
              <span>{label(TYPES, gh.gh_type)}</span>
              <span>{m2(gh.total_area_m2 ?? gh.area_m2)}</span>
              {farm && <span className="fdx-hide-sm">{farm.name}</span>}
            </div>
          </div>
          <div className="fdx-actions" ref={menuRef}>
            {canWrite && <button type="button" className="fdx-act" onClick={onEdit}><Pencil size={18} /><span>{L("Edit", "تعديل")}</span></button>}
            <button type="button" className="fdx-act" onClick={() => nav(`/fields/${gh.field_id}`)} title={L("Crops, operations, imagery and notes of this greenhouse's field", "محاصيل وعمليات وصور وملاحظات حقل هذا البيت")}><ExternalLink size={18} /><span>{L("Field page", "صفحة الحقل")}</span></button>
            <button type="button" className="wx-icon-btn" title={L("Show on the map", "إظهار على الخريطة")} aria-label={L("Show on the map", "إظهار على الخريطة")} onClick={onShowMap}><MapIcon size={17} /></button>
            <button type="button" className="wx-icon-btn" aria-label={L("More actions", "إجراءات أخرى")} aria-expanded={menu} onClick={() => setMenu((m) => !m)}><MoreHorizontal size={18} /></button>
            <button type="button" className="wx-icon-btn" title={L("Close", "إغلاق")} aria-label={L("Close greenhouse", "إغلاق البيت")} onClick={onClose}><X size={19} /></button>
            <Floating anchor={menuRef} open={menu} onClose={() => setMenu(false)} align="end" className="wx-pop fdx-menu" label={L("Greenhouse actions", "إجراءات البيت")}>
              {canWrite && <button type="button" role="menuitem" onClick={() => { setMenu(false); onEdit(); }}><Pencil size={14} /> {L("Edit", "تعديل")}</button>}
              <button type="button" role="menuitem" onClick={() => { setMenu(false); nav(`/fields/${gh.field_id}`); }}><ExternalLink size={14} /> {L("Field page", "صفحة الحقل")}</button>
              {canWrite && <><hr /><button type="button" role="menuitem" className="danger" onClick={() => void remove()}><Trash2 size={14} /> {L("Remove greenhouse", "إزالة البيت المحمي")}</button></>}
            </Floating>
          </div>
        </div>
        <div className="fdx-tabs"><Tabs tabs={tabs} value={page} onChange={setPage} /></div>
      </header>
      <div className="fdx-body fdx-body--page gh-body" key={page}>
        {page === "overview" ? <Overview gh={gh} onFiles={() => setPage("files")} />
          : page === "profile" ? <Profile gh={gh} farm={farm} canWrite={canWrite} onEdit={onEdit} />
          : <Files gh={gh} canWrite={canWrite} onChanged={onChanged} />}
      </div>
    </div>
  );
}

function Overview({ gh, onFiles }: { gh: Greenhouse; onFiles: () => void }) {
  const ops = useApi<Operation[]>(`/operations?field_id=${gh.field_id}`);
  const notes = useApi<Note[]>(`/notes?field_id=${gh.field_id}&status=open`);
  const today = new Date().toISOString().slice(0, 10);
  const open = (ops.data ?? []).filter((o) => o.status !== "done" && o.status !== "completed" && !o.completed_date)
    .sort((a, b) => (a.planned_date ?? "9").localeCompare(b.planned_date ?? "9")).slice(0, 6);
  const done = (ops.data ?? []).filter((o) => o.completed_date).sort((a, b) => (b.completed_date ?? "").localeCompare(a.completed_date ?? "")).slice(0, 4);
  return (
    <div className="gh-ov">
      <div className="gh-kpis">
        <div><small>{L("Total area", "المساحة الكلية")}</small><b className="num">{m2(gh.total_area_m2 ?? gh.area_m2)}</b></div>
        <div><small>{L("Cultivated", "المزروعة")}</small><b className="num">{m2(gh.cultivated_m2)}</b></div>
        <div><small>{L("Plants", "النباتات")}</small><b className="num">{n(gh.plants)}</b></div>
        <div><small>{L("Plants per m²", "نبات لكل م²")}</small><b className="num">{n(gh.plant_density)}</b></div>
      </div>
      <section className="gh-card">
        <h3>{L("Planned operations", "العمليات المخططة")}</h3>
        {ops.error ? <Alert tone="error">{errorMessage(ops.error)}</Alert> : !ops.data ? <div className="sn-skel" />
          : !open.length ? <p className="subtle">{L("Nothing planned. Plan operations on the field page.", "لا شيء مخطط. خطّط العمليات من صفحة الحقل.")}</p>
          : <ul className="gh-rows">{open.map((o) => (
            <li key={o.id}><span className="gh-row-kind">{t(o.kind[0].toUpperCase() + o.kind.slice(1))}</span>
              <span className={`num subtle ${o.planned_date && o.planned_date < today ? "gh-late" : ""}`}>{o.planned_date ?? L("No date", "بدون تاريخ")}</span></li>))}</ul>}
        {done.length > 0 && <>
          <h4>{L("Last done", "آخر ما نُفّذ")}</h4>
          <ul className="gh-rows">{done.map((o) => <li key={o.id}><span className="gh-row-kind">{t(o.kind[0].toUpperCase() + o.kind.slice(1))}</span><span className="num subtle">{o.completed_date}</span></li>)}</ul>
        </>}
      </section>
      <section className="gh-card">
        <h3>{L("Open notes", "ملاحظات مفتوحة")}</h3>
        {!notes.data ? <div className="sn-skel" /> : !notes.data.length ? <p className="subtle">{L("No open notes.", "لا توجد ملاحظات مفتوحة.")}</p>
          : <ul className="gh-rows">{notes.data.slice(0, 5).map((x) => <li key={x.id}><span className="truncate">{x.text || x.subcategory || x.category}</span><span className="num subtle">{(x.observed_at ?? x.created_at).slice(0, 10)}</span></li>)}</ul>}
      </section>
      <section className="gh-card">
        <h3>{L("Infrastructure", "البنية التحتية")}</h3>
        {gh.infrastructure.length ? <div className="gh-chips">{gh.infrastructure.map((i) => <span key={i} className="gh-chip is-static">{label(INFRA, i)}</span>)}</div>
          : <p className="subtle">{L("Not recorded.", "غير مسجّلة.")}</p>}
        <button type="button" className="gh-link" onClick={onFiles}>{gh.files ? L(`${gh.files} file(s) attached`, `${gh.files} ملف مرفق`) : L("Attach photos and drawings", "أرفق صوراً ومخططات")}</button>
      </section>
    </div>
  );
}

function Profile({ gh, farm, canWrite, onEdit }: { gh: Greenhouse; farm?: Farm; canWrite: boolean; onEdit: () => void }) {
  const rows: [string, string][][] = [
    [[L("Greenhouse ID", "رقم البيت"), gh.code], [L("Name", "الاسم"), gh.name], [L("Farm", "المزرعة"), farm?.name ?? "—"], [L("Type", "النوع"), label(TYPES, gh.gh_type)],
      [L("Status", "الحالة"), label(STATUSES, gh.status)], [L("Registered on", "تاريخ التسجيل"), gh.registered_on ?? "—"], [L("Manager", "المدير"), gh.manager || "—"], [L("Supervisor", "المشرف"), gh.supervisor || "—"]],
    [[L("Length", "الطول"), n(gh.length_m, " m")], [L("Width", "العرض"), n(gh.width_m, " m")], [L("Height", "الارتفاع"), n(gh.height_m, " m")], [L("Mapped area", "المساحة على الخريطة"), m2(gh.area_m2)],
      [L("Total area", "المساحة الكلية"), m2(gh.total_area_m2)], [L("Cultivated area", "المساحة المزروعة"), m2(gh.cultivated_m2)], [L("Sections", "الأقسام"), n(gh.sections)], [L("Rows", "الخطوط"), n(gh.rows)], [L("Plants", "النباتات"), n(gh.plants)]],
    [[L("Production system", "نظام الإنتاج"), gh.production_system ? label(SYSTEMS, gh.production_system) : "—"], [L("Structure", "الهيكل"), gh.structure_type || "—"], [L("Frame material", "مادة الهيكل"), gh.structure_material || "—"],
      [L("Roof / cover", "السقف / الغطاء"), gh.roof_type || "—"], [L("Ventilation", "التهوية"), gh.ventilation || "—"], [L("Shading", "التظليل"), gh.shading || "—"]],
  ];
  return (
    <div className="gh-ov">
      {rows.map((grp, i) => <dl key={i} className="gh-facts">{grp.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="num">{v}</dd></div>)}</dl>)}
      {gh.notes && <section className="gh-card"><h3>{L("Notes", "ملاحظات")}</h3><p className="gh-pre">{gh.notes}</p></section>}
      {canWrite && <div><Button icon={<Pencil size={15} />} onClick={onEdit}>{L("Edit profile", "تعديل الملف")}</Button></div>}
    </div>
  );
}

const ACCEPT = ".jpg,.jpeg,.png,.webp,.heic,.pdf,.csv,.xlsx,.xls,.docx,.doc,.dwg,.dxf";
const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

function Files({ gh, canWrite, onChanged }: { gh: Greenhouse; canWrite: boolean; onChanged: () => void }) {
  const toast = useToast();
  const files = useApi<Attachment[]>(`/greenhouses/${gh.field_id}/files`);
  const [cat, setCat] = useState("photo");
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    try {
      for (const file of Array.from(list)) {
        const form = new FormData();
        form.append("file", file); form.append("category", cat); form.append("caption", caption.trim());
        await api(`/greenhouses/${gh.field_id}/files`, { form });
      }
      setCaption(""); void files.reload(); onChanged();
      toast(L(`${list.length} file(s) attached`, `أُرفق ${list.length} ملف`));
    } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  };
  const del = async (a: Attachment) => {
    if (!(await askConfirm(L(`Delete ${a.filename}?`, `حذف ${a.filename}؟`), { confirmLabel: L("Delete", "حذف") }))) return;
    try { await api(a.url.replace(/^\/api\/v1/, ""), { method: "DELETE" }); void files.reload(); onChanged(); } catch (e) { toast(errorMessage(e), true); }
  };
  return (
    <div className="gh-ov">
      {canWrite && (
        <div className="gh-upload">
          <Select aria-label={L("Category", "الفئة")} value={cat} onChange={(e) => setCat(e.target.value)} options={CATEGORIES.map((c) => ({ value: c.id, label: label(CATEGORIES, c.id) }))} />
          <input className="input" value={caption} onChange={(e) => setCaption(e.target.value)} placeholder={L("Caption", "وصف")} aria-label={L("Caption", "وصف")} maxLength={300} />
          <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => void upload(e.target.files)} data-testid="gh-file-input" />
          <Button variant="primary" icon={<Upload size={15} />} loading={busy} onClick={() => input.current?.click()}>{L("Upload", "رفع")}</Button>
        </div>
      )}
      {files.error ? <Alert tone="error">{errorMessage(files.error)}</Alert> : !files.data ? <div className="sn-skel" />
        : !files.data.length ? <p className="subtle">{L("No files yet. Photos, PDF, Excel, Word and DWG / DXF drawings up to the upload limit.", "لا توجد ملفات بعد. صور وPDF وExcel وWord ومخططات DWG / DXF حتى حد الرفع.")}</p>
        : <ul className="gh-files">{files.data.map((a) => <FileItem key={a.id} a={a} canWrite={canWrite} onDelete={() => void del(a)} />)}</ul>}
    </div>
  );
}

function FileItem({ a, canWrite, onDelete }: { a: Attachment; canWrite: boolean; onDelete: () => void }) {
  const img = a.content_type.startsWith("image/") && a.content_type !== "image/heic" && !a.content_type.includes("dwg");
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!img) return;
    let live = true;
    imageUrl(a.url).then((u) => live && setSrc(u)).catch(() => undefined);
    return () => { live = false; releaseImageUrl(a.url); };
  }, [a.url, img]);
  return (
    <li className="gh-file">
      <span className="gh-file-thumb">{src ? <img src={src} alt={a.caption || a.filename} /> : <FileText size={22} aria-hidden />}</span>
      <span className="gh-file-text">
        <b className="truncate" title={a.filename}>{a.caption || a.filename}</b>
        <small className="subtle num truncate">{[label(CATEGORIES, a.category), a.caption ? a.filename : null, size(a.size), a.created_at.slice(0, 10)].filter(Boolean).join(" · ")}</small>
      </span>
      <button type="button" className="sn-icon" aria-label={L(`Download ${a.filename}`, `تنزيل ${a.filename}`)} title={L("Download", "تنزيل")} onClick={() => void download(a.url.replace(/^\/api\/v1/, ""), a.filename)}><Download size={15} /></button>
      {canWrite && <button type="button" className="sn-icon" aria-label={L(`Delete ${a.filename}`, `حذف ${a.filename}`)} title={L("Delete", "حذف")} onClick={onDelete}><Trash2 size={15} /></button>}
    </li>
  );
}

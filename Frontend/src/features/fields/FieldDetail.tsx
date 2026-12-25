import { currentLang, t } from "@/lib/i18n";
import { refreshFieldObservations } from "./useFieldIndexObservations";
import { Floating } from "@/design-system/Floating";
import { useNavigate } from "react-router-dom";
import { Archive, ArchiveRestore, ArrowLeft, Database, Download, Droplets, FileDown, FileText, FlaskConical, Gauge, Grid3x3, Tractor, Wheat, Map as MapIcon, MoreHorizontal, Pencil, Scissors, Shapes, Shovel, Trash2, Upload, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Badge, Tabs, useToast } from "@/design-system/components";
import { api, download, type Farm, type FieldGroup, type FieldT, type Season, type ZoneMapT } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ha } from "@/lib/format";
import { errorMessage, useApi } from "@/lib/hooks";
import { FieldThumb } from "./FieldExplorer";
import { ConfirmDialog, FieldAttributesModal, STATUS_LABEL } from "./FieldModals";
import type { RxKind } from "./tabs/RxEditor";
import { StatusPage } from "./tabs/StatusPage";
import { useWorkspace } from "./workspace";

// the field's pages and tools load the first time they open: the map and the Status page come first
const CreateVraModal = lazy(() => import("./tabs/CreateVra").then((m) => ({ default: m.CreateVraModal })));
const NotesTab = lazy(() => import("./tabs/NotesTab").then((m) => ({ default: m.NotesTab })));
const RxTool = lazy(() => import("./tabs/RxTool").then((m) => ({ default: m.RxTool })));
const SamplingTab = lazy(() => import("./tabs/SamplingTab").then((m) => ({ default: m.SamplingTab })));
const IrrigationPage = lazy(() => import("./tabs/IrrigationPage").then((m) => ({ default: m.IrrigationPage })));
const MachineryPage = lazy(() => import("./tabs/MachineryPage").then((m) => ({ default: m.MachineryPage })));
const YieldTab = lazy(() => import("./tabs/YieldTab").then((m) => ({ default: m.YieldTab })));
const ZonesTab = lazy(() => import("./tabs/ZonesTab").then((m) => ({ default: m.ZonesTab })));
const SpectralLab = lazy(() => import("./tabs/SpectralLab").then((m) => ({ default: m.SpectralLab })));
const DataPage = lazy(() => import("./tabs/FieldPages").then((m) => ({ default: m.DataPage })));
const ReportPage = lazy(() => import("./tabs/FieldPages").then((m) => ({ default: m.ReportPage })));
const RxGallery = lazy(() => import("./tabs/FieldPages").then((m) => ({ default: m.RxGallery })));

export type SheetSize = "peek" | "half" | "full";

/** Deep-link targets (bulk bar, explorer, notifications…). */
export type FieldDetailTab = "overview" | "status" | "zones" | "rx" | "sampling" | "notes" | "operations" | "yield" | "reports" | "irrigation";

/** OneSoil-style field page tabs (wide panel). */
type Page = "status" | "report" | "rx" | "water" | "machinery" | "spectral" | "data" | "yield";
/** Work that needs the map next to it: the panel narrows to a side column while it is open. */
type Tool = { kind: "zones" } | { kind: "rx"; selId?: string; zm?: string; isNew?: boolean; rxKind?: RxKind } | { kind: "sampling" } | { kind: "notes" } | { kind: "machinery"; sel?: string };

// Spectral lab is opened from the field's ⋯ menu, not a tab of its own
const PAGES: { id: Page; label: string; icon: ReactNode }[] = [
  { id: "status", label: "Status", icon: <Gauge size={17} aria-hidden /> },
  { id: "report", label: "Field report", icon: <FileText size={17} aria-hidden /> },
  { id: "rx", label: "Prescription maps", icon: <Grid3x3 size={17} aria-hidden /> },
  { id: "water", label: "Irrigation", icon: <Droplets size={17} aria-hidden /> },
  { id: "machinery", label: "Machinery", icon: <Tractor size={17} aria-hidden /> },
  { id: "data", label: "Data", icon: <Database size={17} aria-hidden /> },
  { id: "yield", label: "Yield analysis", icon: <Wheat size={17} aria-hidden /> },
];
const TOOL_TITLE: Record<Tool["kind"], string> = { zones: "Productivity zones", rx: "Prescription map", sampling: "Soil sampling", notes: "Scouting notes", machinery: "Machinery" };
const BACK_TO: Record<Tool["kind"], Page> = { zones: "report", rx: "rx", sampling: "data", notes: "data", machinery: "machinery" };

function fromDeepLink(t: FieldDetailTab | undefined): { page: Page; tool: Tool | null } {
  switch (t) {
    case "zones": return { page: "report", tool: { kind: "zones" } };
    case "rx": return { page: "rx", tool: null };
    case "sampling": return { page: "data", tool: { kind: "sampling" } };
    case "notes": return { page: "data", tool: { kind: "notes" } };
    case "operations": case "reports": return { page: "data", tool: null };
    case "yield": return { page: "yield", tool: null };
    case "irrigation": return { page: "water", tool: null };
    default: return { page: "status", tool: null };
  }
}

type Props = {
  field: FieldT;
  fields: FieldT[];
  seasons: Season[];
  farms: Farm[];
  groups: FieldGroup[];
  startTab?: FieldDetailTab;
  onClose: () => void;
  onDeselect: () => void;
  onDeleted: () => void;
  onChanged: () => void;
  onSplit: (created: FieldT[]) => void;
  onGroupsChanged: () => void;
  /** Wide page · side column (a tool that needs the map) · VRA workspace (editor left, rate | source maps). */
  onLayout?: (layout: "wide" | "side" | "vra") => void;
  /** Phone bottom-sheet size (ignored on wider screens). */
  sheet?: SheetSize;
  onSheet?: (s: SheetSize) => void;
};

const UP: Record<SheetSize, SheetSize> = { peek: "half", half: "full", full: "full" };
const DOWN: Record<SheetSize, SheetSize> = { peek: "peek", half: "peek", full: "half" };

/** Grab handle of the phone bottom sheet: tap cycles peek → half → full → peek, swipe up/down resizes. */
function SheetHandle({ sheet, onSheet }: { sheet: SheetSize; onSheet: (s: SheetSize) => void }) {
  const y0 = useRef<number | null>(null);
  return (
    <button type="button" className="fdx-handle" aria-label={sheet === "full" ? "Collapse details" : "Expand details"}
      onPointerDown={(e) => { y0.current = e.clientY; (e.target as HTMLElement).setPointerCapture?.(e.pointerId); }}
      onPointerUp={(e) => {
        const dy = y0.current == null ? 0 : e.clientY - y0.current;
        y0.current = null;
        if (dy < -24) onSheet(UP[sheet]);
        else if (dy > 24) onSheet(DOWN[sheet]);
        else onSheet(sheet === "full" ? "peek" : UP[sheet]);
      }}>
      <span />
    </button>
  );
}

export function FieldDetail({ field, fields, seasons, farms, groups, startTab, onClose, onDeselect, onDeleted, onChanged, onSplit, onGroupsChanged, onLayout, sheet = "half", onSheet }: Props) {
  const init = fromDeepLink(startTab);
  const [page, setPage] = useState<Page>(init.page);
  const [tool, setToolMode] = useState<Tool | null>(init.tool);
  const [menu, setMenu] = useState(false);
  const [modal, setModal] = useState<"attrs" | "crop" | "delete" | "vra" | null>(null);
  const { can, has } = useAuth();
  const toast = useToast();
  /** an action the plan does not include says so (and where to upgrade) instead of failing after the work is done */
  const gated = (feature: string, plan: string, label: string, run: () => void) => () =>
    (has(feature) ? run() : toast(`${label} is included in the ${plan} plan — see Billing to upgrade`));
  const nav = useNavigate();
  const { setTool } = useWorkspace();
  const menuRef = useRef<HTMLDivElement>(null);
  const zms = useApi<ZoneMapT[]>(`/fields/${field.id}/zone-maps`, [field.id, tool?.kind]);
  const crop = field.crops[0];
  const farm = farms.find((f) => f.id === field.farm_id);
  const group = groups.find((g) => g.id === field.group_id);
  const season = seasons.find((s) => s.id === crop?.season_id);
  const write = can("fields:write");

  useEffect(() => { if (startTab) { const d = fromDeepLink(startTab); setPage(d.page); setToolMode(d.tool); } }, [startTab]);
  /** Zones, soil sampling and scouting notes open inside the wide field page (under its tabs), not as a narrow side column. */
  const pageTool = tool != null && (tool.kind === "zones" || tool.kind === "sampling" || tool.kind === "notes");
  const side = tool != null && !pageTool;
  useEffect(() => { onLayout?.(!side ? "wide" : tool!.kind === "rx" ? "vra" : "side"); }, [side, tool, onLayout]);

  const openTool = (t: Tool) => { setToolMode(t); if (sheet === "peek") onSheet?.("half"); };
  const run = async (fn: () => Promise<void>) => { setMenu(false); try { await fn(); } catch (e) { toast(errorMessage(e), true); } };
  const editBoundary = () => {
    setMenu(false);
    setToolMode(null);
    onClose();
    setTool({
      kind: "edit", label: `Editing ${field.name}`, geometry: field.geometry, fieldId: field.id,
      onSave: async (g) => {
        try {
          await api(`/fields/${field.id}`, { method: "PATCH", body: { geometry: g } });
          setTool(null);
          refreshFieldObservations(field.id); toast("Boundary saved — satellite statistics will be recomputed for the new shape");
          onChanged();
        } catch (e) { toast(errorMessage(e), true); }
      },
    });
  };
  const split = () => {
    setMenu(false);
    onClose();
    setTool({
      kind: "line", label: `Draw a line across ${field.name}`,
      onLine: async (line) => {
        try {
          const created = await api<FieldT[]>(`/fields/${field.id}/split`, { body: { line } });
          setTool(null);
          onSplit(created);
        } catch (e) { toast(errorMessage(e), true); }
      },
    });
  };
  const setStatus = (status: FieldT["status"]) => run(async () => {
    await api(`/fields/${field.id}`, { method: "PATCH", body: { status } });
    toast(status === "archived" ? "Field archived — find it with the Archived filter" : "Field restored");
    onChanged();
  });
  const exportField = (fmt: "geojson" | "shp") => run(() => download(`/fields/${field.id}/export?format=${fmt}`, `${field.name}.${fmt === "shp" ? "zip" : "geojson"}`));
  const newRx = () => setModal("vra");

  return (
    <>
      <div className={`fdx ${side ? "fdx--tool" : "fdx--page"} ${tool?.kind === "rx" ? "fdx--vra" : ""}`}>
        {onSheet && <SheetHandle sheet={sheet} onSheet={onSheet} />}
        <header className="fdx-head" onClick={(e) => { if (sheet === "peek" && onSheet && !(e.target as HTMLElement).closest("button")) onSheet("half"); }}>
          {side && tool && (
            <button type="button" className="fdx-back" onClick={() => { setPage(BACK_TO[tool.kind]); setToolMode(null); }}>
              <ArrowLeft size={15} /> {PAGES.find((p) => p.id === BACK_TO[tool.kind])!.label}
            </button>
          )}
          <div className="fdx-title-row">
            {!side && <span className="fdx-thumb"><FieldThumb field={field} size={46} /></span>}
            <div className="grow" style={{ minWidth: 0 }}>
              <h2 className="fdx-title truncate" title={field.name}>{side && tool ? `${TOOL_TITLE[tool.kind]} · ${field.name}` : field.name}</h2>
              <div className="fdx-meta num">
                {field.location_id && <span className="fdx-loc" dir="ltr" title={currentLang() === "ar" ? "رمز الموقع" : "Location ID"}>{field.location_id}</span>}
                <span>{ha(field.area_ha, 2)}{crop ? `, ${crop.crop}${crop.variety ? ` · ${crop.variety}` : ""}` : (currentLang() === "ar" ? "، " : ", ") + t("No crop")}</span>
                {season && <span>{season.name}</span>}
                {farm && <span className="fdx-hide-sm">{farm.name}</span>}
                {field.status !== "active" && <Badge tone={field.status === "archived" ? "danger" : "warn"}>{STATUS_LABEL[field.status]}</Badge>}
                {group && <span className="fdx-group" style={{ borderColor: group.color, color: group.color }}>{group.name}</span>}
              </div>
            </div>
            <div className="fdx-actions" ref={menuRef}>
              {!side && can("prescriptions:write") && <button type="button" className="fdx-act" onClick={gated("prescriptions", "Professional", "Prescription maps", () => { setPage("rx"); newRx(); })}><MapIcon size={18} /><span>Prescription map</span></button>}
              {!side && can("analysis:run") && <button type="button" className="fdx-act" onClick={gated("sampling", "Professional", "Soil sampling", () => { setPage("data"); openTool({ kind: "sampling" }); })}><Shovel size={18} /><span>Soil sampling map</span></button>}
              {!side && write && <button type="button" className="fdx-act" onClick={() => { setToolMode(null); setPage("data"); }} title="Import EC, soil lab results, as-applied or yield files"><Upload size={18} /><span>Upload data</span></button>}
              <button type="button" className="wx-icon-btn" title="Show the field on the map" aria-label="Show on map" onClick={onClose}><MapIcon size={17} /></button>
              <button type="button" className="wx-icon-btn" aria-label="More actions" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><MoreHorizontal size={18} /></button>
              <button type="button" className="wx-icon-btn" title="Close field (Esc)" aria-label="Close field" onClick={onDeselect}><X size={19} /></button>
              <Floating anchor={menuRef} open={menu} onClose={() => setMenu(false)} align="end" className="wx-pop fdx-menu" label="Field actions">
                  <button type="button" role="menuitem" onClick={() => { setMenu(false); setToolMode(null); setPage("spectral"); if (sheet === "peek") onSheet?.("half"); }}><FlaskConical size={14} /> Spectral lab</button>
                  <hr />
                  {write && <button type="button" role="menuitem" onClick={() => { setMenu(false); nav(`/manage/${field.id}`, { state: { back: `/fields/${field.id}` } }); }}><Pencil size={14} /> Field settings</button>}
                  {write && <button type="button" role="menuitem" onClick={editBoundary}><Shapes size={14} /> Edit boundary on map</button>}
                  {write && <button type="button" role="menuitem" onClick={split}><Scissors size={14} /> Split field with a line</button>}
                  <button type="button" role="menuitem" onClick={() => exportField("geojson")}><Download size={14} /> Export GeoJSON</button>
                  <button type="button" role="menuitem" onClick={() => exportField("shp")}><Download size={14} /> Export Shapefile</button>
                  {can("reports:create") && <button type="button" role="menuitem" onClick={() => { setMenu(false); setToolMode(null); setPage("data"); }}><FileDown size={14} /> PDF report</button>}
                  {write && (field.status === "archived"
                    ? <button type="button" role="menuitem" onClick={() => setStatus("active")}><ArchiveRestore size={14} /> Restore from archive</button>
                    : <button type="button" role="menuitem" onClick={() => setStatus("archived")}><Archive size={14} /> Archive</button>)}
                  {write && <><hr /><button type="button" role="menuitem" className="danger" onClick={() => { setMenu(false); setModal("delete"); }}><Trash2 size={14} /> Delete field</button></>}
              </Floating>
            </div>
          </div>
        </header>
        {!side && (
          <div className="fdx-tabs"><Tabs arrows tabs={PAGES} value={pageTool && tool ? BACK_TO[tool.kind] : page}
            onChange={(t) => { setToolMode(null); setPage(t); if (sheet === "peek") onSheet?.("half"); }} /></div>
        )}
        <div className={`fdx-body ${side ? "" : "fdx-body--page"}`} key={tool ? `t:${tool.kind}` : page}>
          {pageTool && tool && (
            <nav className="fdx-crumbs" aria-label="Breadcrumb">
              <button type="button" className="fdx-back" onClick={() => { setPage(BACK_TO[tool.kind]); setToolMode(null); }}>
                <ArrowLeft size={15} /> {PAGES.find((p) => p.id === BACK_TO[tool.kind])!.label}
              </button>
              <span aria-hidden>/</span><b>{TOOL_TITLE[tool.kind]}</b>
            </nav>
          )}
          <Suspense fallback={<div className="fdx-loading" aria-busy="true"><span className="spinner" aria-hidden /></div>}>
          {tool?.kind === "zones" && <ZonesTab field={field} onUseForRx={(id) => { setPage("rx"); setToolMode({ kind: "rx", zm: id }); }} />}
          {tool?.kind === "rx" && <RxTool field={field} rxId={tool.selId} zoneMapId={tool.zm} kind={tool.rxKind}
            onExit={() => { setPage("rx"); setToolMode(null); void zms.reload(); }} onEditZones={() => { setPage("report"); setToolMode({ kind: "zones" }); }} />}
          {tool?.kind === "sampling" && <SamplingTab field={field} />}
          {tool?.kind === "notes" && <NotesTab field={field} />}
          {!tool && page === "status" && (
            <StatusPage field={field} fields={fields} zoneMaps={zms.data} onEditCrop={() => nav(`/manage/${field.id}`, { state: { back: `/fields/${field.id}` } })}
              onCreateRx={() => { setPage("rx"); newRx(); }} onShowMap={onClose} onOpenIrrigation={() => setPage("water")} />
          )}
          {!tool && page === "report" && <ReportPage field={field} fields={fields} zoneMaps={zms.data} onOpenZones={() => openTool({ kind: "zones" })} />}
          {!tool && page === "rx" && <RxGallery field={field} zoneMaps={zms.data} onOpen={(id) => openTool({ kind: "rx", selId: id })} onNew={newRx} />}
          {!tool && page === "water" && <IrrigationPage field={field} />}
          {!tool && page === "machinery" && <MachineryPage field={field} onShowMap={(sel) => openTool({ kind: "machinery", sel })} />}
          {tool?.kind === "machinery" && <MachineryPage key={tool.sel ?? "all"} field={field} compact initialSel={tool.sel} />}
          {!tool && page === "spectral" && (
            <>
              <nav className="fdx-crumbs" aria-label="Breadcrumb">
                <button type="button" className="fdx-back" onClick={() => setPage("status")}><ArrowLeft size={15} /> Status</button>
                <span aria-hidden>/</span><b>Spectral lab</b>
              </nav>
              <SpectralLab field={field} />
            </>
          )}
          {!tool && page === "data" && <DataPage field={field} seasons={seasons} onTool={(k) => openTool({ kind: k })} onYield={() => setPage("yield")} />}
          {!tool && page === "yield" && <YieldTab field={field} seasons={seasons} onEditCrop={() => nav(`/manage/${field.id}`, { state: { back: `/fields/${field.id}` } })}
            onOpenRx={(id) => { void zms.reload(); setPage("rx"); openTool({ kind: "rx", selId: id }); }} />}
          </Suspense>
        </div>
      </div>

      {modal === "attrs" && <FieldAttributesModal field={field} farms={farms} groups={groups} onGroupsChanged={onGroupsChanged} onClose={() => setModal(null)} onSaved={() => { setModal(null); onChanged(); }} />}
      {modal === "vra" && (
        <Suspense fallback={null}><CreateVraModal field={field} zoneMaps={zms.data ?? []} onClose={() => setModal(null)}
          onReady={(k, zm) => { setModal(null); setPage("rx"); void zms.reload(); openTool({ kind: "rx", isNew: true, zm, rxKind: k }); }} /></Suspense>
      )}
      {modal === "delete" && (
        <ConfirmDialog title={`Delete “${field.name}”?`} onClose={() => setModal(null)}
          onConfirm={async () => { await api(`/fields/${field.id}`, { method: "DELETE" }); toast("Field deleted"); onDeleted(); }}>
          <p>The field ({ha(field.area_ha)}) and every satellite analysis, zone map, prescription, sampling plan, note and operation recorded on it will be deleted. This cannot be undone.</p>
          <p className="subtle">To keep the history but hide the field, archive it instead.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

import { setFieldScope } from "@/lib/fieldScope";
import { ChevronsUpDown, Columns2, Crosshair, Folder, Plus, X } from "lucide-react";
import { fieldView, setFieldView, useFieldViews } from "./fieldView";
import { currentLang } from "@/lib/i18n";
import { useCallback, useEffect, useMemo, useState, useRef, lazy, Suspense } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { openedAfreshHere } from "@/lib/landing";
import { prefetchFieldObservations } from "./useFieldIndexObservations";
import { FleetPanel, statusLine } from "@/features/fleet/FleetPanel";
import { SensorPins, SensorsPanel, type SensorsOverview } from "@/features/sensors/SensorsPanel";
import { WeatherTools } from "@/features/weather/WeatherTools";
import { onMapFocus, onMapHighlight, onMapLayer } from "@/features/assistant/mapLink";
import { setClasses } from "@/gis/classFilter";
import { GreenhousesPanel } from "@/features/greenhouses/GreenhousesPanel";
import { GreenhouseForm } from "@/features/greenhouses/GreenhouseForm";
import { L, STATUS_COLOR, type Greenhouse } from "@/features/greenhouses/model";
import { bimPick } from "@/features/bim/bridge";
const BimMap = lazy(() => import("@/features/bim/BimMap").then((m) => ({ default: m.BimMap })));
const ModelsPanel = lazy(() => import("@/features/bim/ModelsPanel").then((m) => ({ default: m.ModelsPanel })));
import { trackSegments, type FleetLive, type TrackT } from "@/features/fleet/types";
import type { FleetLayer } from "@/gis/GisMap";
import { useToast } from "@/design-system/components";
import { GisMap } from "@/gis/GisMap";
import { SourcePane } from "@/gis/SourcePane";
import { api, type Farm, type FieldGroup, type FieldT, type Observation, type Season } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ha } from "@/lib/format";
import { errorMessage, useApi, useLocalState } from "@/lib/hooks";
import { contrastRange, farmTiles, fieldsVersion, liveTiles, resolveLive, useLiveConfig } from "@/lib/live";
import { reloadGis } from "@/features/gis/store";
import { BottomAnalytics } from "./BottomAnalytics";
import { FieldDetail, type FieldDetailTab } from "./FieldDetail";
import { defaultFilters, FieldExplorer, filterFields, type ExplorerFilters } from "./FieldExplorer";
import { FarmMapControls, type FarmFill, type FarmValue } from "./FarmMapControls";
import { FarmDatesStrip, type FarmDate } from "./FarmDatesStrip";
import { VerticalRamp } from "./ValueRamp";
import { FieldMapLayer } from "./FieldMapLayer";
import { IndexDock } from "./IndexDock";
import { ConfirmDialog, FarmModal, ImportModal, NewFieldModal } from "./FieldModals";
import { FieldOptions, type FieldMenuReq } from "./FieldOptions";
import { ValueProbe, type ProbeTarget } from "@/gis/ValueProbe";
import { GisLayersOnMap } from "@/features/gis/GisLayersOnMap";
import { IndexScaleLegend } from "@/gis/IndexScale";
import { GisDialogsHost, GisLayersPanel, openGisDialog } from "@/features/gis/GisLayersPanel";
import { fieldAttributeLabel, fieldMapLabelText } from "./fieldMapLabels";
import { type ClassDetail, INDEX_INFO, indexClasses, indexRampCss, type FieldIndex } from "./indices";
import { MapLayerPicker } from "./MapLayerPicker";
import { MapDateChip } from "./MapDateChip";
import { IndexPlayer, type PlayFrame } from "./IndexPlayer";
import { useFieldPlay } from "./useFieldPlay";
import { FieldPins, stageBadge, type FieldPin, type FieldStage } from "./FieldPins";
import { WorkspaceTopBar } from "./WorkspaceTopBar";
import { SplitView } from "./SplitView";
import type { SheetSize } from "./FieldDetail";
import {
  defaultLayerState, emptyLayers, mapLayerForIndex, Workspace,
  isIndexLayer, type FieldMapLabel, type ImageRes, type FieldPanelMode, type LayerState, type LegendSpec, type MapLayers, type MapLayerSelection, type MapTool, type WorkspaceCtx, COMPOSITES } from "./workspace";
import "./fields.css";
import "./workspace.css";
const GreenhousePage = lazy(() => import("@/features/greenhouses/GreenhousePage").then((m) => ({ default: m.GreenhousePage })));

function Legend({ spec, focus, onFocus }: { spec: LegendSpec; focus?: number | null; onFocus?: (z: number | null) => void }) {
  if (!spec) return null;
  if (spec.ramp && spec.labels) {
    return (
      <div className="wx-hlegend">
        <strong>{spec.title}</strong>
        <span className="wx-hlegend-row"><span className="num">{spec.labels[0]}</span><i style={{ background: spec.ramp }} /><span className="num">{spec.labels[1]}</span></span>
      </div>
    );
  }
  return (
    <div className={`gis-legend ${spec.message && !spec.items ? "gis-legend--message" : ""}`}>
      <strong>{spec.title}</strong>
      {spec.subtitle && spec.subtitle !== spec.title && <span className="gis-legend-sub">{spec.subtitle}</span>}
      {spec.items?.map((it) => it.zone != null && onFocus ? (
        // a zone row: a tap shows only that zone on the map, a second tap the whole field again
        <button key={it.label} type="button" className={`wx-legend-row is-pick${focus === it.zone ? " is-on" : focus != null ? " is-dim" : ""}`} aria-pressed={focus === it.zone}
          title={focus === it.zone ? "Show all zones" : "Show this zone on the map"} onClick={() => onFocus(focus === it.zone ? null : it.zone!)}>
          <span style={{ background: it.color }} />{it.label}
        </button>
      ) : (
        <div key={it.label} className="wx-legend-row"><span style={{ background: it.color }} />{it.label}</div>
      ))}
      {spec.message && !spec.items && <span>{spec.message}</span>}
    </div>
  );
}

export default function FieldsWorkspace() {
  const { fieldId, assetId, ghId } = useParams();
  prefetchFieldObservations(fieldId); // the field's charts data starts now, with the rest of the page (once per field)
  const nav = useNavigate();
  const path = useLocation().pathname;
  const fleetMode = path.startsWith("/fleet");
  const sensorsMode = path.startsWith("/sensors");
  const modelsMode = path.startsWith("/models");
  const ghMode = path.startsWith("/greenhouses");
  const [sp] = useSearchParams();
  const stationId = sensorsMode ? sp.get("station") : null;
  const toast = useToast();
  const { can, org } = useAuth();
  // opening the app afresh on an old field address starts on the farm map, not on that field's page
  useEffect(() => { if (openedAfreshHere() && fieldId) nav("/fields", { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const orgKey = org?.org_id ?? "none";

  // ---- data
  const [seasonId, setSeasonId] = useLocalState<string>(`ags.ws.season.${orgKey}`, "");
  const [farmId, setFarmId] = useLocalState<string>(`ags.ws.farm.${orgKey}`, "");
  const seasons = useApi<Season[]>("/seasons");
  const farms = useApi<Farm[]>("/farms");
  const groups = useApi<FieldGroup[]>("/field-groups");
  const fields = useApi<FieldT[]>(`/fields${seasonId ? `?season_id=${seasonId}` : ""}`);
  const ghs = useApi<Greenhouse[]>(ghMode ? "/greenhouses" : null);
  const wxPick = useRef<((ll: [number, number]) => boolean) | null>(null);
  const [ghForm, setGhForm] = useState<Greenhouse | "new" | null>(null);
  const limits = useApi<{ max_area_ha: number | null; used_area_ha: number; remaining_ha: number | null; bypass: boolean }>("/orgs/current/limits");

  // ---- UI state
  const [filters, setFilters] = useLocalState<ExplorerFilters>(`ags.ws.filters.${orgKey}`, defaultFilters);
  const [hidden, setHidden] = useLocalState<string[]>(`ags.ws.hidden.${orgKey}`, []);
  const [layerState, setLayerState] = useLocalState<LayerState>("ags.ws.layers", defaultLayerState);
  const [listOpen, setListOpen] = useLocalState("ags.ws.listOpen.v2", false);
  const [bottomOpen, setBottomOpen] = useLocalState("ags.ws.bottomOpen", false);
  const [layers, setLayersState] = useState<MapLayers>(emptyLayers);
  // a zone picked in the legend (prescription preview, zones): only it at full colour on the map; a new legend starts clear
  const [zoneFocus, setZoneFocus] = useState<number | null>(null);
  const legendKey = `${layers.legend?.title ?? ""}|${layers.legend?.subtitle ?? ""}|${layers.zones ? 1 : 0}`;
  useEffect(() => { setZoneFocus(null); }, [legendKey]);
  const [tool, setToolState] = useState<MapTool | null>(null);
  const [drawing, setDrawing] = useState<{ farmId?: string } | null>(null);
  const [splitOpen, setSplitOpen] = useState(false);
  const [newGeom, setNewGeom] = useState<{ geometry: GeoJSON.Polygon; farmId?: string } | null>(null);
  // the outline of a just-drawn AOI stays on the map from the end of drawing until the saved field is drawn in its place
  const [savedAoi, setSavedAoi] = useState<{ id: string; geometry: GeoJSON.Polygon } | null>(null);
  useEffect(() => {
    if (savedAoi && (fields.data ?? []).some((f) => f.id === savedAoi.id)) { const t = window.setTimeout(() => setSavedAoi(null), 1500); return () => window.clearTimeout(t); }
  }, [savedAoi, fields.data]);
  const [importing, setImporting] = useState(false);
  const [farmModal, setFarmModal] = useState<Farm | "new" | null>(null);
  const [deleteFarm, setDeleteFarm] = useState<Farm | null>(null);
  const [fieldPanel, setFieldPanel] = useState<FieldPanelMode>("closed");
  const [activeIndex, setActiveIndex] = useState<FieldIndex>("ndvi");
  const [activeObservation, setActiveObservation] = useState<Observation | null>(null);
  // the chosen date range survives navigation (and a reload of the tab)
  const [period, setPeriodState] = useState<WorkspaceCtx["period"]>(() => { try { return JSON.parse(sessionStorage.getItem("ags.period") || "null"); } catch { return null; } });
  const setPeriod = useCallback((p: WorkspaceCtx["period"]) => { setPeriodState(p); try { sessionStorage.setItem("ags.period", JSON.stringify(p)); } catch { /* storage blocked */ } }, []);
  const [indexLayerVisible, setIndexLayerVisible] = useState(true);
  const [mapLayer, setMapLayer] = useState<MapLayerSelection>({ kind: "crop" });
  const [fieldMapLabel, setFieldMapLabel] = useLocalState<FieldMapLabel>("ags.ws.labels", "name_area");
  const [bulkSelected, setBulkSelected] = useState<string[]>([]);
  // a page of the field can be opened from a link: /fields/:id?tab=irrigation (Home's "Plan irrigation")
  const [detailTab, setDetailTab] = useState<FieldDetailTab | undefined>(() => (new URLSearchParams(window.location.search).get("tab") as FieldDetailTab | null) ?? undefined);
  const [fit, setFit] = useState<{ key: string; bbox: [number, number, number, number] } | null>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [contrast, setContrast] = useLocalState("ags.ix.contrast.v5", false); // the index on its own scale by default; Contrast is the second choice
  const [imageRes, setImageRes] = useLocalState<ImageRes>("ags.ix.res.v1", 2.5);
  const [detail, setDetail] = useLocalState<ClassDetail>("ags.ix.detail.v1", 5); // Classes: 5 named, or 10 / 15 finer
  /** Phone bottom sheet height: peek (name card over the map, OneSoil-style) → half → full. */
  const [sheet, setSheet] = useState<SheetSize>("peek");
  /** Field page (OneSoil-style, covers the map) vs. side column while a map tool is open. */
  const [layout, setLayout] = useState<"wide" | "side" | "vra">("wide");
  const wide = layout === "wide";
  /** Field page on desktop: a dock along the bottom, edge to edge like the Time series dock (300 px), resized by its grip. */
  // 0 = tall (the default: the page as it opened before, the map a strip above it); otherwise the height the grip set, in px
  const [dockH, setDockH] = useLocalState<number>("ags.ws.fdock.h", 0);
  const dockPx = () => (dockH > 0 ? dockH : window.innerHeight - 56 - 120);
  const [peek, setPeek] = useState(false);
  const deskWide = typeof window !== "undefined" && window.matchMedia("(min-width: 861px)").matches;
  // crop rotation is its own full page (/rotation, also in the side rail)
  const rotation = false;

  // farm map (OneSoil "Filling" / "Value")
  const [farmFill, setFarmFill] = useLocalState<FarmFill>("ags.ws.fill.v6", { index: "ndwi", contrast: false });
  const [farmValue, setFarmValue] = useLocalState<FarmValue>("ags.ws.value", "none");
  const liveCfg = useLiveConfig();
  const overviewIx = farmFill.index ?? "ndvi";
  const overview = useApi<Record<string, { value: number; date: string; delta: number | null; scene_id?: string }>>(`/fields-overview?index=${overviewIx}`, [overviewIx]);
  const [mainMap, setMainMap] = useState<import("maplibre-gl").Map | null>(null);
  // while a just-drawn field is being named, keep its whole outline in the part of the map the dialog does not cover
  useEffect(() => {
    if (!newGeom || !mainMap) return;
    const t = window.setTimeout(() => {
      const box = mainMap.getContainer().getBoundingClientRect();
      const dlg = document.querySelector(".modal-side .modal")?.getBoundingClientRect();
      const pad = { top: 48, bottom: 88, left: 48, right: 72 };
      if (dlg && dlg.bottom > box.top && dlg.top < box.bottom) {
        if (dlg.top - box.top > box.bottom - dlg.bottom) pad.bottom = Math.max(pad.bottom, box.bottom - dlg.top + 24); // dialog at the bottom (phone)
        else pad.top = Math.max(pad.top, dlg.bottom - box.top + 24); // dialog at the top
      }
      if (pad.top + pad.bottom > box.height - 80 || pad.left + pad.right > box.width - 80) return;
      const pts = newGeom.geometry.coordinates.flat();
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      mainMap.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]],
        { padding: pad, maxZoom: Math.max(mainMap.getZoom(), 3), duration: 450 });
    }, 60);
    return () => window.clearTimeout(t);
  }, [newGeom, mainMap]);
  /** Split view (prescription | source data): on by default on wide screens. */
  const [splitOn, setSplitOn] = useLocalState("ags.ws.split", typeof window === "undefined" || !window.matchMedia("(max-width: 860px)").matches);

  const all = useMemo(() => fields.data ?? [], [fields.data]);
  const stages = useApi<{ fields: Record<string, FieldStage> }>("/fields-stage", [fields.data?.length], { cache: true });
  const selected = all.find((f) => f.id === fieldId) ?? null;
  // the open field's boundary changed: the date on show belonged to the old shape's analysis — pick again
  const geomSeen = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const g = selected?.geom_updated_at ?? null;
    if (geomSeen.current !== undefined && geomSeen.current !== g && selected) setActiveObservation(null);
    geomSeen.current = selected ? g : undefined;
  }, [selected?.id, selected?.geom_updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const scoped = useMemo(() => all.filter((f) => !farmId || f.farm_id === farmId), [all, farmId]);
  const [agentHl, setAgentHl] = useState<Set<string>>(() => new Set());
  const ghByField = useMemo(() => new Map((ghMode ? ghs.data ?? [] : []).map((g) => [g.field_id, g])), [ghMode, ghs.data]);
  const gh = ghId ? ghByField.get(ghId) ?? null : null;
  const visibleList = useMemo(() => filterFields(scoped, filters, overview.data), [scoped, filters, overview.data]);
  const hiddenSet = useMemo(() => new Set(hidden), [hidden]);
  const [fieldMenu, setFieldMenu] = useState<FieldMenuReq | null>(null);
  const [stylePreview, setStylePreview] = useState<{ id: string; display: import("@/lib/api").FieldDisplay } | null>(null);
  const mapFields = useMemo(() => visibleList.filter((f) => !hiddenSet.has(f.id) || f.id === fieldId)
    .concat(selected && !visibleList.includes(selected) ? [selected] : [])
    .map((f) => (stylePreview && f.id === stylePreview.id ? { ...f, display: stylePreview.display } : f))
    .map((f) => (agentHl.has(f.id) ? { ...f, display: { ...f.display, outline: "#FFFFFF", width: 3.2 } } : f))
    .map((f) => { const g = ghByField.get(f.id); return g ? { ...f, display: { ...f.display, color: STATUS_COLOR[g.status], opacity: 0.5, outline: g.field_id === ghId ? "#101828" : STATUS_COLOR[g.status], width: g.field_id === ghId ? 2.4 : 1.6 } } : f; }),
  [visibleList, hiddenSet, fieldId, selected, stylePreview, ghByField, ghId, agentHl]);
  // fields ticked in the list are the scope of every tool: the map fill, dates and play, legend, labels and pins,
  // weather, the "All fields" menu and the Advisor work on them alone; none ticked: the whole farm
  const scopeIds = useMemo(() => bulkSelected.filter((id) => mapFields.some((f) => f.id === id)), [bulkSelected, mapFields]);
  const scopeFields = useMemo(() => (scopeIds.length ? mapFields.filter((f) => scopeIds.includes(f.id)) : mapFields), [scopeIds, mapFields]);
  useEffect(() => { setFieldScope(scopeIds); }, [scopeIds]);
  useEffect(() => () => setFieldScope([]), []);

  const setLayers = useCallback((patch: Partial<MapLayers>) => setLayersState((l) => ({ ...l, ...patch })), []);
  const setTool = useCallback((t: MapTool | null) => { setDrawing(null); setToolState(t); }, []);
  // "Edit boundaries" from the field editing page arrives as /fields/:id?edit=boundary
  const [qs, setQs] = useSearchParams();
  // a field picked on Home arrives as /fields?pick=<id>: ticked and in view, its Status opens only when tapped
  const pickAsk = useRef<string | null>(qs.get("pick"));
  useEffect(() => {
    const id = pickAsk.current;
    const f = id ? all.find((x) => x.id === id) : null;
    if (!f) return;
    pickAsk.current = null;
    setBulkSelected([f.id]);
    // after the map has fitted the farm on load, so the field is what stays in view
    if (f.bbox) { const bb = f.bbox as [number, number, number, number]; zoomTo(bb); window.setTimeout(() => zoomTo(bb), 900); }
    setQs({}, { replace: true });
  }, [all]); // eslint-disable-line react-hooks/exhaustive-deps
  const editAsk = useRef<string | null>(qs.get("edit") === "boundary" ? fieldId ?? null : null); // remembered: the workspace may rewrite the address first
  useEffect(() => {
    if (!editAsk.current || !selected || selected.id !== editAsk.current) return;
    editAsk.current = null;
    if (qs.get("edit")) setQs({}, { replace: true });
    const f = selected;
    // after the per-field reset below has run for this field
    window.setTimeout(() => editBoundary(f), 0);
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Move / reshape a field's boundary on the map (also what Select does while drawing). */
  function editBoundary(f: FieldT) {
    setTool({
      kind: "edit", label: `Editing ${f.name}`, geometry: f.geometry, fieldId: f.id,
      onSave: async (g) => {
        try { await api(`/fields/${f.id}`, { method: "PATCH", body: { geometry: g } }); setTool(null); toast("Boundary saved — satellite statistics will be recomputed for the new shape"); void fields.reload(); }
        catch (e) { toast(errorMessage(e), true); }
      },
    });
  }
  const zoomTo = useCallback((bbox: [number, number, number, number]) => setFit({ key: `z:${Date.now()}`, bbox }), []);

  // ---- the agent's answers point at places by Location ID: highlight them, and a location chip zooms to one
  useEffect(() => onMapHighlight((locs) => setAgentHl(new Set(locs.map((l) => l.field_id)))), []);
  useEffect(() => onMapFocus((loc) => {
    setAgentHl((h) => new Set([...h, loc.field_id]));
    nav(`/fields/${loc.field_id}`);
    setFieldPanel("minimized"); // the field stays selected and the map shows it
    zoomTo(loc.bbox);
  }), [nav, zoomTo]);

  // an answer about an index puts its live layer on the map at once (farm filling, and the open field's layer), zoomed
  // to the field, with only the classes it talks about when it names them
  useEffect(() => onMapLayer((l) => {
    const ix = l.index as FieldIndex;
    if (!INDEX_INFO[ix]) return;
    // classes the answer counts (severity) are absolute: Classes, not Contrast (which stretches them over the field)
    const absolute = !!l.classes?.length || ix === "salsev";
    setFarmFill((f) => ({ ...f, index: ix, contrast: absolute ? false : f.contrast }));
    if (absolute) setContrast(false);
    setActiveIndex(ix);
    setMapLayer(mapLayerForIndex(ix));
    setIndexLayerVisible(true);
    const cl = indexClasses(ix) ?? [];
    const pick = (l.classes ?? []).map((n) => cl.find((c) => c.en === n)?.color).filter((c): c is string => !!c);
    setClasses(ix, pick, cl.map((c) => c.color));
    if (l.field_id) setAgentHl((h) => new Set([...h, l.field_id!]));
    if (l.bbox) zoomTo(l.bbox);
  }), [zoomTo]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- sensor stations (same map): pins in every mode, the Sensors panel on /sensors
  const sensors = useApi<SensorsOverview>("/sensors", [orgKey]);
  const openStation = useCallback((id: string) => nav(`/sensors?station=${id}`), [nav]);
  const focusPoint = useCallback((lon: number, lat: number) => { const d = 0.004; setFit({ key: `station:${lon},${lat}`, bbox: [lon - d, lat - d, lon + d, lat + d] }); }, []);

  // ---- fleet & live tracking: the machines are a layer of the fields map itself (every machine with a position, its
  //      status under its name), polled every 5 s while any machine reports; Fleet only swaps the side panel
  const fleetLive = useApi<FleetLive>("/fleet/live", [orgKey]);
  const reloadFleet = fleetLive.reloadSilent;
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") void reloadFleet(); }, fleetMode || (fleetLive.data?.assets.length ?? 0) > 0 ? 5000 : 30000);
    return () => clearInterval(t);
  }, [fleetMode, reloadFleet, fleetLive.data?.assets.length]);
  const [fleetTrack, setFleetTrack] = useState<{ t: TrackT | null; upto?: number }>({ t: null });
  const [playhead, setPlayhead] = useState<{ lon: number; lat: number; heading: number | null } | null>(null);
  const onTrack = useCallback((t: TrackT | null, upto?: number) => setFleetTrack({ t, upto }), []);
  const fleetLayer = useMemo<FleetLayer | null>(() => {
    const assets = (fleetLive.data?.assets ?? []).filter((a) => a.last.lon != null && a.last.lat != null);
    const mach = !fleetMode ? layers.machinery : null; // a field's machinery page draws its sessions with the same layers
    if (!assets.length && !fleetTrack.t && !mach) return null;
    return {
      assets: assets.map((a) => ({ id: a.id, lon: a.last.lon!, lat: a.last.lat!, heading: a.last.heading ?? null, status: a.status, color: a.color, name: a.name,
        sub: statusLine(a) })),
      selectedId: fleetMode ? assetId ?? null : null,
      track: fleetMode ? trackSegments(fleetTrack.t, fleetTrack.upto) : mach?.track ?? null,
      coverage: fleetMode ? (fleetTrack.upto == null ? fleetTrack.t?.coverage ?? null : null) : mach?.coverage ?? null,
      quality: fleetMode ? null : mach?.quality ?? null,
      playhead: fleetMode ? playhead : null,
    };
  }, [fleetLive.data, fleetMode, assetId, fleetTrack, playhead, layers.machinery]);

  // fit: on field selection, or to the farm when the farm filter changes
  useEffect(() => { if (selected) setFit({ key: `f:${selected.id}`, bbox: selected.bbox }); }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (fieldId || fleetMode || !scoped.length) return;
    const b = scoped.reduce<[number, number, number, number]>((a, f) => [Math.min(a[0], f.bbox[0]), Math.min(a[1], f.bbox[1]), Math.max(a[2], f.bbox[2]), Math.max(a[3], f.bbox[3])],
      [180, 90, -180, -90]);
    setFit({ key: `farm:${farmId}:${scoped.length > 0}`, bbox: b });
  }, [farmId, scoped.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // fleet: fit to all machines on /fleet, to the loaded track on /fleet/:id
  const fleetReady = !!fleetLive.data;
  useEffect(() => {
    if (!fleetMode || assetId || !fleetLive.data) return;
    const ext = (pts: [number, number][], b: [number, number, number, number]) => pts.reduce<[number, number, number, number]>((a, [x, y]) => [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)], b);
    const pos = fleetLive.data.assets.filter((a) => a.last.lon != null && a.last.lat != null).map((a) => [a.last.lon!, a.last.lat!] as [number, number]);
    // the fleet is a layer of the same map: with no machine reporting yet the map stays where it is
    if (!pos.length) return;
    const b = ext(pos, [180, 90, -180, -90]);
    const d = 0.004; if (b[2] - b[0] < d) { b[0] -= d; b[2] += d; } if (b[3] - b[1] < d) { b[1] -= d; b[3] += d; }
    setFit({ key: `fleet:list:${farmId}`, bbox: b });
  }, [fleetMode, assetId, fleetReady, farmId]); // eslint-disable-line react-hooks/exhaustive-deps
  const trackKey = fleetTrack.t ? `${fleetTrack.t.asset.id}:${fleetTrack.t.from}` : null;
  useEffect(() => {
    const t = fleetTrack.t;
    if (!fleetMode || !assetId || !t) return;
    const pts = t.points.length ? t.points.map((p) => [p.lon, p.lat]) : t.asset.last.lon != null ? [[t.asset.last.lon, t.asset.last.lat!]] : [];
    if (!pts.length) return;
    const b = pts.reduce<[number, number, number, number]>((a, [x, y]) => [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)], [180, 90, -180, -90]);
    const d = 0.002; // keep a single point / tiny track from zooming to max
    if (b[2] - b[0] < d) { b[0] -= d; b[2] += d; } if (b[3] - b[1] < d) { b[1] -= d; b[3] += d; }
    setFit({ key: `fleet:track:${trackKey}`, bbox: b });
  }, [trackKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // whatever the user changes on the open field is that field's own view, and only that field's
  const viewFor = useRef<string | null>(null);
  useEffect(() => {
    if (!selected) { viewFor.current = null; return; }
    // a field just opened: its own view is being restored (the effect below), nothing to save yet
    if (viewFor.current !== selected.id) { viewFor.current = selected.id; return; }
    setFieldView(selected.id, {
      index: activeIndex, contrast, res: imageRes, detail,
      ...(activeObservation?.scene_id && activeObservation.index === activeIndex ? { scene_id: activeObservation.scene_id, date: activeObservation.date, value: activeObservation.mean ?? undefined } : {}),
    });
  }, [selected?.id, activeIndex, contrast, imageRes, detail, activeObservation?.scene_id]); // eslint-disable-line react-hooks/exhaustive-deps
  // reset per-field map state when the selected field changes
  useEffect(() => {
    setToolState(null);
    if (!selected) {
      setFieldPanel("closed");
      setActiveObservation(null);
      setLayersState(emptyLayers);
      return;
    }
    // each field opens with its own view: its index, scale (Classes unless the user chose Contrast) and resolution
    const v = fieldView(selected.id);
    const ix = v.index && INDEX_INFO[v.index] ? v.index : "ndvi";
    setActiveIndex(ix);
    setActiveObservation(null);
    setMapLayer(mapLayerForIndex(ix));
    setContrast(v.contrast ?? false);
    if (v.res) setImageRes(v.res);
    setDetail(v.detail ?? 5);
    setIndexLayerVisible(true);
    setLayersState(emptyLayers);
    setSheet(detailTab ? "full" : "peek"); // opened on a given page (a link like ?tab=irrigation): show that page, not the peek
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const openField = useCallback((id: string, tab?: FieldDetailTab) => {
    // a field opens on the map's index (the pin and the list agree with its Status); a change inside it lasts while open
    if (farmFill.index && fieldView(id).index && fieldView(id).index !== farmFill.index) setFieldView(id, { index: farmFill.index, scene_id: undefined, date: undefined, value: undefined });
    setDetailTab(tab);
    setFieldPanel("open");
    if (window.matchMedia("(max-width: 860px)").matches) setListOpen(false); // the drawer would cover the bottom sheet
    if (fieldId !== id) nav(`/fields/${id}`);
  }, [fieldId, nav, setListOpen, farmFill.index]);
  const closeField = useCallback(() => { setBulkSelected([]); setFieldPanel("closed"); nav("/fields"); }, [nav]);
  // a field opened by its address (Home, a notification, a shared link): on phones the list must not hide it
  useEffect(() => {
    if (!fieldId) return;
    setFieldPanel((p) => (p === "closed" ? "open" : p));
    if (window.matchMedia("(max-width: 860px)").matches) setListOpen(false);
  }, [fieldId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || tool || drawing || layout === "vra") return;
      const t = e.target as HTMLElement;
      if (t?.closest(".modal") || ["INPUT", "SELECT", "TEXTAREA"].includes(t?.tagName)) return;
      if (fieldPanel === "open") setFieldPanel("minimized");
      else closeField();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, fieldPanel, closeField, tool, drawing, layout]);

  const ctx = useMemo(() => ({
    layers, setLayers, refreshFields: () => { void fields.reload(); },
    pickPoint: (cb: (l: [number, number]) => void) => setTool({ kind: "point", label: "Click on the map to place the point", onPick: (l) => { setToolState(null); cb(l); } }),
    setTool,
    fieldPanel: selected ? fieldPanel : "closed" as FieldPanelMode,
    setFieldPanel, activeIndex, setActiveIndex, activeObservation, setActiveObservation, period, setPeriod, indexLayerVisible, setIndexLayerVisible,
    mapLayer, setMapLayer, fieldMapLabel, setFieldMapLabel, zoomTo, statusOpen, setStatusOpen, contrast, setContrast, imageRes, setImageRes, detail, setDetail,
  }), [layers, setLayers, fields, setTool, selected, fieldPanel, activeIndex, activeObservation, period, setPeriod, indexLayerVisible, mapLayer, fieldMapLabel, setFieldMapLabel, zoomTo, statusOpen, contrast, setContrast, imageRes, setImageRes, detail, setDetail]);

  const analysisOnMap = Boolean(layers.zones);
  // the farm map is one index for every field (the button, fields, pins, list and legend agree); only the open field
  // shows its own view
  const allViews = useFieldViews();
  const views = useMemo(() => (selected && allViews[selected.id] ? { [selected.id]: allViews[selected.id] } : {}), [allViews, selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const mapFieldLabels = useMemo(() => scopeFields.filter((f) => !(analysisOnMap && f.id === fieldId)).map((f) => {
    if (mapLayer.kind === "planting" || mapLayer.kind === "harvest" || mapLayer.kind === "yield") {
      return { id: f.id, text: f.name, sub: fieldAttributeLabel(f, mapLayer.kind) };
    }
    // a field shown with a view of its own says which (its index and date)
    const v = views[f.id];
    if (v?.scene_id && v.index && INDEX_INFO[v.index]) {
      const d = v.date ? new Date(`${v.date}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }) : "";
      return { id: f.id, text: f.name, sub: `${INDEX_INFO[v.index].label}${d ? ` · ${d}` : ""}${v.contrast ? " · Contrast" : ""}` };
    }
    if (farmValue !== "none") {
      const o = overview.data?.[f.id];
      if (farmValue === "index") {
        if (!o) return { id: f.id, text: f.name, sub: "No clear image yet" };
        return { id: f.id, text: o.value.toFixed(2), sub: o.delta != null && Math.abs(o.delta) >= 0.01 ? `${o.delta > 0 ? "▲" : "▼"} ${Math.abs(o.delta).toFixed(2)}` : f.name };
      }
      if (farmValue === "area") return { id: f.id, text: ha(f.area_ha) };
      return { id: f.id, text: f.crops[0]?.crop ?? "No crop" };
    }
    // a field whose stage bubble is on the map shows its name only: the area is in the bubble's pop-up
    if (fieldMapLabel === "name_area") return { id: f.id, text: f.name, sub: stages.data?.fields[f.id]?.stage && INDEX_INFO[farmFill.index ?? "ndvi"]?.group === "vegetation" ? undefined : ha(f.area_ha) };
    return { id: f.id, text: fieldMapLabelText(f, fieldMapLabel) };
  }), [scopeFields, fieldMapLabel, mapLayer, analysisOnMap, fieldId, farmValue, overview.data, views, stages.data, farmFill.index]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleCheck = (id: string) => setBulkSelected((b) => (b.includes(id) ? b.filter((x) => x !== id) : [...b, id]));
  const toggleHidden = (ids: string[], hide: boolean) => setHidden((h) => (hide ? [...new Set([...h, ...ids])] : h.filter((x) => !ids.includes(x))));
  const toggleFavorite = async (f: FieldT) => {
    try {
      await api(`/fields/${f.id}/favorite`, { method: f.is_favorite ? "DELETE" : "PUT" });
      fields.setData(all.map((x) => (x.id === f.id ? { ...x, is_favorite: !f.is_favorite } : x)));
    } catch (e) { toast(errorMessage(e), true); }
  };
  const [detecting, setDetecting] = useState(false);
  const startDetect = () => {
    setDrawing(null);
    setFieldPanel(selected ? "minimized" : "closed");
    if (window.matchMedia("(max-width: 860px)").matches) setListOpen(false); // the point is picked on the map
    setToolState({ kind: "point", label: "Click inside a field — its boundary is detected from Sentinel-2", onPick: async ([lon, lat]) => {
      setToolState(null);
      setDetecting(true);
      try {
        const r = await api<{ geometry: GeoJSON.Polygon; area_ha: number }>("/fields/detect", { body: { lon, lat } });
        setLayers({ zones: { fc: { type: "FeatureCollection", features: [{ type: "Feature", geometry: r.geometry, properties: { zone_id: "detected", color: "#6FD9A0", label: `${r.area_ha} ha`, sublabel: "Detected field" } }] }, n: 1 } });
        setNewGeom({ geometry: r.geometry, farmId: farmId || undefined });
      } catch (e) { toast(errorMessage(e), true); } finally { setDetecting(false); }
    } });
  };
  const startDraw = (farm?: string) => {
    setToolState(null); setDrawing({ farmId: farm ?? (farmId || undefined) }); setFieldPanel(selected ? "minimized" : "closed");
    if (window.matchMedia("(max-width: 860px)").matches) setListOpen(false); // phones/tablets: the list covers the map being drawn on
  };
  // "Add a field" from Home (or a link) arrives as /fields?draw=1: open the drawing tools straight away
  const drawAsk = useRef(qs.get("draw") === "1");
  useEffect(() => {
    if (!drawAsk.current || !fields.data) return;
    drawAsk.current = false;
    setQs({}, { replace: true });
    startDraw();
  }, [fields.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Import boundaries" from Home arrives as /fields?import=1: open the import dialog
  useEffect(() => {
    if (qs.get("import") !== "1") return;
    setQs({}, { replace: true });
    setImporting(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const imageryChip = selected && (isIndexLayer(mapLayer) || mapLayer.kind === "satellite")
    ? { label: mapLayer.kind === "satellite" ? COMPOSITES.find((c) => c.id === (mapLayer.composite ?? "truecolor"))!.label : INDEX_INFO[mapLayer.index].label, date: activeObservation?.date ?? null }
    : null;
  // keep what the map shows as a GIS layer (top-bar icon next to the date, and the button at the bottom of the map)
  const [savingLayer, setSavingLayer] = useState(false);
  const saveLayer = selected && activeObservation?.scene_id && (isIndexLayer(mapLayer) || mapLayer.kind === "satellite") ? async () => {
    const layer = mapLayer.kind === "satellite" ? mapLayer.composite ?? "truecolor" : isIndexLayer(mapLayer) ? mapLayer.index : null;
    if (!layer || !activeObservation?.scene_id) return;
    const o = activeObservation;
    const range = isIndexLayer(mapLayer) && contrast && o.p10 != null && o.p90 != null && o.p90 > o.p10 ? contrastRange(mapLayer.index, o.p10, o.p90) : null;
    setSavingLayer(true);
    try {
      const ly = await api<{ name: string }>("/gis/layers/satellite", { body: { field_id: selected.id, scene_id: o.scene_id, layer, vmin: range?.[0] ?? null, vmax: range?.[1] ?? null } });
      void reloadGis();
      toast(`Saved to Layers: ${ly.name}`);
    } catch (e) { toast(errorMessage(e), true); } finally { setSavingLayer(false); }
  } : null;
  // the value under the pointer: the selected field's date and index, or (farm filling) each field's latest image
  const probeTarget = (fid: string): ProbeTarget => {
    if (selected) {
      if (fid !== selected.id || !isIndexLayer(mapLayer) || !activeObservation?.scene_id) return null;
      return { sceneId: activeObservation.scene_id, index: mapLayer.index, label: INDEX_INFO[mapLayer.index].label };
    }
    const o = farmFill.index ? overview.data?.[fid] : undefined;
    return o?.scene_id && farmFill.index ? { sceneId: o.scene_id, index: farmFill.index, label: INDEX_INFO[farmFill.index].label } : null;
  };
  const bulkFields = all.filter((f) => bulkSelected.includes(f.id));
  const panelOpen = !!selected && fieldPanel === "open" && !rotation;
  const ghOpen = !!gh && !tool && !drawing;
  const fdock = panelOpen && wide && !rotation && !ghOpen;
  // tablets hide the field list behind the dock: let the map take the freed width at once
  useEffect(() => { const r = requestAnimationFrame(() => window.dispatchEvent(new Event("resize"))); return () => cancelAnimationFrame(r); }, [fdock]);
  const zonesOnMap = layers.zones ?? layers.productivityZones;
  const vra = panelOpen && layout === "vra";
  const [farmOverlay, setFarmOverlay] = useState<import("@/gis/GisMap").Overlay>(null);
  /** Fields saved a moment ago whose first satellite reading is still being computed. */
  const [awaiting, setAwaiting] = useState<string[]>([]);
  /** Map clicks are ignored until then: the end of a drawing or a save must not open a field by accident. */
  const quietUntil = useRef(0);
  useEffect(() => { // a field whose reading arrived stops waiting
    if (!awaiting.length) return;
    const done = awaiting.filter((id) => (fields.data ?? []).some((f) => f.id === id && f.latest_ndvi_date));
    if (done.length) setAwaiting((a) => a.filter((id) => !done.includes(id)));
  }, [fields.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const waiting = awaiting.length > 0;
  useEffect(() => { // refresh the list every 5 s while any field waits, for two minutes at most
    if (!waiting) return;
    const until = Date.now() + 120_000;
    const t = window.setInterval(() => { if (Date.now() > until) { window.clearInterval(t); setAwaiting([]); return; } void fields.reload(); }, 5000);
    return () => window.clearInterval(t);
  }, [waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  // the images the farm map is calculated from: a strip opened from the images button, a date picked in it
  // the map legend: closed to an icon until asked for (remembered); on phones the vertical scale opens it
  const [legendFull, setLegendFull] = useLocalState("ags.ws.legend.v1", false);
  const [datesOpen, setDatesOpen] = useLocalState("ags.ws.dates.v1", false);
  const [farmDate, setFarmDate] = useState<string | null>(null);
  useEffect(() => setFarmDate(null), [farmFill.index, farmId]);
  const farmDates = useApi<{ fields: number; dates: FarmDate[] }>(farmFill.index && !selected ? `/farm-dates?index=${farmFill.index}${farmId ? `&farm_id=${farmId}` : ""}${scopeIds.length ? `&ids=${scopeIds.join(",")}` : ""}` : null,
    [farmFill.index, farmId, !selected, fieldsVersion(mapFields)], { cache: true });
  // a boundary was saved: the map refills the new shape at once (the server lends it a neighbour's image) and the
  // field's own analysis, computed in the background, arrives with the next refreshes
  const refreshAfterEdit = useCallback(() => {
    const go = () => { void fields.reload(); void overview.reload(); void farmDates.reload(); };
    go(); for (const ms of [15_000, 40_000, 90_000]) window.setTimeout(go, ms);
  }, [fields, overview, farmDates]);
  const farmKey = `${scopeIds.join(",")}:${farmFill.index}:${farmFill.contrast}:${farmFill.detail ?? 5}:${farmId}:${fieldsVersion(mapFields)}:${liveCfg?.provider}:${farmDate}`;
  // a field that is gone (deleted, merged) takes its selected date with it
  useEffect(() => {
    if (activeObservation && fields.data && !fields.data.some((f) => f.id === selected?.id)) setActiveObservation(null);
  }, [fields.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!liveCfg || !farmFill.index || !scopeFields.length) { setFarmOverlay(null); return; }
    const t = farmTiles(liveCfg, scopeFields, farmFill.index, farmFill.contrast, farmId || undefined, farmDate, farmFill.detail ?? 5, scopeIds);
    if (!t) { setFarmOverlay(null); return; }
    let live = true;
    void resolveLive(t).then((tiles) => { if (live) setFarmOverlay({ tiles, bounds: t.bounds, tileSize: t.tileSize, index: farmFill.index ?? undefined }); });
    return () => { live = false; };
  }, [farmKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // each field with a view of its own is drawn that way on the farm map (its index, date and scale), over the farm fill
  const [viewOverlays, setViewOverlays] = useState<{ id: string; tiles: string[]; bounds: [number, number, number, number]; tileSize: number; index?: string }[]>([]);
  // fields drawn with their own view (index, date) are off the farm layer: its legend names and counts the others
  const ownViewIds = useMemo(() => mapFields.filter((f) => { const v = views[f.id]; return !!(v?.scene_id && v.index && INDEX_INFO[v.index]); }).map((f) => f.id), [mapFields, views]);
  const viewKey = mapFields.map((f) => { const v = views[f.id]; return v?.scene_id && v.index ? `${f.id}:${v.index}:${v.scene_id}:${v.contrast ? 1 : 0}:${v.detail ?? 5}:${f.geom_updated_at ?? ""}` : ""; }).join("|");
  useEffect(() => {
    if (!liveCfg) { setViewOverlays([]); return; }
    let live = true;
    const want = mapFields.flatMap((f) => { const v = views[f.id]; return v?.scene_id && v.index && INDEX_INFO[v.index] ? [{ f, v }] : []; });
    void Promise.all(want.map(async ({ f, v }) => {
      const t = liveTiles(liveCfg, f, v.scene_id!, v.date ?? "", v.index!, null, !!v.contrast, v.detail ?? 5);
      return { id: `${f.id}:${v.index}:${v.scene_id}:${v.contrast ? 1 : 0}:${v.detail ?? 5}`, tiles: await resolveLive(t), bounds: t.bounds, tileSize: t.tileSize, index: v.index };
    })).then((o) => { if (live) setViewOverlays(o); });
    return () => { live = false; };
  }, [viewKey, liveCfg?.provider]); // eslint-disable-line react-hooks/exhaustive-deps
  // playing the index layer through its dates: every date's overlay is loaded on the map first, then they cross-fade
  type Play = { key: string; label: string; frames: PlayFrame[]; overlays: import("@/gis/GisMap").Overlay[]; end: (i: number) => void; release?: () => void };
  const [play, setPlay] = useState<Play | null>(null);
  const [playAt, setPlayAt] = useState(0);
  const [playLoaded, setPlayLoaded] = useState(0);
  const startPlay = (pl: Play, at: number) => { setPlayLoaded(0); setPlayAt(Math.max(0, at)); setPlay(pl); };
  const endPlay = (i: number) => { if (!play) return; play.end(i); play.release?.(); setPlay(null); };
  useEffect(() => { if (play && (tool || drawing)) { play.release?.(); setPlay(null); } }, [tool, drawing]); // eslint-disable-line react-hooks/exhaustive-deps
  const fieldPlay = useFieldPlay(selected ?? null);
  const playField = async () => {
    const r = await fieldPlay.build();
    if (!r) return;
    const p = r.play;
    startPlay({ ...p, end: (i) => { const o = p.obs[i]; if (o) { setActiveObservation(o); setIndexLayerVisible(true); } } }, r.at);
  };
  const fieldPlayCtl = { count: fieldPlay.count, preparing: fieldPlay.preparing, start: () => void playField() };
  // each field's reading of the filling index on the map's date, shown as a glass pin above its name
  const FORAGE = /rhodes|alfalfa|lucerne|grass|forage|clover|berseem|sudan|sorghum.*forage|رودس|برسيم|علف|حشيش|ثيل|جت/i;
  const stageOf = useCallback((id: string) => {
    const f = all.find((x) => x.id === id);
    if (!f || !farmFill.index || INDEX_INFO[farmFill.index]?.group !== "vegetation") return null;
    const forage = !(f.crops ?? []).length || (f.crops ?? []).some((c) => FORAGE.test(`${c.crop} ${c.variety ?? ""}`));
    return stageBadge(stages.data?.fields[id], forage);
  }, [all, farmFill.index, stages.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const fieldPins = useMemo<FieldPin[]>(() => {
    const ix = farmFill.index;
    const ds = farmDates.data?.dates ?? [];
    if (!ix || !ds.length) return [];
    // each field's latest reading on or before the map's date (not every field is seen on every date)
    const until = farmDate ?? ds[ds.length - 1].date;
    const last = new Map<string, { v: number; date: string }>();
    for (const d of ds) if (d.date <= until) for (const [id, v] of Object.entries(d.values ?? {})) last.set(id, { v, date: d.date });
    return scopeFields.flatMap((f) => {
      // a field with a view of its own shows its own index and date
      const v = views[f.id];
      if (v?.scene_id && v.index && INDEX_INFO[v.index]) {
        return v.value != null ? [{ id: f.id, at: f.centroid, ix: v.index, value: v.value, title: `${f.name} · ${INDEX_INFO[v.index].label} ${v.value.toFixed(2)} · ${v.date ?? ""}` }] : [];
      }
      const r = last.get(f.id);
      // the stage is read from the latest images: shown on the latest date, not while looking back
      const st = !farmDate || farmDate === ds[ds.length - 1].date ? stages.data?.fields[f.id] : undefined;
      // forage wording ("ready to cut") for forage crops, and for fields with no crop recorded yet
      const forage = !(f.crops ?? []).length || (f.crops ?? []).some((c) => FORAGE.test(`${c.crop} ${c.variety ?? ""}`));
      return r ? [{ id: f.id, at: f.centroid, ix, value: r.v, title: `${f.name} · ${INDEX_INFO[ix].label} ${r.v.toFixed(2)} · ${r.date}`, name: f.name, stage: st, forage }] : [];
    });
  }, [farmFill.index, farmDates.data, farmDate, scopeFields, views, stages.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const playFarm = async () => {
    const ds = farmDates.data?.dates ?? [];
    if (!liveCfg || !farmFill.index || ds.length < 2) return;
    const ix = farmFill.index;
    const overlays = await Promise.all(ds.map(async (d) => {
      const t = farmTiles(liveCfg, scopeFields, ix, farmFill.contrast, farmId || undefined, d.date, farmFill.detail ?? 5, scopeIds);
      return t ? { tiles: await resolveLive(t), bounds: t.bounds, tileSize: t.tileSize } : null;
    }));
    const cur = farmDate ? ds.findIndex((d) => d.date === farmDate) : -1;
    startPlay({ key: `farm-${ix}-${farmFill.contrast}-${farmId}-${ds.length}`, label: INDEX_INFO[ix].label,
      frames: ds.map((d) => ({ date: d.date, mean: d.mean, change: d.change })), overlays,
      end: (i) => setFarmDate(i >= ds.length - 1 ? null : ds[i].date) }, cur >= 0 ? cur : 0);
  };
  // farm map: open scouting notes of every field (OneSoil shows them on the overview too); click → that field's notes
  const farmNotes = useApi<import("@/lib/api").Note[]>(!selected && !tool ? "/notes?status=open" : null, [!selected && !tool]);
  useEffect(() => {
    if (selected || tool || !farmNotes.data) return;
    const ids = new Set(mapFields.map((f) => f.id));
    const list = farmNotes.data.filter((n) => n.field_id && ids.has(n.field_id));
    setLayers({
      notes: { type: "FeatureCollection", features: list.map((n) => ({ type: "Feature", geometry: { type: "Point", coordinates: [n.lon, n.lat] },
        properties: { id: n.id, color: n.color, status: n.status, pending: false, selected: false } })) },
      onNoteClick: (id: string) => { const n = list.find((x) => x.id === id); if (n?.field_id) openField(n.field_id, "notes"); },
    });
    return () => setLayers({ notes: null, onNoteClick: null });
  }, [selected, tool, farmNotes.data, mapFields, setLayers, openField]);
  const dropped = useMemo(() => mapFields.filter((f) => (overview.data?.[f.id]?.delta ?? 0) <= -0.05).length, [mapFields, overview.data]);
  const split = !!layers.source && (splitOn || vra) && !tool && !drawing;
  const dock = !!selected && !tool && !drawing && (isIndexLayer(mapLayer) || mapLayer.kind === "satellite") && !layers.zones && !layers.analysisOverlay && bulkFields.length === 0;

  return (
    <Workspace.Provider value={ctx}>
      <div className={`wx ${panelOpen || rotation || ghOpen ? "wx--detail" : ""} ${(panelOpen && wide) || rotation || ghOpen ? "wx--wide" : ""} ${listOpen ? "" : "wx--list-closed"} ${vra ? "wx--vra" : ""} ${dock ? "wx--dock" : ""} ${fdock ? "wx--fdock" : ""} wx--sheet-${panelOpen ? sheet : ghOpen ? "full" : "none"}`} data-dock={fdock && peek ? "peek" : undefined}>
        <WorkspaceTopBar
          fields={scoped} farms={farms.data ?? []} seasons={seasons.data ?? []}
          farmId={farmId} setFarmId={setFarmId} seasonId={seasonId} setSeasonId={setSeasonId}
          crop={filters.crop} setCrop={(c) => setFilters({ ...filters, crop: c })}
          selected={selected} onOpenField={(id) => openField(id)}
          onPlace={zoomTo} imagery={imageryChip} imageryControl={selected && imageryChip ? <MapDateChip field={selected} label={imageryChip.label} /> : undefined} onImageryClick={() => setBottomOpen(true)} onSaveLayer={saveLayer ?? undefined} savingLayer={savingLayer}
        />
        <div className="wx-body">
          {modelsMode ? (
            <Suspense fallback={<aside className="wx-explorer" aria-label="3D models" />}><ModelsPanel map={mainMap} /></Suspense>
          ) : ghMode ? (
            <GreenhousesPanel list={ghs} farms={(farms.data ?? []).filter((f) => !farmId || f.id === farmId)} selectedId={ghId ?? null} canWrite={can("fields:write")}
              onOpen={(g) => { nav(`/greenhouses/${g.field_id}`); zoomTo(g.bbox); }} onRegister={() => setGhForm("new")} />
          ) : sensorsMode ? (
            <SensorsPanel ov={sensors} fields={scoped} onFocus={focusPoint} />
          ) : fleetMode ? (
            <FleetPanel live={fleetLive.data} selectedId={assetId ?? null} onSelect={(id) => nav(id ? `/fleet/${id}` : "/fleet")}
              onTrack={onTrack} onPlayhead={setPlayhead} onFocus={zoomTo} />
          ) : (
          <FieldExplorer
            fields={fields.data ? scoped : undefined} loading={fields.loading} overview={overview.data} overviewIx={overviewIx} views={views} farms={(farms.data ?? []).filter((f) => !farmId || f.id === farmId)}
            groups={groups.data ?? []} filters={filters} setFilters={setFilters}
            selectedId={fieldId} checked={bulkSelected} stageOf={stageOf} sceneOf={(id) => stages.data?.fields[id]?.scene_id} hidden={hidden} open={listOpen} setOpen={setListOpen} canWrite={can("fields:write")}
            onOpenField={(id) => openField(id)} onToggleCheck={toggleCheck} onToggleHidden={toggleHidden} onToggleFavorite={toggleFavorite}
            onDrawField={startDraw} onImport={() => setImporting(true)} onAddData={() => openGisDialog({ kind: "add" })} onCreateFarm={() => setFarmModal("new")} onEditFarm={(f) => setFarmModal(f)}
            onDetect={startDetect}
            onFieldMenu={(f, at) => setFieldMenu({ kind: "field", field: f, at })}
            onGroupMenu={(g, at) => setFieldMenu({ kind: "group", group: scopeIds.length ? { ...g, name: `Selected (${scopeIds.length})`, ids: scopeIds } : g, at })}
            onRotation={() => nav("/rotation")}
          />
          )}
          <section className="wx-map">
            <div className={`ws-map-canvas ${split ? "is-split" : ""}`}>
              <GisMap
                fields={mapFields}
                selectedId={fieldId}
                bulkSelectedIds={bulkSelected}
                onPick={modelsMode ? bimPick : (pt) => { const f = wxPick.current; if (!f || !mainMap) return false; const ll = mainMap.unproject([pt.x, pt.y]); return f([ll.lng, ll.lat]); }}
                extraControls={!modelsMode ? <WeatherTools map={mainMap} fields={all} selected={selected} pickRef={wxPick} /> : undefined}
                onSelect={(id) => { if (modelsMode || Date.now() - quietUntil.current < 0) return; if (ghMode && ghByField.has(id)) { nav(`/greenhouses/${id}`); return; } openField(id); }} // a click left over from drawing / saving never opens a field
                overlay={layers.analysisOverlay ?? (indexLayerVisible ? layers.overlay : null)}
                farmOverlay={vra || tool || drawing ? null : farmOverlay}
                fieldOverlays={vra || tool || drawing || play ? [] : viewOverlays}
                playback={play ? { key: play.key, frames: play.overlays, at: playAt, onLoaded: setPlayLoaded } : null}
                zones={zonesOnMap}
                zoneFocus={zoneFocus}
                points={layers.points}
                notes={layers.notes}
                fleet={vra || drawing ? null : fleetLayer}
                onAssetClick={(id) => nav(`/fleet/${id}`)}
                onNoteClick={layers.onNoteClick ?? undefined}
                nav={layers.nav}
                trialStrips={layers.trialStrips}
                drawing={!!drawing}
                remainingHa={limits.data ? limits.data.remaining_ha : undefined}
                onDrawComplete={(g) => { const fid = drawing?.farmId; quietUntil.current = Date.now() + 800; setDrawing(null); setNewGeom({ geometry: g, farmId: fid }); }}
                onDrawCancel={() => setDrawing(null)}
                onDrawSelectField={(id) => { const f = (fields.data ?? []).find((x) => x.id === id); if (f) { setDrawing(null); editBoundary(f); } }}
                fitTo={fit?.bbox ?? null}
                fitKey={fit?.key ?? null}
                aoi={newGeom?.geometry ?? savedAoi?.geometry ?? null}
                fitPaddingBottom={panelOpen && wide && deskWide ? (peek ? 57 : dockPx()) + 24 : dock ? (window.matchMedia("(max-width: 860px)").matches ? 290 : 180) : (fleetMode || sensorsMode) && window.matchMedia("(max-width: 860px)").matches ? Math.round(Math.min(window.innerHeight * 0.52, 560)) : 0}
                weatherField={selected ? { id: selected.id, name: selected.name } : scopeFields.length === 1 && scopeIds.length ? { id: scopeFields[0].id, name: scopeFields[0].name } : null}
                onSplitView={selected ? () => setSplitOpen(true) : undefined}
                fieldLabels={vra ? [] : mapFieldLabels}
                layerState={layerState}
                onLayerStateChange={setLayerState}
                tool={tool}
                onToolCancel={() => setToolState(null)}
                onReady={(m) => { setMainMap(m); if ((process.env.NODE_ENV !== "production")) (window as unknown as { __agsMap: unknown }).__agsMap = m; }}
                layersPanelTop={<GisLayersPanel onZoom={zoomTo} />}
              />
              {splitOpen && selected && <SplitView field={selected} onClose={() => setSplitOpen(false)} />}
              <GisLayersOnMap map={mainMap} />
              {modelsMode && <Suspense fallback={null}><BimMap map={mainMap} active={modelsMode} /></Suspense>}
              {!vra && !drawing && !tool && !selected && !play && <FieldPins map={mainMap} pins={fieldPins} visible onSelect={(id) => openField(id)} />}
              {!vra && !drawing && <SensorPins map={mainMap} stations={sensors.data?.stations ?? []} selected={stationId} onSelect={openStation} />}
              <ValueProbe map={mainMap} disabled={!!tool || !!drawing} resolve={probeTarget} />
              {selected && !tool && !drawing && <MapLayerPicker field={selected} onPlay={dock && !play && isIndexLayer(mapLayer) ? fieldPlayCtl : undefined} />}
              {!selected && !tool && !drawing && (
                /* phones: the farm and season at the top corner (opens the field list) and add a field, as farm apps do */
                <div className="wx-phone-top" data-no-i18n>
                  <button type="button" className="wx-farm-pill" onClick={() => setListOpen(true)} aria-label={currentLang() === "ar" ? "قائمة الحقول" : "Field list"}>
                    <Folder size={19} aria-hidden />
                    <span className="wx-farm-pill-text">
                      <b className="truncate">{farms.data?.find((f) => f.id === farmId)?.name ?? (currentLang() === "ar" ? "كل الحقول" : "All fields")}</b>
                      <small className="truncate num">{scoped.length} {currentLang() === "ar" ? "حقول" : scoped.length === 1 ? "field" : "fields"}{seasons.data?.find((x) => x.id === seasonId) ? ` · ${seasons.data.find((x) => x.id === seasonId)!.name}` : ""}</small>
                    </span>
                    <ChevronsUpDown size={16} aria-hidden />
                  </button>
                  {can("fields:write") && <button type="button" className="wx-phone-add" onClick={() => startDraw()} aria-label={currentLang() === "ar" ? "إضافة حقل" : "Add a field"}><Plus size={20} aria-hidden /></button>}
                </div>
              )}
              {!selected && !tool && !drawing && (
                <FarmMapControls fill={farmFill} setFill={setFarmFill} selected={scopeIds.length} value={farmValue} setValue={setFarmValue}
                  counts={{ filled: Object.keys(overview.data ?? {}).length, total: mapFields.length, dropped }}
                  images={scopeIds.length === 1 ? { count: farmDates.data?.dates.length ?? 0, open: datesOpen, toggle: () => setDatesOpen(!datesOpen) } : undefined}
                  onPlay={!play && (farmDates.data?.dates.length ?? 0) > 1 ? () => void playFarm() : undefined} />
              )}
              {scopeIds.length > 0 && !selected && !tool && !drawing && (
                /* the scope bar: what every tool now works on; ✕ gives the whole farm back */
                <div className="wx-scope" role="status">
                  <Crosshair size={14} aria-hidden />
                  <b className="truncate">{scopeFields.length === 1 ? scopeFields[0].name : `${scopeFields.length} ${currentLang() === "ar" ? "حقول" : "fields"}`}</b>
                  <span className="num">{ha(scopeFields.reduce((t, f) => t + f.area_ha, 0))}</span>
                  <button type="button" aria-label={currentLang() === "ar" ? "إلغاء التحديد" : "Clear the selection"} title={currentLang() === "ar" ? "إلغاء التحديد" : "Clear the selection"} onClick={() => setBulkSelected([])}><X size={14} /></button>
                </div>
              )}
              {play && <IndexPlayer frames={play.frames} label={play.label} at={playAt} setAt={setPlayAt} loaded={playLoaded} onClose={endPlay} />}
              {/* the date cards are one field's images: only with exactly one field ticked */}
              {!play && datesOpen && scopeIds.length === 1 && farmFill.index && !selected && !tool && !drawing && (
                <FarmDatesStrip onPlay={() => void playFarm()} ix={farmFill.index} dates={farmDates.data?.dates ?? []} fields={scopeFields}
                  one={scopeIds.length === 1 ? { id: scopeFields[0].id, name: scopeFields[0].name } : undefined} total={farmDates.data?.fields ?? mapFields.length} loading={farmDates.loading}
                  at={farmDate} setAt={setFarmDate} contrast={farmFill.contrast} setContrast={(c) => setFarmFill({ ...farmFill, contrast: c })}
                  detail={farmFill.detail ?? 5} setDetail={(d) => setFarmFill({ ...farmFill, detail: d })} />
              )}
              {dock && !play && <IndexDock field={selected} onSaveLayer={saveLayer ?? undefined} savingLayer={savingLayer} onPlay={fieldPlayCtl} />}
              {detecting && <div className="wx-detecting"><span className="spinner" /> Detecting the field boundary from Sentinel-2…</div>}
              {split && mainMap && layers.source && <SourcePane main={mainMap} spec={layers.source} onClose={vra ? undefined : () => setSplitOn(false)} />}
              {layers.source && !split && !tool && !drawing && (
                <button type="button" className="src-open" onClick={() => setSplitOn(true)}><Columns2 size={14} /><span className="src-open-long">Compare with {layers.source.subtitle.toLowerCase()}</span><span className="src-open-short">Compare</span></button>
              )}
              <div className="wx-legends">
                {farmFill.index && !fieldId && !layers.legend && !(datesOpen && scopeIds.length === 1) && (
                  <>
                    {/* phones: the scale stands at the map's edge; a tap opens the full legend beside it */}
                    <VerticalRamp ix={farmFill.index} contrast={farmFill.contrast} v={farmDates.data?.dates.at(-1)?.mean} onOpen={() => setLegendFull(!legendFull)} />
                    <div className={`wx-legend-full${legendFull ? " is-open" : ""}`} id="wx-legend-full"><IndexScaleLegend ix={farmFill.index} contrast={farmFill.contrast} farmId={farmId || undefined}
                      detail={farmFill.detail ?? 5} setDetail={(d) => setFarmFill({ ...farmFill, detail: d })}
                      exclude={scopeIds.length ? mapFields.filter((f) => !scopeIds.includes(f.id)).map((f) => f.id) : ownViewIds}
                      fieldCount={scopeIds.length || mapFields.length - ownViewIds.length} scope={scopeIds.length ? "selected" : "farm"} /></div>
                    <button type="button" className={`wx-legend-btn${legendFull ? " is-on" : ""}`} onClick={() => setLegendFull(!legendFull)}
                      aria-expanded={legendFull} aria-controls="wx-legend-full" aria-label={`${legendFull ? "Hide" : "Show"} the legend · ${INDEX_INFO[farmFill.index].label}`}
                      title={`${legendFull ? "Hide" : "Show"} the legend · ${INDEX_INFO[farmFill.index].label}`}>
                      <i style={{ background: indexRampCss(farmFill.index, farmFill.contrast, "0deg") }} aria-hidden /><span>{INDEX_INFO[farmFill.index].label}</span>
                    </button>
                  </>
                )}
                <Legend spec={layers.legend} focus={zoneFocus} onFocus={setZoneFocus} />
                {layerState.imagery.visible && <Legend spec={layers.imageryLegend} />}
              </div>
            </div>
            {selected && <BottomAnalytics field={selected} open={bottomOpen} setOpen={setBottomOpen} />}
          </section>
          {panelOpen && (
            <aside className="wx-detail" onClickCapture={(e) => { if (peek && (e.target as HTMLElement).closest(".fdx-tabs")) setPeek(false); }} data-sheet={sheet} aria-label={`${selected.name} details`} style={{ ["--fdx-dock" as string]: dockH > 0 ? `${dockH}px` : "calc(100% - 120px)" }}>
              <button type="button" className="wx-dock-grip" aria-label="Resize the field panel" title="Drag to resize · double-click to expand"
                onDoubleClick={() => { if (peek) { setPeek(false); setDockH(300); } else if (dockH === 0) setPeek(true); else setDockH(0); }}
                onPointerDown={(e) => {
                  setPeek(false); const y0 = e.clientY, h0 = peek ? 57 : dockPx(), max = window.innerHeight - 160;
                  (e.target as HTMLElement).setPointerCapture(e.pointerId);
                  const move = (ev: PointerEvent) => setDockH(Math.round(Math.min(max, Math.max(220, h0 + y0 - ev.clientY))));
                  const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
                  window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
                }}
                onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); setDockH(Math.min(window.innerHeight - 160, Math.max(220, dockPx() + (e.key === "ArrowUp" ? 24 : -24)))); } }}><span /></button>
              <FieldDetail
                sheet={sheet}
                onSheet={setSheet}
                fields={all}
                onLayout={setLayout}
                key={selected.id}
                field={selected}
                seasons={seasons.data ?? []}
                farms={farms.data ?? []}
                groups={groups.data ?? []}
                startTab={detailTab}
                onClose={() => setFieldPanel("minimized")}
                onDeselect={closeField}
                onDeleted={() => { void fields.reload(); closeField(); }}
                onChanged={refreshAfterEdit}
                onSplit={(created) => { void fields.reload(); toast(`Field split into ${created.length} fields`); }}
                onGroupsChanged={() => { void groups.reload(); }}
              />
            </aside>
          )}
          {ghOpen && gh && (
            <aside className="wx-detail" data-sheet="full" aria-label={`${gh.code} details`}>
              <Suspense fallback={null}><GreenhousePage key={gh.id} gh={gh} field={all.find((f) => f.id === gh.field_id)} farms={farms.data ?? []} canWrite={can("fields:write")}
                onEdit={() => setGhForm(gh)} onShowMap={() => { nav("/greenhouses"); zoomTo(gh.bbox); }} onClose={() => nav("/greenhouses")}
                onChanged={() => void ghs.reload()} onDeleted={() => { void ghs.reload(); nav("/greenhouses"); }} /></Suspense>
            </aside>
          )}
          {selected && fieldPanel === "minimized" && !tool && !drawing && (
            <button type="button" className="wx-reopen" onClick={() => setFieldPanel("open")}>
              <b className="truncate">{selected.name}</b><span className="num">{ha(selected.area_ha)}</span><span className="wx-reopen-cta">Open details</span>
            </button>
          )}
        </div>
      </div>

      {selected && <FieldMapLayer field={selected} />}
      {newGeom && (
        <NewFieldModal geometry={newGeom.geometry} farms={farms.data ?? []} defaultFarmId={newGeom.farmId} onClose={() => { setNewGeom(null); setLayers({ zones: null }); }}
          onCreated={(f) => {
            // the new field stays on the map; its page opens only when it is clicked
            quietUntil.current = Date.now() + 800;
            setSavedAoi({ id: f.id, geometry: newGeom.geometry });
            setNewGeom(null); setLayers({ zones: null }); void fields.reload();
            if (f.bbox) zoomTo(f.bbox as [number, number, number, number]);
            if (!farmFill.index) setFarmFill({ index: "ndvi", contrast: true }); // the analysis is drawn on the new field
            setAwaiting((a) => [...a, f.id]);
            toast(`Field “${f.name}” saved · ${ha(f.area_ha)} — click it on the map to open it`);
          }} />
      )}
      {ghForm && (
        <GreenhouseForm gh={ghForm === "new" ? undefined : ghForm} farms={farms.data ?? []} fields={all.filter((f) => !ghByField.has(f.id))}
          center={() => { const c = mainMap?.getCenter(); return c ? [Number(c.lng.toFixed(7)), Number(c.lat.toFixed(7))] : null; }}
          onClose={() => setGhForm(null)}
          onSaved={(g) => { const isNew = ghForm === "new"; setGhForm(null); void ghs.reload(); void fields.reload(); nav(`/greenhouses/${g.field_id}`); if (isNew) zoomTo(g.bbox); toast(isNew ? L(`Greenhouse ${g.code} registered`, `سُجّل البيت ${g.code}`) : L(`Greenhouse ${g.code} saved`, `حُفظ البيت ${g.code}`)); }} />
      )}
      <GisDialogsHost onZoom={zoomTo} />
      <FieldOptions req={fieldMenu} onClose={() => setFieldMenu(null)} fields={all} farms={farms.data ?? []} groups={groups.data ?? []} seasons={seasons.data ?? []}
        hidden={hiddenSet} canWrite={can("fields:write")} onOpen={(id) => openField(id)} onZoom={zoomTo} onToggleHidden={toggleHidden} onToggleFavorite={toggleFavorite}
        onChanged={refreshAfterEdit} onGroupsChanged={() => { void groups.reload(); }}
        onDeleted={(id) => { void fields.reload(); if (id === fieldId) closeField(); }} setTool={setTool} onDrawField={startDraw}
        onEditFarm={(f) => setFarmModal(f)} onDeleteFarm={(f) => setDeleteFarm(f)} onSelect={(ids) => setBulkSelected((b) => [...new Set([...b, ...ids])])}
        onPreview={setStylePreview} checked={bulkSelected} onMerged={() => setBulkSelected([])} />
      {importing && (
        <ImportModal farms={farms.data ?? []} defaultFarmId={farmId || undefined} onClose={() => setImporting(false)}
          onDone={(n) => { setImporting(false); void fields.reload(); toast(`${n} field(s) imported`); }} />
      )}
      {farmModal && (
        <FarmModal farm={farmModal === "new" ? null : farmModal} onClose={() => setFarmModal(null)}
          onSaved={(f) => { setFarmModal(null); void farms.reload(); toast(`Farm “${f.name}” saved`); }}
          onDelete={farmModal !== "new" ? () => { setDeleteFarm(farmModal); setFarmModal(null); } : undefined} />
      )}
      {deleteFarm && (
        <ConfirmDialog title={`Delete farm “${deleteFarm.name}”?`} onClose={() => setDeleteFarm(null)}
          onConfirm={async () => { await api(`/farms/${deleteFarm.id}`, { method: "DELETE" }); if (farmId === deleteFarm.id) setFarmId(""); void farms.reload(); void fields.reload(); }}>
          <p>The farm is removed. Its {all.filter((f) => f.farm_id === deleteFarm.id).length} field(s) are kept and move to “Without farm”.</p>
        </ConfirmDialog>
      )}
    </Workspace.Provider>
  );
}

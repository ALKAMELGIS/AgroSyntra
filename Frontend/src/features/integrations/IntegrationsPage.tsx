import { Activity, AlertTriangle, ArrowRight, Building2, Check, CheckCircle2, ChevronDown, Clock, Cloud, ExternalLink, FileUp, Link2, Link2Off,
  Lock, MapPinned, MoreVertical, Plug, RefreshCw, RotateCcw, Search, ShieldCheck, Sprout, Tractor, Unplug, Wheat, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import { Alert, Badge, Button, Empty, Modal, Segmented, Skeleton, Switch, useToast } from "@/design-system/components";
import { PageHeader } from "@/design-system/PageHeader";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date } from "@/lib/format";
import { currentLang } from "@/lib/i18n";
import { errorMessage, useApi } from "@/lib/hooks";
import "./integrations.css";

// ---------------------------------------------------------------------------------------------------------------- types
type Settings = { auto_sync: boolean; interval_h: number; import_operations: boolean; yield_maps: boolean; auto_link: boolean; auto_import_fields: boolean;
  update_boundaries: boolean; farms_from_deere: boolean; history_seasons: number };
type Counts = { organizations: number; selected: number; needs_access: number; fields: number; linked: number; unlinked: number; ignored: number; suggested: number;
  boundary_changed: number; operations: number; imported: number; waiting: number; failed: number; machines: number };
type Run = { at: string; reason: string; ok: boolean; error?: string | null; ms: number; [k: string]: unknown };
type Conn = { id: string; status: "active" | "needs_auth" | "error"; authorized: boolean; account: { name?: string; email?: string }; connected_at?: string;
  connected_by?: string; environment: string; token: { expires_at?: number; refreshed_at?: number; has_refresh: boolean; scope: string };
  last_sync_at: string | null; next_sync_at: string | null; last_error: string | null;
  sync: { state: "idle" | "running"; step?: string | null; started_at?: string; finished_at?: string; last: Record<string, unknown> };
  runs: Run[]; settings: Settings; counts: Counts; files_organization_id?: string | null };
type Status = { platform: { configured: boolean; environment: string }; permissions: { manage: boolean; write: boolean }; connection: Conn | null };
type Org = { id: string; name: string; type: string; access: "granted" | "needs_access"; connections_url: string | null; selected: boolean; fields: number; last_sync_at: string | null; error: string | null };
type DField = { id: string; deere_id: string; organization: string; name: string; farm: string; client: string; area_ha: number | null; has_boundary: boolean;
  archived: boolean; link: "none" | "linked" | "imported" | "ignored"; field_id: string | null; field_name: string | null; suggestion_id: string | null;
  suggestion_name: string | null; suggestion_score: number | null; boundary_changed: boolean; operations: number; error: string | null };
type FieldsResp = { fields: DField[]; local_fields: { id: string; name: string; area_ha: number; linked: boolean }[]; farms: { id: string; name: string }[] };
type Op = { id: string; type: string; crop: string; season: string; start: string | null; end: string | null; deere_field: string; field_id: string | null;
  field_name: string | null; area_ha: number | null; products: string[]; varieties: string[]; machines: string[]; summary: Record<string, string>;
  status: "new" | "ready" | "pending" | "imported" | "failed" | "skipped"; error: string | null; operation_id: string | null; yield_map_id: string | null };

const J = "/integrations/john-deere";
const STEP: Record<string, string> = { queued: "Starting…", organizations: "Reading organizations…", fields: "Syncing fields and boundaries…",
  operations: "Reading field operations…", importing: "Importing operations…" };
const OP_ICON: Record<string, ReactElement> = { harvest: <Wheat size={16} />, seeding: <Sprout size={16} />, application: <Cloud size={16} />, tillage: <Tractor size={16} />, other: <Activity size={16} /> };
const OP_LABEL: Record<string, string> = { harvest: "Harvest", seeding: "Seeding", application: "Application", tillage: "Tillage", other: "Other" };

/** A sync error in words a farmer can act on; the technical detail stays in the tooltip. */
function friendlyError(e: string): string {
  if (/unreachable|timed? ?out|connect/i.test(e)) return "Could not reach John Deere. Try Sync now again in a few minutes.";
  if (/40[13]|forbidden|unauthori[sz]ed|expired|invalid_grant/i.test(e)) return "John Deere did not accept the sign-in. Connect the account again.";
  return e;
}
function ago(s?: string | number | null): string {
  if (s == null || s === "") return "—";
  const t = typeof s === "number" ? s * 1000 : Date.parse(s);
  const d = (Date.now() - t) / 1000;
  if (d < -60) { const m = Math.round(-d / 60); return m < 60 ? `in ${m} min` : `in ${Math.round(m / 60)} h`; }
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.round(d / 60)} min ago`;
  if (d < 86400) return `${Math.round(d / 3600)} h ago`;
  return date(new Date(t).toISOString());
}

// ---------------------------------------------------------------------------------------------------------------- page
export default function IntegrationsPage() {
  const toast = useToast();
  const { me } = useAuth();
  const st = useApi<Status>(J);
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const c = st.data?.connection ?? null;
  const running = c?.sync.state === "running";

  // OAuth / organisation-sharing return
  useEffect(() => {
    const r = params.get("deere");
    if (!r) return;
    const msg: Record<string, [string, boolean]> = {
      connected: ["John Deere connected — your organizations and fields are syncing", false], organizations: ["Organizations updated", false],
      cancelled: ["John Deere sign-in was cancelled", true], failed: ["John Deere sign-in didn't finish — please try again", true],
      invalid: ["That sign-in link expired — start again", true] };
    const m = msg[r];
    if (m) toast(m[0], m[1]);
    if (r === "organizations") void api(`${J}/organizations/refresh`, { method: "POST" }).catch(() => undefined).then(() => st.reload({ silent: true }));
    params.delete("deere");
    setParams(params, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // follow a running sync
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => st.reload({ silent: true }), 2500);
    return () => window.clearInterval(t);
  }, [running, st]);

  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await fn(); if (ok) toast(ok); await st.reload({ silent: true }); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const connect = () => act("connect", async () => { const r = await api<{ url: string }>(`${J}/connect`, { method: "POST" }); window.location.assign(r.url); });
  const sync = () => act("sync", () => api(`${J}/sync`, { method: "POST" }), "Sync started");

  return (
    <div className="page ig">
      <PageHeader title="Integrations" icon={<Plug size={22} />} sub="Connect the systems your farm already works with" />
      {st.loading && !st.data ? <Skeleton kind="cards" rows={3} /> : st.error ? <Alert tone="error">{st.error.message}</Alert> : st.data && (
        !st.data.platform.configured && !c ? <NotAvailable owner={!!me?.user.is_superadmin} /> :
        !c || (!c.authorized && c.status === "needs_auth" && !c.counts.fields) ? <ConnectHero canManage={st.data.permissions.manage} busy={busy === "connect"} onConnect={connect} error={c?.last_error} /> :
        <Connected s={st.data} c={c} busy={busy} running={running} onSync={sync} onConnect={connect} reload={() => st.reload({ silent: true })}
          onRefresh={() => act("refresh", () => api(`${J}/refresh-token`, { method: "POST" }), "John Deere sign-in refreshed")}
          onDisconnect={() => setConfirmOff(true)} />
      )}
      {confirmOff && c && (
        <Modal title="Disconnect John Deere?" onClose={() => setConfirmOff(false)}
          footer={<><Button onClick={() => setConfirmOff(false)}>Cancel</Button>
            <Button variant="danger" loading={busy === "off"} onClick={() => act("off", async () => { await api(J, { method: "DELETE" }); setConfirmOff(false); }, "John Deere disconnected")}>Disconnect</Button></>}>
          <p>AgroSyntra stops syncing and the sign-in is revoked at John Deere. Fields, operations and yield maps already imported stay in AgroSyntra; the links to John Deere fields are removed.</p>
          <p className="subtle">You can connect again at any time — mapping starts over from the automatic matches.</p>
        </Modal>
      )}
    </div>
  );
}

function NotAvailable({ owner }: { owner: boolean }) {
  return (
    <div className="card ig-hero">
      <div className="ig-brand"><span className="ig-brand-mark" aria-hidden><Tractor size={26} /></span>
        <div><h2>John Deere Operations Center</h2><p className="subtle">Fields, boundaries and field operations from your John Deere account.</p></div></div>
      <Alert tone="info">{owner ? <>Add the platform's John Deere application in <Link to="/admin/settings">Admin → Platform settings</Link> to let organizations connect.</> :
        "John Deere connections aren't available on this platform yet. Ask your AgroSyntra administrator to enable them."}</Alert>
    </div>
  );
}

function ConnectHero({ canManage, busy, onConnect, error }: { canManage: boolean; busy: boolean; onConnect: () => void; error?: string | null }) {
  const items = [
    { icon: <MapPinned size={18} />, t: "Fields & boundaries", d: "Every field with its active boundary, farm and client" },
    { icon: <Wheat size={18} />, t: "Field operations", d: "Harvest, application, seeding and tillage with their totals" },
    { icon: <Tractor size={18} />, t: "Machines", d: "Your fleet's positions on the live map" },
    { icon: <FileUp size={18} />, t: "Prescriptions", d: "Variable-rate maps sent to the displays wirelessly" },
  ];
  return (
    <div className="card ig-hero">
      <div className="ig-brand">
        <span className="ig-brand-mark" aria-hidden><Tractor size={26} /></span>
        <div><h2>John Deere Operations Center</h2><p className="subtle">Bring your John Deere data into AgroSyntra and keep it in sync automatically.</p></div>
      </div>
      {error && <Alert tone="warning">{error}</Alert>}
      <ul className="ig-feats">{items.map((x) => <li key={x.t}><span aria-hidden>{x.icon}</span><div><b>{x.t}</b><small>{x.d}</small></div></li>)}</ul>
      <ol className="ig-steps">
        <li><span>1</span><div><b>Sign in with John Deere</b><small>On John Deere's own page — AgroSyntra never sees your password</small></div></li>
        <li><span>2</span><div><b>Share your organizations</b><small>Choose which Operations Center organizations AgroSyntra may read</small></div></li>
        <li><span>3</span><div><b>Map your fields</b><small>Matching fields link automatically; import the rest in one click</small></div></li>
      </ol>
      <div className="ig-hero-foot">
        {canManage ? <Button variant="primary" size="lg" loading={busy} icon={<Link2 size={17} />} onClick={onConnect}>Connect John Deere</Button>
          : <Alert tone="info">Ask an owner or admin of your organization to connect John Deere.</Alert>}
        <span className="ig-secure"><ShieldCheck size={15} aria-hidden /> Official OAuth 2.0 sign-in · encrypted tokens · disconnect any time</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------- connected
type Tab = "fields" | "operations" | "organizations" | "settings" | "activity";

function Connected({ s, c, busy, running, onSync, onConnect, onRefresh, onDisconnect, reload }: {
  s: Status; c: Conn; busy: string | null; running: boolean; onSync: () => void; onConnect: () => void; onRefresh: () => void; onDisconnect: () => void; reload: () => void;
}) {
  const [tab, setTab] = useState<Tab>(() => (c.counts.selected ? "fields" : "organizations"));
  const [menu, setMenu] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const k = c.counts;
  const tone = running ? "navy" : c.status === "active" ? "green" : c.status === "needs_auth" ? "danger" : "warn";
  const label = running ? (STEP[c.sync.step ?? ""] ?? "Syncing…") : c.status === "active" ? "Connected" : c.status === "needs_auth" ? "Sign in again" : "Needs attention";
  const { manage, write } = s.permissions;
  return (
    <>
      <section className="card ig-head" aria-label="John Deere connection">
        <div className="ig-brand">
          <span className="ig-brand-mark" aria-hidden><Tractor size={24} /></span>
          <div className="ig-who">
            <div className="row wrap" style={{ gap: 8 }}><h2>John Deere Operations Center</h2>
              <Badge tone={tone}>{running && <span className="spinner ig-spin" aria-hidden />}{label}</Badge>
              {c.environment === "sandbox" && <Badge tone="lime">Sandbox</Badge>}</div>
            <p className="subtle truncate">{c.account.name || c.account.email ? <>{c.account.name}{c.account.name && c.account.email ? " · " : ""}<span dir="ltr">{c.account.email}</span></> : "Signed in"}
              {c.connected_by ? <> · connected by {c.connected_by}</> : null}</p>
          </div>
        </div>
        <div className="ig-head-actions">
          {write && <Button variant="primary" icon={<RefreshCw size={15} className={running ? "ig-rot" : undefined} />} loading={busy === "sync"} disabled={running || c.status === "needs_auth"} onClick={onSync}>
            {running ? "Syncing" : "Sync now"}</Button>}
          {manage && (
            <button ref={menuBtn} type="button" className="ig-more" aria-label="Connection options" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><MoreVertical size={18} /></button>
          )}
          {menu && menuBtn.current && <Menu anchor={menuBtn.current} onClose={() => setMenu(false)} items={[
            { icon: <RotateCcw size={15} />, label: "Refresh sign-in", hint: "Get a new access token now", run: onRefresh },
            { icon: <Link2 size={15} />, label: "Reconnect", hint: "Sign in again, e.g. with more permissions", run: onConnect },
            { icon: <Unplug size={15} />, label: "Disconnect", danger: true, run: onDisconnect },
          ]} />}
        </div>
        <dl className="ig-meta">
          <div><dt>Last sync</dt><dd>{ago(c.last_sync_at)}</dd></div>
          <div><dt>Next sync</dt><dd>{c.settings.auto_sync ? (c.next_sync_at ? ago(c.next_sync_at).replace("just now", "soon") : "—") : "Manual"}</dd></div>
          <div><dt>Sign-in</dt><dd>{c.token.has_refresh ? <><Lock size={12} aria-hidden /> <span data-no-i18n>{currentLang() === "ar" ? "نشط" : "Active"}{c.token.refreshed_at ? (currentLang() === "ar" ? ` · جُدّد ${ago(c.token.refreshed_at)}` : ` · renewed ${ago(c.token.refreshed_at)}`) : ""}</span></> : "—"}</dd></div>
        </dl>
      </section>

      {c.status === "needs_auth" && <Alert tone="critical"><div className="ig-alert"><span title={c.last_error ?? undefined}>{c.last_error ? friendlyError(c.last_error) : "John Deere needs you to sign in again."}</span>
        {manage && <Button size="sm" variant="primary" onClick={onConnect}>Sign in again</Button>}</div></Alert>}
      {c.status === "error" && c.last_error && !running && <Alert tone="warning"><span title={c.last_error}>{friendlyError(c.last_error)}</span></Alert>}
      {!running && c.status === "active" && k.selected === 0 && <Alert tone="info"><div className="ig-alert"><span>Choose the John Deere organizations to sync.</span>
        <Button size="sm" onClick={() => setTab("organizations")}>Organizations</Button></div></Alert>}

      <div className="ig-stats">
        <Stat icon={<Building2 size={17} />} label="Organizations" value={`${k.selected}`} sub={k.needs_access ? `${k.needs_access} not shared yet` : `of ${k.organizations}`} onClick={() => setTab("organizations")} />
        <Stat icon={<MapPinned size={17} />} label="Fields linked" value={`${k.linked}`} sub={`of ${k.fields}${k.suggested ? ` · ${k.suggested} to review` : ""}`} onClick={() => setTab("fields")} warn={k.suggested + k.boundary_changed > 0} />
        <Stat icon={<Wheat size={17} />} label="Operations" value={`${k.imported}`} sub={k.waiting ? `${k.waiting} waiting` : k.failed ? `${k.failed} failed` : "imported"} onClick={() => setTab("operations")} warn={k.failed > 0} />
        <Stat icon={<Tractor size={17} />} label="Machines" value={`${k.machines}`} sub="on the fleet map" to="/fleet" />
      </div>

      <div className="ig-tabs" role="tablist" aria-label="John Deere data">
        {([["fields", "Fields", k.suggested + k.boundary_changed], ["operations", "Operations", k.failed], ["organizations", "Organizations", k.needs_access],
          ["settings", "Settings", 0], ["activity", "Activity", 0]] as [Tab, string, number][]).map(([id, l, n]) => (
          <button key={id} role="tab" type="button" aria-selected={tab === id} onClick={() => setTab(id)}>{l}{n > 0 && <i>{n}</i>}</button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === "fields" && <FieldsTab write={write} running={running} version={c.sync.finished_at ?? ""} onChanged={reload} />}
        {tab === "operations" && <OperationsTab write={write} version={c.sync.finished_at ?? ""} onChanged={reload} />}
        {tab === "organizations" && <OrgsTab manage={manage} write={write} filesOrg={c.files_organization_id ?? null} version={c.sync.finished_at ?? ""} onChanged={reload} />}
        {tab === "settings" && <SettingsTab c={c} manage={manage} onSaved={reload} />}
        {tab === "activity" && <ActivityTab runs={c.runs} />}
      </div>
    </>
  );
}

function Stat({ icon, label, value, sub, onClick, to, warn }: { icon: ReactElement; label: string; value: string; sub: string; onClick?: () => void; to?: string; warn?: boolean }) {
  const inner = <><span className="ig-stat-ico" aria-hidden>{icon}</span><span className="ig-stat-l">{label}</span><b className="num">{value}</b>
    <small className={warn ? "is-warn" : undefined}>{sub}</small></>;
  return to ? <Link className="ig-stat" to={to}>{inner}</Link> : <button type="button" className="ig-stat" onClick={onClick}>{inner}</button>;
}

function Menu({ anchor, items, onClose }: { anchor: HTMLElement; onClose: () => void;
  items: { icon: ReactElement; label: string; hint?: string; danger?: boolean; run: () => void }[] }) {
  const r = anchor.getBoundingClientRect();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("mousedown", down);
    window.addEventListener("keydown", esc);
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return () => { document.removeEventListener("mousedown", down); window.removeEventListener("keydown", esc); };
  }, [anchor, onClose]);
  const w = 260;
  const rtl = document.documentElement.dir === "rtl";
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, rtl ? r.left : r.right - w));
  return createPortal(
    <div ref={ref} className="ig-menu" role="menu" style={{ top: r.bottom + 6, left, width: w }}>
      {items.map((x) => (
        <button key={x.label} type="button" role="menuitem" className={x.danger ? "is-danger" : undefined} onClick={() => { onClose(); x.run(); }}>
          <span aria-hidden>{x.icon}</span><span><b>{x.label}</b>{x.hint && <small>{x.hint}</small>}</span>
        </button>
      ))}
    </div>, document.body);
}

// ---------------------------------------------------------------------------------------------------------------- fields
type Show = "all" | "unlinked" | "suggested" | "linked" | "ignored" | "changed";

function FieldsTab({ write, running, version, onChanged }: { write: boolean; running: boolean; version: string; onChanged: () => void }) {
  const toast = useToast();
  const [show, setShow] = useState<Show>("all");
  const [q, setQ] = useState("");
  const [qq, setQq] = useState("");
  useEffect(() => { const t = window.setTimeout(() => setQq(q), 250); return () => window.clearTimeout(t); }, [q]);
  const data = useApi<FieldsResp>(`${J}/fields?show=${show}&q=${encodeURIComponent(qq)}`, [version]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [importing, setImporting] = useState<string[] | null>(null);
  const [compare, setCompare] = useState<DField | null>(null);
  useEffect(() => setSel(new Set()), [show, qq, version]);
  const rows = data.data?.fields ?? [];
  const local = data.data?.local_fields ?? [];
  const selectable = rows.filter((r) => r.link === "none" || r.link === "ignored");
  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await fn(); if (ok) toast(ok); await data.reload({ silent: true }); onChanged(); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const suggestions = rows.filter((r) => r.link === "none" && r.suggestion_id).length;

  return (
    <div className="card ig-panel">
      <div className="ig-toolbar">
        <Segmented<Show> value={show} onChange={setShow} options={[{ id: "all", label: "All" }, { id: "unlinked", label: "To map" }, { id: "suggested", label: "Suggested" },
          { id: "linked", label: "Linked" }, { id: "changed", label: "Boundary changed" }, { id: "ignored", label: "Ignored" }]} />
        <label className="ig-search"><Search size={15} aria-hidden /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search field, farm or client" aria-label="Search fields" /></label>
      </div>
      {write && (sel.size > 0 || suggestions > 0) && (
        <div className="ig-bulk" role="region" aria-label="Bulk actions">
          {sel.size > 0 ? <>
            <span><b className="num">{sel.size}</b> selected</span>
            <Button size="sm" variant="primary" icon={<FileUp size={14} />} onClick={() => setImporting([...sel])}>Import as new fields</Button>
            <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Clear</Button>
          </> : <>
            <span data-no-i18n><CheckCircle2 size={15} aria-hidden /> {currentLang() === "ar" ? <><b className="num">{suggestions}</b> من حقول John Deere {suggestions === 1 ? "يطابق" : "تطابق"} حقولك</> : <><b className="num">{suggestions}</b> John Deere {suggestions === 1 ? "field matches" : "fields match"} one of your fields</>}</span>
            <Button size="sm" variant="primary" loading={busy === "accept"} icon={<Check size={14} />} onClick={() => run("accept", () => api(`${J}/fields/accept-suggestions`, { body: {} }), "Matches linked")}>Link all matches</Button>
          </>}
        </div>
      )}
      {data.loading && !data.data ? <Skeleton rows={6} /> : !rows.length ? (
        <Empty icon={<MapPinned size={22} />} title={running ? "Syncing fields…" : show === "all" && !qq ? "No fields yet" : "Nothing here"}
          text={show === "all" && !qq ? "Fields of the selected John Deere organizations appear here after the sync." : "Try another filter."} />
      ) : (
        <div className="ig-list" role="table" aria-label="John Deere fields">
          <div className="ig-row ig-row-head" role="row">
            <span role="columnheader">{write && selectable.length > 0 && <input type="checkbox" aria-label="Select all"
              checked={selectable.every((r) => sel.has(r.id))} onChange={(e) => setSel(e.target.checked ? new Set(selectable.map((r) => r.id)) : new Set())} />}</span>
            <span role="columnheader">John Deere field</span><span role="columnheader" className="ig-c-area">Area</span><span role="columnheader">AgroSyntra field</span><span role="columnheader" aria-label="Actions" /><span role="columnheader" />
          </div>
          {rows.map((r) => (
            <FieldRow key={r.id} r={r} write={write} local={local} selected={sel.has(r.id)} busy={busy}
              onSelect={(v) => setSel((s) => { const n = new Set(s); if (v) n.add(r.id); else n.delete(r.id); return n; })}
              onLink={(fid) => run(`link-${r.id}`, () => api(`${J}/fields/${r.id}/link`, { body: { field_id: fid } }), "Field linked")}
              onAccept={() => r.suggestion_id && run(`link-${r.id}`, () => api(`${J}/fields/${r.id}/link`, { body: { field_id: r.suggestion_id } }), "Field linked")}
              onImport={() => setImporting([r.id])}
              onUnlink={() => run(`un-${r.id}`, () => api(`${J}/fields/${r.id}/unlink`, { method: "POST" }), "Link removed")}
              onIgnore={() => run(`ig-${r.id}`, () => api(`${J}/fields/${r.id}/ignore`, { method: "POST" }), "Field ignored")}
              onRestore={() => run(`re-${r.id}`, () => api(`${J}/fields/${r.id}/restore`, { method: "POST" }))}
              onApply={() => run(`ap-${r.id}`, () => api(`${J}/fields/${r.id}/apply-boundary`, { method: "POST" }), "Boundary updated from John Deere")}
              onCompare={() => setCompare(r)} />
          ))}
        </div>
      )}
      {importing && <ImportDialog ids={importing} rows={rows} farms={data.data?.farms ?? []} onClose={() => setImporting(null)}
        onDone={(n) => { setImporting(null); setSel(new Set()); toast(`${n} field${n === 1 ? "" : "s"} imported`); void data.reload({ silent: true }); onChanged(); }} />}
      {compare && <CompareDialog r={compare} onClose={() => setCompare(null)} />}
    </div>
  );
}

function FieldRow({ r, write, local, selected, busy, onSelect, onLink, onAccept, onImport, onUnlink, onIgnore, onRestore, onApply, onCompare }: {
  r: DField; write: boolean; local: FieldsResp["local_fields"]; selected: boolean; busy: string | null; onSelect: (v: boolean) => void; onLink: (fid: string) => void;
  onAccept: () => void; onImport: () => void; onUnlink: () => void; onIgnore: () => void; onRestore: () => void; onApply: () => void; onCompare: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const linked = r.link === "linked" || r.link === "imported";
  const can = write && !r.archived;
  return (
    <div className={`ig-row ${linked ? "is-linked" : ""} ${r.link === "ignored" ? "is-ignored" : ""}`} role="row">
      <span role="cell">{can && (r.link === "none" || r.link === "ignored") && <input type="checkbox" checked={selected} onChange={(e) => onSelect(e.target.checked)} aria-label={`Select ${r.name}`} />}</span>
      <span role="cell" className="ig-name">
        <b>{r.name}</b>
        <small>{[r.client, r.farm].filter(Boolean).join(" · ") || r.organization}{r.operations ? ` · ${r.operations} operations` : ""}</small>
        {!r.has_boundary && <small className="is-warn">No boundary in John Deere</small>}
      </span>
      <span role="cell" className="ig-c-area num">{r.area_ha != null ? `${r.area_ha.toLocaleString(undefined, { maximumFractionDigits: 1 })} ha` : "—"}</span>
      <span role="cell" className="ig-map">
        {linked ? (
          <span className="ig-linked"><Link2 size={14} aria-hidden /><Link to={`/fields/${r.field_id}`}>{r.field_name ?? "Field"}</Link>
            {r.link === "imported" && <Badge>Imported</Badge>}{r.boundary_changed && <Badge tone="warn">Boundary changed</Badge>}</span>
        ) : r.link === "ignored" ? <span className="subtle">Ignored</span> : r.suggestion_id ? (
          <span className="ig-suggest"><span>Matches <b>{r.suggestion_name}</b> <i className="num">{Math.round((r.suggestion_score ?? 0) * 100)}%</i></span>
            {can && <Button size="sm" variant="primary" loading={busy === `link-${r.id}`} onClick={onAccept}>Link</Button>}</span>
        ) : can ? (
          <span className="ig-pick">
            <select className="select" value="" aria-label={`Link ${r.name} to`} onChange={(e) => e.target.value && onLink(e.target.value)}>
              <option value="">Link to a field…</option>
              {local.map((f) => <option key={f.id} value={f.id} disabled={f.linked}>{f.name}{f.linked ? " (linked)" : ""}</option>)}
            </select>
            <span className="ig-or">or</span>
            <Button size="sm" disabled={!r.has_boundary} onClick={onImport}>Import</Button>
          </span>
        ) : <span className="subtle">Not linked</span>}
      </span>
      <span role="cell" className="ig-actions">
        {r.boundary_changed && can && <Button size="sm" loading={busy === `ap-${r.id}`} onClick={onApply}>Update boundary</Button>}
      </span>
      <span role="cell" className="ig-kebab">
        <button ref={btn} type="button" className="ig-more" aria-label={`Options for ${r.name}`} aria-haspopup="menu" onClick={() => setMenu((m) => !m)}><MoreVertical size={16} /></button>
        {menu && btn.current && <Menu anchor={btn.current} onClose={() => setMenu(false)} items={[
          ...(r.has_boundary ? [{ icon: <MapPinned size={15} />, label: "Compare boundaries", run: onCompare }] : []),
          ...(can && r.boundary_changed ? [{ icon: <RefreshCw size={15} />, label: "Update boundary", hint: "Use the boundary from John Deere", run: onApply }] : []),
          ...(can && linked ? [{ icon: <Link2Off size={15} />, label: "Unlink", hint: "Keep the AgroSyntra field, stop syncing it", run: onUnlink }] : []),
          ...(can && r.link !== "ignored" ? [{ icon: <X size={15} />, label: "Ignore", hint: "Don't sync this John Deere field", run: onIgnore }] : []),
          ...(can && r.link === "ignored" ? [{ icon: <RotateCcw size={15} />, label: "Restore", run: onRestore }] : []),
        ]} />}
      </span>
    </div>
  );
}

function ImportDialog({ ids, rows, farms, onClose, onDone }: { ids: string[]; rows: DField[]; farms: { id: string; name: string }[]; onClose: () => void; onDone: (n: number) => void }) {
  const toast = useToast();
  const [farm, setFarm] = useState("");
  const [busy, setBusy] = useState(false);
  const chosen = rows.filter((r) => ids.includes(r.id));
  const ha = chosen.reduce((a, r) => a + (r.area_ha ?? 0), 0);
  const go = async () => {
    setBusy(true);
    try { const r = await api<{ imported: number }>(`${J}/fields/import`, { body: { ids, farm_id: farm || null } }); onDone(r.imported); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  return (
    <Modal title={ids.length === 1 ? "Import field" : `Import ${ids.length} fields`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={go}>Import</Button></>}>
      <p>{ids.length === 1 ? <>“{chosen[0]?.name}”</> : <>{ids.length} fields</>} · <span className="num">{ha.toLocaleString(undefined, { maximumFractionDigits: 1 })} ha</span> — created in AgroSyntra with the John Deere boundary, and kept linked for updates and operations.</p>
      <label className="ig-label">Farm
        <select className="select" value={farm} onChange={(e) => setFarm(e.target.value)}>
          <option value="">As in John Deere (created when missing)</option>
          {farms.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select></label>
    </Modal>
  );
}

function outline(gs: (GeoJSON.MultiPolygon | GeoJSON.Polygon | null | undefined)[], size = 280, pad = 14): string[] {
  const polys = gs.map((g) => (g ? (g.type === "Polygon" ? [g.coordinates] : g.coordinates) : []));
  const pts = polys.flat(3) as unknown as number[][];
  if (!pts.length) return gs.map(() => "");
  const lat0 = pts.reduce((a, p) => a + p[1], 0) / pts.length, k = Math.cos((lat0 * Math.PI) / 180);
  const xs = pts.map((p) => p[0] * k), ys = pts.map((p) => p[1]);
  const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
  const s = (size - pad * 2) / Math.max(maxx - minx, maxy - miny, 1e-9);
  const ox = pad + (size - pad * 2 - (maxx - minx) * s) / 2, oy = pad + (size - pad * 2 - (maxy - miny) * s) / 2;
  return polys.map((pp) => pp.map((poly) => poly.map((ring) => "M" + ring.map((p) => `${(ox + (p[0] * k - minx) * s).toFixed(1)},${(oy + (maxy - p[1]) * s).toFixed(1)}`).join("L") + "Z").join("")).join(""));
}

function CompareDialog({ r, onClose }: { r: DField; onClose: () => void }) {
  const d = useApi<{ deere: GeoJSON.MultiPolygon | null; local: { id: string; name: string; geometry: GeoJSON.MultiPolygon } | null }>(`${J}/fields/${r.id}/boundary`);
  const [a, b] = useMemo(() => (d.data ? outline([d.data.deere, d.data.local?.geometry]) : ["", ""]), [d.data]);
  return (
    <Modal title={r.name} onClose={onClose}>
      {d.loading ? <Skeleton rows={4} /> : (
        <div className="ig-compare">
          <svg viewBox="0 0 280 280" role="img" aria-label="Boundaries compared">
            {b && <path d={b} className="ig-cmp-local" />}
            {a && <path d={a} className="ig-cmp-deere" />}
          </svg>
          <ul className="ig-legend">
            <li><i className="ig-sw-deere" />John Deere boundary</li>
            {d.data?.local && <li><i className="ig-sw-local" />{d.data.local.name} (AgroSyntra)</li>}
          </ul>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------------------------- operations
type OpShow = "all" | "imported" | "waiting" | "failed";

function OperationsTab({ write, version, onChanged }: { write: boolean; version: string; onChanged: () => void }) {
  const toast = useToast();
  const [show, setShow] = useState<OpShow>("all");
  const [type, setType] = useState("");
  const [season, setSeason] = useState("");
  const data = useApi<{ total: number; seasons: string[]; operations: Op[] }>(`${J}/operations?status=${show}${type ? `&type=${type}` : ""}${season ? `&season=${season}` : ""}`, [version]);
  const [busy, setBusy] = useState<string | null>(null);
  const retry = async (o: Op) => {
    setBusy(o.id);
    try { const r = await api<{ status: string; error: string | null }>(`${J}/operations/${o.id}/import`, { method: "POST" });
      toast(r.status === "imported" ? "Operation imported" : r.status === "pending" ? "John Deere is still preparing this operation's data" : r.error ?? "Not imported", r.status !== "imported" && r.status !== "pending");
      await data.reload({ silent: true }); onChanged(); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const ops = data.data?.operations ?? [];
  return (
    <div className="card ig-panel">
      <div className="ig-toolbar">
        <Segmented<OpShow> value={show} onChange={setShow} options={[{ id: "all", label: "All" }, { id: "imported", label: "Imported" }, { id: "waiting", label: "Waiting" }, { id: "failed", label: "Failed" }]} />
        <div className="row" style={{ gap: 8 }}>
          <select className="select" value={type} onChange={(e) => setType(e.target.value)} aria-label="Operation type">
            <option value="">All types</option>{Object.entries(OP_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <select className="select" value={season} onChange={(e) => setSeason(e.target.value)} aria-label="Season">
            <option value="">All seasons</option>{(data.data?.seasons ?? []).map((s) => <option key={s} value={s}>{s}</option>)}</select>
        </div>
      </div>
      {data.loading && !data.data ? <Skeleton rows={5} /> : !ops.length ? (
        <Empty icon={<Wheat size={22} />} title="No operations yet" text="Operations of linked fields appear here: harvest, application, seeding and tillage. Link or import fields to start." />
      ) : (
        <ul className="ig-ops">
          {ops.map((o) => (
            <li key={o.id} className={`ig-op is-${o.status}`}>
              <span className={`ig-op-ico t-${o.type}`} aria-hidden>{OP_ICON[o.type] ?? OP_ICON.other}</span>
              <div className="ig-op-main">
                <div className="ig-op-top"><b>{OP_LABEL[o.type] ?? o.type}{o.crop ? ` · ${o.crop.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase())}` : ""}</b>
                  <span className="subtle">{o.start ? date(o.start) : o.season}</span></div>
                <div className="subtle ig-op-field">{o.field_id ? <Link to={`/fields/${o.field_id}`}>{o.field_name}</Link> : o.deere_field}{o.area_ha ? ` · ${o.area_ha.toLocaleString(undefined, { maximumFractionDigits: 1 })} ha` : ""}
                  {[...o.products, ...o.varieties].length ? ` · ${[...o.products, ...o.varieties].slice(0, 3).join(", ")}` : ""}</div>
                {Object.keys(o.summary).length > 0 && <div className="ig-chips">{Object.entries(o.summary).filter(([k]) => k !== "Area").slice(0, 4).map(([k, v]) => <span key={k}><small>{k}</small>{v}</span>)}</div>}
                {o.error && <small className={o.status === "failed" ? "is-err" : "is-warn"}>{o.error}</small>}
              </div>
              <div className="ig-op-side">
                <Badge tone={o.status === "imported" ? "green" : o.status === "failed" ? "danger" : o.status === "pending" ? "navy" : "warn"}>
                  {o.status === "imported" ? "Imported" : o.status === "pending" ? "Preparing data" : o.status === "failed" ? "Failed" : o.status === "new" ? "Field not linked" : o.status === "skipped" ? "Skipped" : "Ready"}</Badge>
                {o.yield_map_id && <Link className="ig-mini" to={`/fields/${o.field_id}?tab=yield`}>Yield map <ArrowRight size={12} /></Link>}
                {write && ["failed", "pending", "ready", "skipped"].includes(o.status) && <Button size="sm" loading={busy === o.id} onClick={() => retry(o)}>{o.status === "ready" ? "Import" : "Retry"}</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {data.data && data.data.total > ops.length && <p className="subtle ig-more-note">Showing the latest {ops.length} of {data.data.total}.</p>}
      {ops.some((o) => o.status === "imported") && <p className="ig-more-note"><Link to="/operations">Open Operations <ArrowRight size={13} /></Link></p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------- organisations
function OrgsTab({ manage, write, filesOrg, version, onChanged }: { manage: boolean; write: boolean; filesOrg: string | null; version: string; onChanged: () => void }) {
  const toast = useToast();
  const data = useApi<{ organizations: Org[]; manage_url: string | null }>(`${J}/organizations`, [version]);
  const [busy, setBusy] = useState<string | null>(null);
  const [pick, setPick] = useState<Set<string> | null>(null);
  const orgs = data.data?.organizations ?? [];
  const chosen = pick ?? new Set(orgs.filter((o) => o.selected).map((o) => o.id));
  const dirty = pick !== null && (pick.size !== orgs.filter((o) => o.selected).length || orgs.some((o) => o.selected !== pick.has(o.id)));
  const save = async () => {
    setBusy("save");
    try { await api(`${J}/organizations/selection`, { method: "PUT", body: { ids: [...chosen] } }); setPick(null); await data.reload({ silent: true }); onChanged();
      toast("Saved — the next sync uses these organizations"); }
    catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const refresh = async () => {
    setBusy("refresh");
    try { await api(`${J}/organizations/refresh`, { method: "POST" }); await data.reload({ silent: true }); onChanged(); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(null); }
  };
  const back = `${location.origin}/integrations?deere=organizations`;
  const share = (u: string | null) => (u ? u.replace(/redirect_uri=[^&]*/, `redirect_uri=${encodeURIComponent(back)}`) : null);
  return (
    <div className="card ig-panel">
      <div className="ig-toolbar">
        <p className="subtle" style={{ margin: 0 }}>Only organizations shared with AgroSyntra in John Deere can be synced. Fields and operations of the selected ones are kept in sync.</p>
        <div className="row" style={{ gap: 8 }}>
          {write && <Button size="sm" icon={<RefreshCw size={14} />} loading={busy === "refresh"} onClick={refresh}>Refresh list</Button>}
          {manage && data.data?.manage_url && <a className="btn btn-secondary btn-sm" href={share(data.data.manage_url) ?? "#"}><ExternalLink size={14} /> Manage sharing in John Deere</a>}
        </div>
      </div>
      {data.loading && !data.data ? <Skeleton rows={3} /> : !orgs.length ? <Empty icon={<Building2 size={22} />} title="No organizations" text="This John Deere account doesn't belong to any organization yet." /> : (
        <ul className="ig-orgs">
          {orgs.map((o) => (
            <li key={o.id} className={o.access === "granted" ? undefined : "is-locked"}>
              <label className="ig-org">
                <input type="checkbox" disabled={!manage || o.access !== "granted"} checked={chosen.has(o.id)}
                  onChange={(e) => { const n = new Set(chosen); if (e.target.checked) n.add(o.id); else n.delete(o.id); setPick(n); }} />
                <span className="ig-org-ico" aria-hidden><Building2 size={17} /></span>
                <span className="ig-org-name"><b>{o.name}</b><small>{o.access === "granted" ? `${o.fields} fields${o.last_sync_at ? ` · synced ${ago(o.last_sync_at)}` : ""}` : "Not shared with AgroSyntra yet"}
                  {o.id === filesOrg ? " · receives prescriptions" : ""}</small>{o.error && <small className="is-warn">{o.error}</small>}</span>
              </label>
              {o.access === "granted" ? <Badge tone="green"><ShieldCheck size={12} /> Shared</Badge>
                : manage && o.connections_url ? <a className="btn btn-primary btn-sm" href={share(o.connections_url) ?? "#"}>Share in John Deere <ExternalLink size={13} /></a>
                : <Badge tone="warn">Not shared</Badge>}
            </li>
          ))}
        </ul>
      )}
      {manage && dirty && <div className="ig-savebar"><span>{chosen.size} selected</span><Button size="sm" onClick={() => setPick(null)}>Cancel</Button><Button size="sm" variant="primary" loading={busy === "save"} onClick={save}>Save</Button></div>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------- settings
function SettingsTab({ c, manage, onSaved }: { c: Conn; manage: boolean; onSaved: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<Partial<Settings>>({});
  const [busy, setBusy] = useState(false);
  const v = { ...c.settings, ...d };
  const set = (p: Partial<Settings>) => setD((x) => ({ ...x, ...p }));
  const save = async () => {
    setBusy(true);
    try { await api(`${J}/settings`, { method: "PATCH", body: d }); setD({}); toast("Settings saved"); onSaved(); } catch (e) { toast(errorMessage(e), true); } finally { setBusy(false); }
  };
  const Row = ({ k, title, text }: { k: keyof Settings; title: string; text: string }) => (
    <div className="ig-set"><div><b>{title}</b><small>{text}</small></div>
      <Switch checked={!!v[k]} disabled={!manage} onChange={(x) => set({ [k]: x } as Partial<Settings>)} label={title} /></div>
  );
  return (
    <div className="card ig-panel ig-settings">
      {!manage && <Alert tone="info">Only owners and admins can change these settings.</Alert>}
      <h3>Synchronization</h3>
      <div className="ig-set"><div><b>Automatic sync</b><small>Fields, boundaries and operations are updated in the background</small></div>
        <div className="row" style={{ gap: 8 }}>
          <select className="select" disabled={!manage || !v.auto_sync} value={v.interval_h} onChange={(e) => set({ interval_h: Number(e.target.value) })} aria-label="Sync interval">
            {[1, 3, 6, 12, 24].map((h) => <option key={h} value={h}>{h === 1 ? "Every hour" : h === 24 ? "Once a day" : `Every ${h} hours`}</option>)}</select>
          <Switch checked={v.auto_sync} disabled={!manage} onChange={(x) => set({ auto_sync: x })} label="Automatic sync" /></div></div>
      <h3>Fields</h3>
      <Row k="auto_link" title="Link matching fields automatically" text="When a John Deere boundary covers one of your fields almost exactly (85 % overlap or more)" />
      <Row k="auto_import_fields" title="Import new John Deere fields" text="Fields without a match are created in AgroSyntra (within your plan's limits)" />
      <Row k="update_boundaries" title="Apply boundary changes automatically" text="Otherwise changed boundaries are flagged for you to review" />
      <Row k="farms_from_deere" title="Use John Deere farms" text="Imported fields go into a farm of the same name" />
      <h3>Operations</h3>
      <Row k="import_operations" title="Import field operations" text="Harvest, application, seeding and tillage of linked fields become done operations" />
      <Row k="yield_maps" title="Build yield maps from harvests" text="Uses the combine's yield data — cleaned and gridded like an uploaded yield file" />
      <div className="ig-set"><div><b>History on first sync</b><small>Seasons of operations read when a field is linked</small></div>
        <select className="select" disabled={!manage} value={v.history_seasons} onChange={(e) => set({ history_seasons: Number(e.target.value) })} aria-label="History seasons">
          {[1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{n === 1 ? "This season" : `Last ${n} seasons`}</option>)}</select></div>
      {manage && <div className="ig-set-foot"><Button variant="primary" disabled={!Object.keys(d).length} loading={busy} onClick={save}>Save settings</Button>
        {Object.keys(d).length > 0 && <Button variant="ghost" onClick={() => setD({})}>Discard</Button>}</div>}
      <p className="subtle ig-scope"><Lock size={13} aria-hidden /> Permissions granted: <span dir="ltr" className="mono">{c.token.scope || "—"}</span></p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------- activity
const RUN_KEYS: [string, string][] = [["fields_new", "new fields"], ["fields_linked", "linked"], ["fields_imported", "imported"], ["boundaries_updated", "boundaries updated"],
  ["operations_new", "new operations"], ["operations_imported", "operations imported"], ["operations_pending", "waiting"], ["operations_failed", "failed"]];

function ActivityTab({ runs }: { runs: Run[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const toggle = useCallback((i: number) => setOpen((o) => (o === i ? null : i)), []);
  if (!runs.length) return <div className="card ig-panel"><Empty icon={<Clock size={22} />} title="No syncs yet" /></div>;
  return (
    <div className="card ig-panel">
      <ul className="ig-runs">
        {runs.map((r, i) => {
          const parts = RUN_KEYS.filter(([k]) => Number(r[k] ?? 0) > 0).map(([k, l]) => `${r[k]} ${l}`);
          const warns = (r.warnings as string[] | undefined) ?? [];
          return (
            <li key={r.at + i} className={r.ok ? undefined : "is-bad"}>
              <span className="ig-run-ico" aria-hidden>{r.ok ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}</span>
              <div className="ig-run-main">
                <b>{r.reason === "automatic" ? "Automatic sync" : r.reason === "connected" ? "First sync after connecting" : "Sync"}</b>
                <small>{new Date(r.at).toLocaleString()} · {(r.ms / 1000).toFixed(1)} s</small>
                <span className={r.ok ? "subtle" : "is-err"}>{r.ok ? (parts.join(" · ") || "Everything up to date") : r.error}</span>
                {warns.length > 0 && <button type="button" className="ig-link" onClick={() => toggle(i)}>{warns.length} note{warns.length === 1 ? "" : "s"} <ChevronDown size={13} /></button>}
                {open === i && <ul className="ig-warns">{warns.map((w) => <li key={w}>{w}</li>)}</ul>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

import { Satellite } from "lucide-react";
import { useMemo } from "react";
import { DataDatePicker } from "@/design-system/DatePicker";
import { useToast } from "@/design-system/components";
import type { FieldT } from "@/lib/api";
import { date } from "@/lib/format";
import { useFieldIndexObservations } from "./useFieldIndexObservations";
import { useFieldPeriod } from "./useFieldPeriod";
import { useWorkspace } from "./workspace";

const CLEAR = 0.3;

/** The top bar's map date (index · date): opens the calendar of the field's images with the Start / End of the period
 *  the charts cover above it. A dotted day puts its image on the map. */
export function MapDateChip({ field, label }: { field: FieldT; label: string }) {
  const { activeIndex: ix, activeObservation, setActiveObservation, setIndexLayerVisible } = useWorkspace();
  const toast = useToast();
  const obs = useFieldIndexObservations(field.id);
  const all = obs.pick(ix).data;
  const list = useMemo(() => (all ?? []).filter((o) => o.mean != null && o.valid_fraction >= CLEAR).sort((a, b) => a.date.localeCompare(b.date)), [all]);
  const cloudy = useMemo(() => (all ?? []).filter((o) => o.valid_fraction < CLEAR).map((o) => ({ date: o.date, clear: o.valid_fraction })), [all]);
  const cur = activeObservation && activeObservation.index === ix ? activeObservation : list[list.length - 1] ?? null;
  const newest = list[list.length - 1] ?? null;
  const live = !cur || !newest || cur.scene_id === newest.scene_id || cur.date === newest.date;
  const at = cur ? list.findIndex((o) => o.scene_id === cur.scene_id) : -1;
  const show = (o: (typeof list)[number] | null | undefined) => { if (o) { setActiveObservation(o); setIndexLayerVisible(true); } };
  const { period, presets, setPeriod } = useFieldPeriod(field);
  const pick = (d: string) => {
    const dist = (x: string) => Math.abs(Date.parse(x) - Date.parse(d));
    const near = [...list].sort((a, b) => dist(a.date) - dist(b.date))[0];
    if (near && dist(near.date) <= 6 * 864e5) show(near);
    else toast(`No clear image within 6 days of ${date(d)}`);
  };
  const shown = cur?.date ?? null;
  return (
    <DataDatePicker dates={list.map((o) => o.date)} cloudy={cloudy} value={shown} latest={newest?.date ?? null} live={live}
      onPick={pick} onLatest={() => show(newest)} onPrev={() => show(list[at - 1])} onNext={() => show(list[at + 1])} canPrev={at > 0} canNext={at >= 0 && at < list.length - 1}
      period={{ value: [period.start, period.end], presets: presets.slice(0, 5), onChange: (range, l) => setPeriod({ range, label: l }) }}
      trigger={(open, toggle) => (
        <button type="button" className="wx-imagery-chip" aria-haspopup="dialog" aria-expanded={open} onClick={toggle} title="Image date and period">
          <Satellite size={15} /> <b>{label}</b> <span className="num">{shown ? date(shown) : "no image yet"}</span>
        </button>
      )} />
  );
}

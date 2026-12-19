import { useMemo } from "react";
import type { FieldT } from "@/lib/api";
import { iso } from "@/lib/format";
import { RANGE_PRESETS, todayYmd, type RangePreset } from "@/design-system/DatePicker";
import { currentCrop } from "./crops";
import { useWorkspace } from "./workspace";

const DAY = 864e5;

/** The period every view of a field covers (charts, time-lapse, the map date's Start / End): the one chosen, else the
 *  running crop's season, else this year. A preset ("This year", "Last 30 days") always runs up to today. */
export function useFieldPeriod(field: FieldT) {
  const { period: wsPeriod, setPeriod } = useWorkspace();
  const running = (() => { const c = currentCrop(field); return !!c?.sowing_date && Date.parse(c.sowing_date) <= Date.now() && (!c.harvest_date || Date.parse(c.harvest_date) >= Date.now()); })();
  const def = useMemo(() => {
    const today = new Date();
    const end = iso(today);
    const crop = field.crops[0];
    if (running && crop?.sowing_date && Date.parse(crop.sowing_date) > Date.now() - 395 * DAY) {
      const hv = crop.harvest_date && Date.parse(crop.harvest_date) < Date.now() ? crop.harvest_date : end;
      return { start: crop.sowing_date, end: hv, label: "This season" };
    }
    return { start: `${today.getFullYear()}-01-01`, end, label: `${today.getFullYear()}` };
  }, [field.crops, running]);
  const sowing = currentCrop(field)?.sowing_date;
  const presets = useMemo<RangePreset[]>(() => [
    ...(sowing ? [{ label: "This season", range: (): [string, string] => [sowing, todayYmd()] }] : []),
    ...RANGE_PRESETS,
  ], [sowing]);
  const period = useMemo(() => {
    if (!wsPeriod) return def;
    const pre = presets.find((x) => x.label === wsPeriod.label);
    const [start, end] = pre ? pre.range() : wsPeriod.range;
    return { start, end, label: wsPeriod.label ?? "" };
  }, [wsPeriod, def, presets]);
  return { period, presets, setPeriod };
}

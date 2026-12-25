import { ClipboardPen, Cloud, CloudRain, CloudSun, Droplet, Grid2x2, Leaf, MessageCircleQuestion, Plus, Sprout, Wind } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { openAssistant } from "@/features/assistant/events";
import type { FieldT, Observation, ZoneMapT } from "@/lib/api";
import { date, dateShort, num } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { formatTemp, type FieldWeather } from "@/lib/weather";
import { currentCrop } from "../crops";
import { VraModal, vraPotential, type VraInfo } from "../tabs/Vra";
import { QuickLog } from "../QuickLog";
import { vraBands, vraZones, type Sky } from "./zoneBands";
import "./gauges.css";
import { classOf, INDEX_INFO, indexPosition, indexRampCss, type FieldIndex } from "../indices";

/**
 * The top of the field's Status page: four readings (soil water, NDVI, VRA potential, weather now), each a figure on a
 * small bar that says why — soil water against the refill line, NDVI on its colour ramp, the field's zones, today's
 * spray hours — and the actions at the end. A reading that needs work gets a coloured edge and its word in colour.
 * On a phone the readings go two by two and the actions sit underneath.
 */
const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
type Plan = { status: "ok" | "irrigate_soon" | "irrigate_now" | "stress"; next_irrigation: string | null; soil: { soil_water_pct: number | null; taw_mm?: number; raw_mm?: number } };

const C = { orange: "#B54708", green: "#1E6B47", red: "#B42318", grey: "#5E6B62", amber: "#8A5A0B" };

/** Wind of the weather API (km/h) in m/s. */
const ms = (kmh: number) => kmh / 3.6;

/** Spraying: wind 0.8–4.5 m/s, no rain falling, not in the heat of the day (evaporation and drift). */
function sprayVerdict(c: NonNullable<FieldWeather["current"]>): { ok: boolean; why: string } {
  if ((c.precipitation ?? 0) > 0.1) return { ok: false, why: L("No spraying · rain", "لا رش · مطر") };
  if (ms(c.wind_speed_10m) > 4.5) return { ok: false, why: L("No spraying · wind", "لا رش · رياح") };
  if (c.temperature_2m > 30) return { ok: false, why: L("No spraying · heat", "لا رش · حرارة") };
  if (ms(c.wind_speed_10m) < 0.8) return { ok: false, why: L("No spraying · still air", "لا رش · هواء ساكن") };
  return { ok: true, why: L("Spray OK", "الرش مناسب") };
}

/** One reading: line icon and name with the short word at the end, the figure, its bar, and a line of detail. */
function Reading({ label, about, icon, kind, attrs, value, valueColor, tag, tagColor, note, bar, warn, onClick }: {
  label: string; about?: string; icon: ReactNode; kind: string; attrs?: Record<string, string | number>; value: string; valueColor?: string;
  tag?: string; tagColor?: string; note: string; bar: ReactNode; warn?: string | false; onClick?: () => void;
}) {
  const body = (
    <>
      <span className="sg-head">
        <span className="sg-icon" data-kind={kind} {...Object.fromEntries(Object.entries(attrs ?? {}).map(([k, v]) => [`data-${k}`, String(v)]))} aria-hidden>{icon}</span>
        <span className="sg-label">{label}</span>
      </span>
      <span className="sg-line">
        <b className="sg-value num" style={{ color: valueColor }}>{value}</b>
        {tag && <span className="sg-tag" style={{ color: tagColor, ["--sg-tag" as string]: tagColor ?? "var(--text-2)" }}>{tag}</span>}
      </span>
      {bar}
    </>
  );
  // the line of detail lives in the tooltip: the card stays two lines and a bar
  const title = [note, about].filter(Boolean).join("\n");
  return (
    <div className={`sg-card${warn ? " is-warn" : ""}${onClick ? " is-link" : ""}`} style={warn ? { ["--sg-edge" as string]: warn } : undefined}>
      {onClick
        ? <button type="button" className="sg-main" onClick={onClick} title={title} aria-label={`${label}: ${value}${tag ? ` · ${tag}` : ""} · ${note}`}>{body}</button>
        : <div className="sg-main" title={title}>{body}</div>}
    </div>
  );
}

/** Soil water against the refill line (the readily available water used up): the part above it is where the root zone
 *  should stay. */
function SoilBar({ pct, refill, color }: { pct: number | null; refill: number | null; color: string }) {
  return (
    <span className="sg-bar" dir="ltr" aria-hidden>
      {refill != null && <i className="sg-bar-ok" style={{ left: `${refill}%` }} />}
      {pct != null && <i className="sg-bar-fill" style={{ width: `${Math.max(2, Math.min(100, pct))}%`, background: color }} />}
      {refill != null && <i className="sg-bar-tick" style={{ left: `${refill}%` }} />}
    </span>
  );
}
/** The field's zones, weakest first, at their share of the area (or as many as the potential supports). */
function ZonesBar({ v }: { v: VraInfo | null }) {
  return <span className="sg-bar sg-bar--split" dir="ltr" aria-hidden>{vraBands(v).map((b, i) => <i key={i} style={{ flex: b.share, background: b.fill }} />)}</span>;
}
/** Today's hours 06–19: green where spraying is fine, amber where it is not; the hour now outlined. */
function SprayBar({ wx }: { wx: FieldWeather | undefined }) {
  const h = wx?.hourly;
  const day = (wx?.current?.time ?? h?.time?.[0] ?? "").slice(0, 10);
  const nowH = Number((wx?.current?.time ?? "").slice(11, 13));
  const cells = Array.from({ length: 14 }, (_, k) => 6 + k).map((hr) => {
    const i = h ? h.time.findIndex((t) => t.slice(0, 10) === day && Number(t.slice(11, 13)) === hr) : -1;
    if (!h || i < 0) return { hr, ok: null as boolean | null };
    const w = ms(h.wind_speed_10m[i]);
    return { hr, ok: h.precipitation[i] <= 0.1 && w >= 0.8 && w <= 4.5 && h.temperature_2m[i] <= 30 };
  });
  return (
    <span className="sg-bar sg-bar--hours" dir="ltr" aria-hidden>
      {cells.map((c) => <i key={c.hr} className={c.ok == null ? "" : c.ok ? "is-ok" : "is-no"} data-now={c.hr === nowH || undefined} />)}
    </span>
  );
}

const SKY_ICON: Record<Sky, typeof Cloud> = { sun: CloudSun, cloud: Cloud, rain: CloudRain, wind: Wind };

/** The index on its own colour scale (the map's classes), a marker where the field is. */
function IndexBar({ ix, v }: { ix: FieldIndex; v: number | null }) {
  return (
    <span className="sg-bar sg-bar--ramp" dir="ltr" aria-hidden style={{ background: indexRampCss(ix) }}>
      {v != null && <i className="sg-bar-mark" style={{ left: `${(indexPosition(ix, v) * 100).toFixed(1)}%` }} />}
    </span>
  );
}

export function StatusGauges({ field, ndvi, ix = "ndvi", ixObs, focus, wx, zoneMaps, onEditCrop, onCreateRx, onShowMap, onOpenWeather, onOpenIrrigation }: {
  field: FieldT; ndvi: Observation[] | undefined; wx: FieldWeather | undefined; zoneMaps: ZoneMapT[] | undefined;
  /** The index chosen on the map (Layer live index) and its readings; the date shown on the map when there is one. */
  ix?: FieldIndex; ixObs?: Observation[] | undefined; focus?: Observation | null;
  onEditCrop: () => void; onCreateRx: (kind: string) => void; onShowMap: () => void; onOpenWeather: () => void; onOpenIrrigation?: () => void;
}) {
  const plan = useApi<Plan>(`/fields/${field.id}/irrigation`, [field.id]);
  const [vraOpen, setVraOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const zm = zoneMaps?.find((z) => z.source === "productivity" && !z.stale) ?? zoneMaps?.find((z) => z.source !== "sampling" && !z.stale);
  const latestClear = (ndvi ?? []).filter((o) => o.valid_fraction >= 0.6).pop() ?? null;
  const vra = useMemo(() => vraPotential(field, zm, latestClear), [field, zm, latestClear]);
  const crop = currentCrop(field);
  const p = plan.data;
  const water = p?.soil.soil_water_pct ?? null;
  const refill = p?.soil.taw_mm && p.soil.raw_mm != null ? Math.round(100 * (1 - p.soil.raw_mm / p.soil.taw_mm)) : null;
  const thirsty = p?.status === "irrigate_now" || p?.status === "stress";
  const soon = p?.status === "irrigate_soon";
  const c = wx?.current ?? null;
  const spray = c ? sprayVerdict(c) : null;
  const sky: Sky = !c ? "sun" : (c.precipitation ?? 0) > 0.1 ? "rain" : ms(c.wind_speed_10m) > 8 ? "wind" : (c.cloud_cover ?? 0) > 50 ? "cloud" : "sun";
  // the index card follows the map: the chosen index, at the date on the map (else its latest clear reading)
  const ixClear = useMemo(() => (ixObs ?? ndvi ?? []).filter((o) => o.valid_fraction >= 0.55 && o.mean != null).sort((a, b) => a.date.localeCompare(b.date)), [ixObs, ndvi]);
  const cur = focus && focus.index === ix && focus.mean != null ? focus : ixClear[ixClear.length - 1];
  const before = cur ? [...ixClear].reverse().find((o) => (Date.parse(cur.date) - Date.parse(o.date)) / 864e5 >= 10) : undefined;
  const ixChange = cur && before ? (cur.mean as number) - (before.mean as number) : null;
  const ixNow = cur ? (cur.mean as number) : null;
  const cls = classOf(ix, ixNow);
  const ixDrop = ixChange != null && ix === "ndvi" && ixChange <= -0.05;
  const year = new Date().getFullYear();
  const days = crop?.sowing_date ? Math.floor((Date.now() - Date.parse(crop.sowing_date)) / 864e5) : null;

  return (
    <div className="sg-wrap">
    <section className="sg" aria-label={L("Field now", "الحقل الآن")}>
      <div className="sg-gauges">
        <Reading label={L("Soil water", "ماء التربة")} warn={thirsty && C.orange} kind="soil"
          about={L("How full the root zone is, from the FAO-56 water balance: the crop's water use (weather × NDVI) minus rain and the irrigations you log.",
            "مقدار امتلاء المنطقة الجذرية بالماء، من موازنة FAO-56: استهلاك المحصول (الطقس × NDVI) ناقص المطر والريّات المسجلة.")}
          icon={<Droplet size={16} />}
          bar={<SoilBar pct={water} refill={refill} color={thirsty ? C.orange : soon ? C.amber : C.green} />}
          tag={thirsty ? L("Irrigate", "اسقِ") : soon ? L("Soon", "قريباً") : water != null ? L("Enough", "كافٍ") : undefined}
          tagColor={thirsty ? C.orange : soon ? C.amber : C.green}
          value={water != null ? `${num(water, 0)}%` : "—"} valueColor={thirsty ? C.orange : undefined}
          note={water != null ? (p?.next_irrigation && !thirsty ? `${L("Next irrigation", "الرية القادمة")} ${date(p.next_irrigation)}` : refill != null ? (water < refill ? L(`Below the ${refill}% refill line`, `تحت خط إعادة الري ${refill}%`) : L(`Refill line ${refill}%`, `خط إعادة الري ${refill}%`)) : L("Root zone", "المنطقة الجذرية")) : plan.loading ? "…" : L("No water balance yet", "لا توجد موازنة بعد")}
          onClick={onOpenIrrigation} />

        <Reading label={INDEX_INFO[ix].label} kind="ndvi"
          about={ix === "ndvi" ? L("How green and dense the crop is, from the satellite: about 0.2 bare soil, 0.4 low, 0.6 and above dense growth. A fall of 0.05 in two weeks deserves a look.",
            "مدى خضرة المحصول وكثافته من القمر الصناعي: نحو 0.2 تربة عارية، 0.4 منخفض، 0.6 فأكثر نمو كثيف. انخفاض 0.05 خلال أسبوعين يستحق زيارة.") : `${INDEX_INFO[ix].label}: ${INDEX_INFO[ix].desc}`}
          icon={<Leaf size={16} />} bar={<IndexBar ix={ix} v={ixNow} />}
          tag={ixDrop ? L("Check", "افحص") : cls ? (currentLang() === "ar" ? cls.ar : cls.en) : undefined}
          tagColor={ixDrop ? C.red : C.grey}
          value={ixNow != null ? ixNow.toFixed(2) : "—"}
          note={ixChange != null && Math.abs(ixChange) >= 0.01 ? `${ixChange < 0 ? "−" : "+"}${Math.abs(ixChange).toFixed(2)} ${L("vs", "عن")} ${dateShort(before!.date)}` : cur ? date(cur.date) : L("Waiting for a clear image", "بانتظار صورة صافية")}
          onClick={onShowMap} warn={ixDrop && C.red} />

        <Reading label={L("VRA potential", "المعدل المتغير")} kind="vra" attrs={{ zones: vraZones(vra?.pct ?? null) }}
          about={L("How much the field differs from place to place, so how much a variable rate can save. The badge is the field in its latest clear image: red weaker than the rest, yellow middle, green stronger.",
            "مقدار اختلاف الحقل من مكان لآخر، أي ما يمكن أن يوفّره المعدل المتغير. الشارة هي الحقل في أحدث صورة صافية: الأحمر أضعف من بقية الحقل، والأصفر متوسط، والأخضر أقوى.")}
          icon={<Grid2x2 size={16} />} bar={<ZonesBar v={vra} />}
          tag={vra ? (vra.pct >= 70 ? L("Excellent", "ممتاز") : vra.pct >= 40 ? L("Good", "جيد") : L("Low", "منخفض")) : undefined}
          tagColor={vra && vra.pct >= 40 ? C.green : C.grey}
          value={vra ? `${vra.pct}%` : "—"} note={vra ? (vra.source === "zones" ? L("From the productivity map", "من خريطة الإنتاجية") : L("From the latest NDVI", "من آخر NDVI")) : L("Needs a clear image", "يحتاج صورة صافية")}
          onClick={vra ? () => setVraOpen(true) : undefined} />

        <Reading label={L("Weather now", "الطقس الآن")} kind="sky" attrs={{ sky }} icon={(() => { const I = SKY_ICON[sky]; return <I size={16} />; })()}
          bar={<SprayBar wx={wx} />} warn={spray && !spray.ok ? C.orange : false}
          tag={spray ? spray.why : undefined} tagColor={spray?.ok ? C.green : C.orange}
          value={c ? formatTemp(c.temperature_2m) : "—"}
          note={c ? `${num(c.precipitation, 0)} ${L("mm", "مم")} · ${L("wind", "رياح")} ${num(ms(c.wind_speed_10m), 1)} ${L("m/s", "م/ث")}` : L("Weather unavailable", "الطقس غير متاح")}
          onClick={c ? onOpenWeather : undefined} />
      </div>

      <div className="sg-side">
        {thirsty && onOpenIrrigation && <button type="button" className="sg-go" onClick={onOpenIrrigation}>{L("Plan irrigation", "خطّط للري")}</button>}
        <div className="sg-side-icons">
        {crop ? (
          <button type="button" className="sg-crop" onClick={onEditCrop}
            title={`${crop.crop}${crop.variety ? ` · ${crop.variety}` : ""}${crop.sowing_date ? ` · ${L("sown", "زُرع")} ${date(crop.sowing_date)}` : ""}`}>
            <Sprout size={16} aria-hidden />
            <span><b>{crop.crop}</b>{days != null && days >= 0 && <small className="num">{L("day", "اليوم")} {days}</small>}</span>
          </button>
        ) : (
          <button type="button" className="sg-add" onClick={onEditCrop} aria-label={L(`Add the ${year} crop`, `أضف محصول ${year}`)} title={L(`Add the ${year} crop`, `أضف محصول ${year}`)}>
            <Plus size={18} aria-hidden />
          </button>
        )}
        <button type="button" className="sg-ask sg-log" onClick={() => setLogOpen(true)} aria-label={L("Log work", "سجّل عملاً")} title={L("Log work: irrigation, spray, cut, harvest", "سجّل عملاً: ري، رش، حش، حصاد")}>
          <ClipboardPen size={18} aria-hidden />
        </button>
        <button type="button" className="sg-ask" onClick={() => openAssistant(L(`How is ${field.name} doing?`, `كيف حال ${field.name}؟`))}
          aria-label={L("Ask about this field", "اسأل عن هذا الحقل")} title={L("Ask about this field", "اسأل عن هذا الحقل")}>
          <MessageCircleQuestion size={18} aria-hidden />
        </button>
        </div>
      </div>
      {logOpen && <QuickLog field={field} onClose={() => setLogOpen(false)} />}
      {vraOpen && vra && <VraModal field={field} v={vra} onClose={() => setVraOpen(false)} onCreateRx={(k) => { setVraOpen(false); onCreateRx(k); }} />}
    </section>
    </div>
  );
}

import { MessageCircleQuestion, Pencil, Sprout } from "lucide-react";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { InfoTip } from "@/design-system/components";
import { openAssistant } from "@/features/assistant/Assistant";
import { imageUrl, releaseImageUrl, type FieldT, type Observation, type ZoneMapT } from "@/lib/api";
import { date, dateShort, num } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { formatTemp, type FieldWeather } from "@/lib/weather";
import { currentCrop } from "../crops";
import { VraModal, vraPotential } from "../tabs/Vra";
import { DEFAULT_VIEW, renderView, useZoneGrid } from "../tabs/zoneView";
import { arcDot, arcPath, HALF, skyArt, soilArt, TICKS, TRACK, vigourArt, type Part, type Sky } from "./gaugeArt";
import "./gauges.css";

/**
 * The top of the field's Status page: four gauges read at a glance (soil water, crop vigour, VRA potential, weather
 * now), each with a fine-line drawing of its state inside the arc; the VRA gauge shows the field's own zone map.
 * Beside them the crop of the season and the one action that matters (irrigate), so no sentence has to explain them.
 */
const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
type Plan = { status: "ok" | "irrigate_soon" | "irrigate_now" | "stress"; next_irrigation: string | null; soil: { soil_water_pct: number | null } };

const C = { orange: "#B54708", orangeArc: "#E07B12", amber: "#E0A100", green: "#1E6B47", red: "#B42318", blue: "#3F7FBF", grey: "#9AA59E" };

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

function Gauge({ label, tip, tag, tagColor, value, valueColor, note, noteColor, t, arcColor, art, onClick, warn, children }: {
  label: string; tip?: ReactNode; tag?: string; tagColor?: string; value: string; valueColor?: string; note: string; noteColor?: string;
  t: number; arcColor: string; art: ReactNode; onClick?: () => void; warn?: boolean; children?: ReactNode;
}) {
  const id = useId().replace(/:/g, "");
  const main = (
    <>
      <svg className="sg-art" viewBox="0 0 160 100" role="img" aria-label={`${label}: ${value}`}>
        <defs><clipPath id={`sg-${id}`}><path d={HALF} /></clipPath></defs>
        <path d={HALF} fill="#F7F8F6" />
        <g clipPath={`url(#sg-${id})`}>{art}</g>
        <path d={TRACK} fill="none" stroke="var(--sg-track)" strokeWidth="6" strokeLinecap="round" />
        <path d={TICKS} fill="none" stroke="#C9CFC9" strokeWidth="1" />
        <path d={arcPath(t)} fill="none" stroke={arcColor} strokeWidth="6" strokeLinecap="round" />
        <path d={arcDot(t)} fill="#FFFFFF" stroke={arcColor} strokeWidth="2.5" />
      </svg>
      <b className="sg-value num" style={{ color: valueColor }}>{value}</b>
      {tag && <span className="sg-tag" style={{ color: tagColor, background: `color-mix(in srgb, ${tagColor} 10%, transparent)` }}>{tag}</span>}
      <span className="sg-note num" style={{ color: noteColor }}>{note}</span>
      {children}
    </>
  );
  // the term's "?" stays outside the card's button: a button never holds another
  return (
    <div className={`sg-card${warn ? " is-warn" : ""}${onClick ? " is-link" : ""}`}>
      <span className="sg-head"><span className="sg-label">{label}</span>{tip}</span>
      {onClick ? <button type="button" className="sg-main" onClick={onClick} aria-label={`${label}: ${value}${tag ? ` · ${tag}` : ""}`}>{main}</button> : <div className="sg-main">{main}</div>}
    </div>
  );
}

const Parts = ({ parts }: { parts: Part[] }) => <>{parts.map((p, i) => <path key={i} d={p.d} fill={p.fill} stroke={p.stroke} strokeWidth={p.sw} strokeLinecap="round" strokeLinejoin="round" opacity={p.op} />)}</>;

/** The field's zone map (or its latest NDVI image) as a disc, the way it looks from above. */
function useFieldPicture(zm: ZoneMapT | undefined, latest: Observation | null): string | null {
  const grid = useZoneGrid(zm);
  const classes = useMemo(() => (grid ? renderView(grid, DEFAULT_VIEW, null) : null), [grid]);
  const path = !grid && grid !== undefined ? zm?.image_url ?? null : !zm ? latest?.image_url ?? null : null;
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!path) { setSrc(null); return; }
    let live = true;
    imageUrl(path).then((u) => { if (live) setSrc(u); }).catch(() => setSrc(null));
    return () => { live = false; releaseImageUrl(path); };
  }, [path]);
  return classes ?? src;
}

export function StatusGauges({ field, ndvi, wx, zoneMaps, onEditCrop, onCreateRx, onShowMap, onOpenWeather, onOpenIrrigation }: {
  field: FieldT; ndvi: Observation[] | undefined; wx: FieldWeather | undefined; zoneMaps: ZoneMapT[] | undefined;
  onEditCrop: () => void; onCreateRx: (kind: string) => void; onShowMap: () => void; onOpenWeather: () => void; onOpenIrrigation?: () => void;
}) {
  const plan = useApi<Plan>(`/fields/${field.id}/irrigation`, [field.id]);
  const [vraOpen, setVraOpen] = useState(false);
  const clear = useMemo(() => (ndvi ?? []).filter((o) => o.valid_fraction >= 0.55 && o.mean != null).sort((a, b) => a.date.localeCompare(b.date)), [ndvi]);
  const last = clear[clear.length - 1];
  const prev = last ? [...clear].reverse().find((o) => (Date.parse(last.date) - Date.parse(o.date)) / 864e5 >= 10) : undefined;
  const change = last && prev ? (last.mean as number) - (prev.mean as number) : null;
  const zm = zoneMaps?.find((z) => z.source === "productivity" && !z.stale) ?? zoneMaps?.find((z) => z.source !== "sampling" && !z.stale);
  const latestClear = (ndvi ?? []).filter((o) => o.valid_fraction >= 0.6).pop() ?? null;
  const vra = useMemo(() => vraPotential(field, zm, latestClear), [field, zm, latestClear]);
  const picture = useFieldPicture(zm, latestClear);
  const crop = currentCrop(field);
  const p = plan.data;
  const water = p?.soil.soil_water_pct ?? null;
  const thirsty = p?.status === "irrigate_now" || p?.status === "stress";
  const soon = p?.status === "irrigate_soon";
  const drop = change != null && change <= -0.05;
  const c = wx?.current ?? null;
  const spray = c ? sprayVerdict(c) : null;
  const sky: Sky = !c ? "sun" : (c.precipitation ?? 0) > 0.1 ? "rain" : ms(c.wind_speed_10m) > 8 ? "wind" : (c.cloud_cover ?? 0) > 50 ? "cloud" : "sun";
  const year = new Date().getFullYear();
  const days = crop?.sowing_date ? Math.floor((Date.now() - Date.parse(crop.sowing_date)) / 864e5) : null;

  return (
    <div className="sg-wrap">
    <section className="sg" aria-label={L("Field now", "الحقل الآن")}>
      <div className="sg-gauges">
        <Gauge label={L("Soil water", "ماء التربة")} warn={thirsty}
          tip={<InfoTip label={L("What is soil water?", "ما ماء التربة؟")}>{L("How full the root zone is, from the FAO-56 water balance: the crop's water use (weather × NDVI) minus rain and the irrigations you log.",
            "مقدار امتلاء المنطقة الجذرية بالماء، من موازنة FAO-56: استهلاك المحصول (الطقس × NDVI) ناقص المطر والريّات المسجلة.")}</InfoTip>}
          tag={thirsty ? L("Irrigate", "اسقِ") : soon ? L("Soon", "قريباً") : water != null ? L("Enough", "كافٍ") : undefined}
          tagColor={thirsty ? C.orange : soon ? "#8A5A0B" : C.green}
          value={water != null ? `${num(water, 0)}%` : "—"} valueColor={thirsty ? C.orange : undefined}
          note={water != null ? (p?.next_irrigation && !thirsty ? `${L("next", "القادمة")} ${date(p.next_irrigation)}` : L("root zone", "المنطقة الجذرية")) : plan.loading ? "…" : L("no water balance yet", "لا توجد موازنة بعد")}
          noteColor={thirsty ? C.orange : undefined}
          t={(water ?? 0) / 100} arcColor={thirsty ? C.orangeArc : soon ? C.amber : C.blue}
          art={<Parts parts={soilArt((water ?? 50) / 100, thirsty)} />} onClick={onOpenIrrigation} />

        <Gauge label="NDVI"
          tip={<InfoTip label={L("What is NDVI?", "ما NDVI؟")}>{L("How green and dense the crop is, from the satellite: about 0.2 bare soil, 0.4 low, 0.6 and above dense growth. A fall of 0.05 in two weeks deserves a look.",
            "مدى خضرة المحصول وكثافته من القمر الصناعي: نحو 0.2 تربة عارية، 0.4 منخفض، 0.6 فأكثر نمو كثيف. انخفاض 0.05 خلال أسبوعين يستحق زيارة.")}</InfoTip>}
          tag={drop ? L("Check", "افحص") : undefined} tagColor={C.red}
          value={last ? (last.mean as number).toFixed(2) : "—"}
          note={change != null && Math.abs(change) >= 0.01 ? `${change < 0 ? "−" : "+"}${Math.abs(change).toFixed(2)} ${L("vs", "عن")} ${dateShort(prev!.date)}` : last ? date(last.date) : L("waiting for a clear image", "بانتظار صورة صافية")}
          noteColor={change != null && change <= -0.01 ? C.red : undefined}
          t={last ? Math.max(0, Math.min(1, (last.mean as number) / 0.9)) : 0} arcColor={last ? ((last.mean as number) >= 0.6 ? "#1A9850" : (last.mean as number) >= 0.4 ? "#91CF60" : "#FC8D59") : C.grey}
          art={<Parts parts={vigourArt(last ? (last.mean as number) : 0.4)} />} onClick={onShowMap} warn={drop} />

        <Gauge label={L("VRA potential", "المعدل المتغير")} tag={vra ? (vra.pct >= 70 ? L("Excellent", "ممتاز") : vra.pct >= 40 ? L("Good", "جيد") : L("Low", "منخفض")) : undefined}
          tagColor={vra && vra.pct >= 40 ? C.green : "#5E6B62"}
          value={vra ? `${vra.pct}%` : "—"} note={vra ? (vra.source === "zones" ? L("productivity map", "خريطة الإنتاجية") : L("latest NDVI", "آخر NDVI")) : L("needs a clear image", "يحتاج صورة صافية")}
          t={(vra?.pct ?? 0) / 100} arcColor={vra && vra.pct >= 40 ? C.green : C.grey}
          art={<>
            <circle cx="80" cy="64" r="27" fill="#E8ECE8" />
            <defs><clipPath id="sg-disc"><circle cx="80" cy="64" r="27" /></clipPath></defs>
            {picture && <image href={picture} x="53" y="37" width="54" height="54" preserveAspectRatio="xMidYMid slice" clipPath="url(#sg-disc)" style={{ imageRendering: "pixelated" }} />}
            <circle cx="80" cy="64" r="27" fill="none" stroke="#FFFFFF" strokeWidth="1.6" />
            <circle cx="80" cy="64" r="28.6" fill="none" stroke="#2F3A33" strokeWidth="0.6" opacity="0.3" />
          </>}
          onClick={vra ? () => setVraOpen(true) : undefined} />

        <Gauge label={L("Weather now", "الطقس الآن")} tag={spray ? spray.why : undefined} tagColor={spray?.ok ? C.green : C.orange}
          value={c ? formatTemp(c.temperature_2m) : "—"}
          note={c ? `${num(c.precipitation, 0)} ${L("mm", "مم")} · ${L("wind", "رياح")} ${num(ms(c.wind_speed_10m), 1)} ${L("m/s", "م/ث")}` : L("weather unavailable", "الطقس غير متاح")}
          t={c ? Math.max(0, Math.min(1, (c.temperature_2m + 5) / 50)) : 0} arcColor={!c ? C.grey : c.temperature_2m >= 35 ? "#D92D20" : c.temperature_2m >= 25 ? C.amber : C.blue}
          art={<Parts parts={skyArt(sky)} />} onClick={c ? onOpenWeather : undefined} />
      </div>

      <div className="sg-side">
        {thirsty && onOpenIrrigation && <button type="button" className="sg-go" onClick={onOpenIrrigation}>{L("Plan irrigation", "خطّط للري")}</button>}
        {crop ? (
          <button type="button" className="sg-crop" onClick={onEditCrop}>
            <Sprout size={18} aria-hidden />
            <span><b>{crop.crop}{crop.variety ? ` · ${crop.variety}` : ""}</b>
              <small>{crop.sowing_date ? `${L("sown", "زُرع")} ${date(crop.sowing_date)}${days != null && days >= 0 ? ` · ${L("day", "اليوم")} ${days}` : ""}` : L("add the sowing date", "أضف تاريخ الزراعة")}</small></span>
            <Pencil size={14} aria-hidden className="sg-crop-edit" />
          </button>
        ) : (
          <button type="button" className="sg-add" onClick={onEditCrop}><Sprout size={16} aria-hidden /> {L(`Add the ${year} crop`, `أضف محصول ${year}`)}</button>
        )}
        <button type="button" className="sg-ask" onClick={() => openAssistant(L(`How is ${field.name} doing?`, `كيف حال ${field.name}؟`))}>
          <MessageCircleQuestion size={15} aria-hidden /> {L("Ask about this field", "اسأل عن هذا الحقل")}
        </button>
      </div>
      {vraOpen && vra && <VraModal field={field} v={vra} onClose={() => setVraOpen(false)} onCreateRx={(k) => { setVraOpen(false); onCreateRx(k); }} />}
    </section>
    </div>
  );
}

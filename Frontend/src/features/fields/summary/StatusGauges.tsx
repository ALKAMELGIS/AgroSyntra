import { ClipboardPen, MessageCircleQuestion, Plus, Sprout } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { openAssistant } from "@/features/assistant/Assistant";
import type { FieldT, Observation, ZoneMapT } from "@/lib/api";
import { date, dateShort, num } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { formatTemp, type FieldWeather } from "@/lib/weather";
import { currentCrop } from "../crops";
import { VraModal, vraPotential } from "../tabs/Vra";
import { QuickLog } from "../QuickLog";
import { SkyNow, SoilDrop, VigourLeaf, VraBadge, type Sky } from "./LiveIcons";
import "./gauges.css";

/**
 * The top of the field's Status page: one slim bar with the four readings (soil water, NDVI, VRA potential, weather
 * now), each with a small live icon drawn from the reading itself, and the actions at its end. Only the reading that
 * needs work takes colour. On a phone the readings go two by two and the actions sit underneath.
 */
const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);
type Plan = { status: "ok" | "irrigate_soon" | "irrigate_now" | "stress"; next_irrigation: string | null; soil: { soil_water_pct: number | null } };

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

/** One reading: its live icon, its name, its value and a short word; the explanation and detail sit in the tooltip. */
function Reading({ label, about, icon, value, valueColor, tag, tagColor, note, warn, onClick }: {
  label: string; about?: string; icon: ReactNode; value: string; valueColor?: string; tag?: string; tagColor?: string; note: string; warn?: boolean; onClick?: () => void;
}) {
  const body = (
    <>
      {icon}
      <span className="sg-text">
        <span className="sg-label">{label}</span>
        <span className="sg-line">
          <b className="sg-value num" style={{ color: valueColor }}>{value}</b>
          {tag && <span className="sg-tag" style={{ color: tagColor }}>{tag}</span>}
        </span>
      </span>
    </>
  );
  const title = [note, about].filter(Boolean).join("\n");
  return (
    <div className={`sg-card${warn ? " is-warn" : ""}${onClick ? " is-link" : ""}`}>
      {onClick
        ? <button type="button" className="sg-main" onClick={onClick} title={title} aria-label={`${label}: ${value}${tag ? ` · ${tag}` : ""} · ${note}`}>{body}</button>
        : <div className="sg-main" title={title}>{body}</div>}
    </div>
  );
}

export function StatusGauges({ field, ndvi, wx, zoneMaps, onEditCrop, onCreateRx, onShowMap, onOpenWeather, onOpenIrrigation }: {
  field: FieldT; ndvi: Observation[] | undefined; wx: FieldWeather | undefined; zoneMaps: ZoneMapT[] | undefined;
  onEditCrop: () => void; onCreateRx: (kind: string) => void; onShowMap: () => void; onOpenWeather: () => void; onOpenIrrigation?: () => void;
}) {
  const plan = useApi<Plan>(`/fields/${field.id}/irrigation`, [field.id]);
  const [vraOpen, setVraOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const clear = useMemo(() => (ndvi ?? []).filter((o) => o.valid_fraction >= 0.55 && o.mean != null).sort((a, b) => a.date.localeCompare(b.date)), [ndvi]);
  const last = clear[clear.length - 1];
  const prev = last ? [...clear].reverse().find((o) => (Date.parse(last.date) - Date.parse(o.date)) / 864e5 >= 10) : undefined;
  const change = last && prev ? (last.mean as number) - (prev.mean as number) : null;
  const zm = zoneMaps?.find((z) => z.source === "productivity" && !z.stale) ?? zoneMaps?.find((z) => z.source !== "sampling" && !z.stale);
  const latestClear = (ndvi ?? []).filter((o) => o.valid_fraction >= 0.6).pop() ?? null;
  const vra = useMemo(() => vraPotential(field, zm, latestClear), [field, zm, latestClear]);
  const crop = currentCrop(field);
  const p = plan.data;
  const water = p?.soil.soil_water_pct ?? null;
  const thirsty = p?.status === "irrigate_now" || p?.status === "stress";
  const soon = p?.status === "irrigate_soon";
  const drop = change != null && change <= -0.05;
  const c = wx?.current ?? null;
  const spray = c ? sprayVerdict(c) : null;
  const sky: Sky = !c ? "sun" : (c.precipitation ?? 0) > 0.1 ? "rain" : ms(c.wind_speed_10m) > 8 ? "wind" : (c.cloud_cover ?? 0) > 50 ? "cloud" : "sun";
  const ndviNow = last ? (last.mean as number) : null;
  const year = new Date().getFullYear();
  const days = crop?.sowing_date ? Math.floor((Date.now() - Date.parse(crop.sowing_date)) / 864e5) : null;

  return (
    <div className="sg-wrap">
    <section className="sg" aria-label={L("Field now", "الحقل الآن")}>
      <div className="sg-gauges">
        <Reading label={L("Soil water", "ماء التربة")} warn={thirsty}
          about={L("How full the root zone is, from the FAO-56 water balance: the crop's water use (weather × NDVI) minus rain and the irrigations you log.",
            "مقدار امتلاء المنطقة الجذرية بالماء، من موازنة FAO-56: استهلاك المحصول (الطقس × NDVI) ناقص المطر والريّات المسجلة.")}
          icon={<SoilDrop pct={water} />}
          tag={thirsty ? L("Irrigate", "اسقِ") : soon ? L("Soon", "قريباً") : water != null ? L("Enough", "كافٍ") : undefined}
          tagColor={thirsty ? C.orange : soon ? C.amber : C.green}
          value={water != null ? `${num(water, 0)}%` : "—"} valueColor={thirsty ? C.orange : undefined}
          note={water != null ? (p?.next_irrigation && !thirsty ? `${L("Next irrigation", "الرية القادمة")} ${date(p.next_irrigation)}` : L("Root zone", "المنطقة الجذرية")) : plan.loading ? "…" : L("No water balance yet", "لا توجد موازنة بعد")}
          onClick={onOpenIrrigation} />

        <Reading label="NDVI"
          about={L("How green and dense the crop is, from the satellite: about 0.2 bare soil, 0.4 low, 0.6 and above dense growth. A fall of 0.05 in two weeks deserves a look.",
            "مدى خضرة المحصول وكثافته من القمر الصناعي: نحو 0.2 تربة عارية، 0.4 منخفض، 0.6 فأكثر نمو كثيف. انخفاض 0.05 خلال أسبوعين يستحق زيارة.")}
          icon={<VigourLeaf ndvi={ndviNow} />}
          tag={drop ? L("Check", "افحص") : ndviNow == null ? undefined : ndviNow >= 0.6 ? L("Dense", "كثيف") : ndviNow >= 0.4 ? L("Moderate", "متوسط") : L("Low", "منخفض")}
          tagColor={drop ? C.red : C.grey}
          value={ndviNow != null ? ndviNow.toFixed(2) : "—"}
          note={change != null && Math.abs(change) >= 0.01 ? `${change < 0 ? "−" : "+"}${Math.abs(change).toFixed(2)} ${L("vs", "عن")} ${dateShort(prev!.date)}` : last ? date(last.date) : L("Waiting for a clear image", "بانتظار صورة صافية")}
          onClick={onShowMap} warn={drop} />

        <Reading label={L("VRA potential", "المعدل المتغير")}
          about={L("How much the field differs from place to place, so how much a variable rate can save. The badge is the field in its latest clear image: red weaker than the rest, yellow middle, green stronger.",
            "مقدار اختلاف الحقل من مكان لآخر، أي ما يمكن أن يوفّره المعدل المتغير. الشارة هي الحقل في أحدث صورة صافية: الأحمر أضعف من بقية الحقل، والأصفر متوسط، والأخضر أقوى.")}
          icon={<VraBadge v={vra} obs={latestClear} live={!!vra} />}
          tag={vra ? (vra.pct >= 70 ? L("Excellent", "ممتاز") : vra.pct >= 40 ? L("Good", "جيد") : L("Low", "منخفض")) : undefined}
          tagColor={vra && vra.pct >= 40 ? C.green : C.grey}
          value={vra ? `${vra.pct}%` : "—"} note={vra ? (vra.source === "zones" ? L("From the productivity map", "من خريطة الإنتاجية") : L("From the latest NDVI", "من آخر NDVI")) : L("Needs a clear image", "يحتاج صورة صافية")}
          onClick={vra ? () => setVraOpen(true) : undefined} />

        <Reading label={L("Weather now", "الطقس الآن")} icon={<SkyNow sky={sky} />}
          tag={spray ? spray.why : undefined} tagColor={spray?.ok ? C.green : C.orange}
          value={c ? formatTemp(c.temperature_2m) : "—"}
          note={c ? `${num(c.precipitation, 0)} ${L("mm", "مم")} · ${L("wind", "رياح")} ${num(ms(c.wind_speed_10m), 1)} ${L("m/s", "م/ث")}` : L("Weather unavailable", "الطقس غير متاح")}
          onClick={c ? onOpenWeather : undefined} />
      </div>

      <div className="sg-side">
        {thirsty && onOpenIrrigation && <button type="button" className="sg-go" onClick={onOpenIrrigation}>{L("Plan irrigation", "خطّط للري")}</button>}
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
      {logOpen && <QuickLog field={field} onClose={() => setLogOpen(false)} />}
      {vraOpen && vra && <VraModal field={field} v={vra} onClose={() => setVraOpen(false)} onCreateRx={(k) => { setVraOpen(false); onCreateRx(k); }} />}
    </section>
    </div>
  );
}

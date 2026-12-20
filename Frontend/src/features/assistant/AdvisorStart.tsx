import { Bug, Camera, Droplets, Leaf, Sprout, TestTubes, Tractor } from "lucide-react";
import type { ReactNode } from "react";

type Topic = { id: string; icon: ReactNode; en: string; ar: string; ask?: (f: string | null, ar: boolean) => string };

/** The topics a conversation starts from; each asks a ready question about the field in scope (or the farm). */
const TOPICS: Topic[] = [
  { id: "pests", icon: <Bug size={16} aria-hidden />, en: "Pests & disease", ar: "الآفات والأمراض",
    ask: (f, ar) => (ar ? `هل هناك خطر آفات أو أمراض على ${f ?? "حقولي"} هذا الأسبوع؟` : `Any pest or disease risk on ${f ?? "my fields"} this week?`) },
  { id: "water", icon: <Droplets size={16} aria-hidden />, en: "Irrigation", ar: "الري" },
  { id: "fert", icon: <Leaf size={16} aria-hidden />, en: "Fertilisation", ar: "التسميد",
    ask: (f, ar) => (ar ? `ما التسميد الذي يحتاجه ${f ?? "حقلي"} الآن؟` : `What fertiliser does ${f ?? "my field"} need now?`) },
  { id: "salt", icon: <TestTubes size={16} aria-hidden />, en: "Soil salinity", ar: "ملوحة التربة",
    ask: (f, ar) => (ar ? `هل التربة في ${f ?? "حقلي"} مالحة؟` : `Is the soil in ${f ?? "my field"} saline?`) },
  { id: "season", icon: <Sprout size={16} aria-hidden />, en: "Crop & season", ar: "المحصول والموسم",
    ask: (f, ar) => (ar ? `اعمل خطة موسم لـ ${f ?? "حقلي"}` : `Make a season plan for ${f ?? "my field"}`) },
  { id: "machines", icon: <Tractor size={16} aria-hidden />, en: "Machinery", ar: "المعدات",
    ask: (_f, ar) => (ar ? "أين معداتي الآن وماذا تعمل؟" : "Where are my machines and what are they doing?") },
  { id: "photo", icon: <Camera size={16} aria-hidden />, en: "Photo diagnosis", ar: "تشخيص بالصورة" },
];

/** An empty conversation: the question of the moment for the field (or farm), then the topics to start from. */
export function AdvisorStart({ ar, field, mark, onAsk, onIrrigation, onPhoto, below }: {
  ar: boolean; field: string | null; mark: ReactNode; onAsk: (q: string) => void; onIrrigation: () => void; onPhoto: () => void; below?: ReactNode;
}) {
  const lead = field ? (ar ? `هل ${field} جاهز للري هذا الأسبوع؟` : `Is ${field} ready for irrigation this week?`) : (ar ? "ما الذي يحتاج انتباهي اليوم؟" : "What needs my attention today?");
  return (
    <div className="adv-start" data-no-i18n>
      <span className="adv-start-mark">{mark}</span>
      <button type="button" className="adv-start-q" onClick={() => onAsk(lead)}>{lead}</button>
      <div className="adv-topics" role="list" aria-label={ar ? "ابدأ من موضوع" : "Start from a topic"}>
        {TOPICS.map((t) => (
          <button key={t.id} type="button" role="listitem" className="adv-topic"
            onClick={() => (t.id === "water" ? onIrrigation() : t.id === "photo" ? onPhoto() : onAsk(t.ask!(field, ar)))}>
            {t.icon}{ar ? t.ar : t.en}
          </button>
        ))}
      </div>
      {below}
    </div>
  );
}

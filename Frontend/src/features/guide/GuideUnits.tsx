import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { currentLang } from "@/lib/i18n";
import { L } from "./guideData";

/** The field book's illustrated units 5–8 (fertiliser, machinery, reports, problems): each a figure with green
 *  numbers on it and the numbered notes under it. The figures are drawings of the app's own screens; numbers on them
 *  are examples, labelled as such. */

const G = "#167046";
const Pin = ({ n, x, y }: { n: number; x: string; y: string }) => <span className="bk-pin num" style={{ left: x, top: y }} aria-hidden>{n.toLocaleString(currentLang() === "ar" ? "ar" : "en")}</span>;

function Notes({ items }: { items: [string, string][] }) {
  const ar = currentLang() === "ar";
  return (
    <ol className="bk-notes">
      {items.map(([t, d], i) => <li key={t}><b className="num">{(i + 1).toLocaleString(ar ? "ar" : "en")}</b><span><strong>{t}</strong>{d}</span></li>)}
    </ol>
  );
}

const Fig = ({ label, children, pins }: { label: string; children: ReactNode; pins: [number, string, string][] }) => (
  <div className="bk-fig">
    <svg viewBox="0 0 320 180" className="bk-art" role="img" aria-label={label} style={{ direction: "ltr" }}>{children}</svg>
    {pins.map(([k, x, y]) => <Pin key={k} n={k} x={x} y={y} />)}
    <span className="bk-fig-tag">{L("Example", "مثال")}</span>
  </div>
);

const rows = <><defs><pattern id="bk-r2" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(-28)"><rect width="12" height="12" fill="#3E5A35" /><rect width="6" height="12" fill="#466640" /></pattern></defs><rect width="320" height="180" fill="url(#bk-r2)" /></>;

export function WaterFigure() {
  return (
    <>
      <div className="bk-fig">
        <svg viewBox="0 0 420 180" className="bk-art" role="img" aria-label={L("Soil water falling towards the irrigation line", "ماء التربة ينزل نحو حد الري")} style={{ direction: "ltr", background: "#fff" }}>
          <rect x="0" y="110" width="420" height="70" fill="#B42318" opacity=".06" /><line x1="0" y1="110" x2="420" y2="110" stroke="#B42318" strokeDasharray="5 5" />
          {[14, 74, 134, 194, 254].map((x, i) => <rect key={x} x={x} y={150 - [10, 16, 12, 20, 14][i]} width="22" height={[10, 16, 12, 20, 14][i]} rx="2" fill="#9AA59F" opacity=".5" />)}
          <path d="M10 30 L70 42 L130 56 L190 70 L250 86 L310 100" stroke="#2E7FC0" strokeWidth="3" fill="none" /><path d="M310 100 L360 114 L410 126" stroke="#2E7FC0" strokeWidth="3" fill="none" strokeDasharray="6 5" />
          <circle cx="310" cy="100" r="5" fill="#2E7FC0" />
        </svg>
        <Pin n={1} x="16%" y="20%" /><Pin n={2} x="74%" y="44%" /><Pin n={3} x="91%" y="58%" /><Pin n={4} x="8%" y="62%" /><Pin n={5} x="40%" y="78%" />
      </div>
      <Notes items={[
        [L("Soil water", "ماء التربة"), L("How much water the root zone holds, day by day.", "كم ماءً تحمل منطقة الجذور، يوماً بيوم.")],
        [L("Today", "اليوم"), L("Where the field is now.", "أين الحقل الآن.")],
        [L("Forecast", "التوقعات"), L("The dashed part: the next days with the weather forecast.", "الجزء المتقطع: الأيام القادمة مع توقعات الطقس.")],
        [L("Irrigation line", "حد الري"), L("Below it the crop suffers: irrigate before the blue line reaches it.", "تحته يعاني المحصول: اسقِ قبل أن يصله الخط الأزرق.")],
        [L("Crop use", "استهلاك المحصول"), L("The grey bars: water the crop used each day (ET₀ × Kc from its NDVI).", "الأعمدة الرمادية: الماء الذي استهلكه المحصول كل يوم (ET₀ × Kc من NDVI).")],
      ]} />
    </>
  );
}

export function UnitPages({ Page, n, real }: { real: (ix: "ndvi", pins: [number, string, string][], fallback: ReactNode) => ReactNode; Page: (p: { kick?: string; title?: string; hl?: string; sub?: string; children?: ReactNode; no?: number }) => ReactNode; n: (k: number) => string }) {
  const unit = (k: number, t: string) => `${L("Unit", "الوحدة")} ${n(k)} · ${t}`;
  return [
    <Page key="fert" kick={unit(5, L("Fertiliser", "التسميد"))} title={L("Prescription maps", "خرائط الوصفات")} hl={L("Prescription", "الوصفات")}
      sub={L("The right rate in each part of the field, ready for the tractor.", "المعدل المناسب في كل جزء من الحقل، جاهزاً للجرار.")} no={7}>
      {real("ndvi", [[1, "44%", "42%"], [2, "58%", "60%"]], <>
      <Fig label={L("A field in three zones with a rate each", "حقل في ثلاث مناطق لكل منها معدل")} pins={[[1, "18%", "30%"], [2, "56%", "52%"], [3, "71%", "12%"], [4, "86%", "82%"]]}>
        {rows}
        <path d="M30 150 L150 30 L210 30 L300 120 L200 150Z" fill="#1A9850" stroke="#0F1411" strokeWidth="1.5" />
        <path d="M110 70 L170 34 L210 30 L250 72 L160 100Z" fill="#FEE08B" /><path d="M200 112 L250 72 L300 120 L240 140Z" fill="#D73027" opacity=".9" />
        <text x="140" y="128" fontSize="11" fill="#fff" fontWeight="600">120 kg/ha</text><text x="168" y="70" fontSize="11" fill="#14201A" fontWeight="600">160</text><text x="240" y="118" fontSize="11" fill="#fff" fontWeight="600">200</text>
        <rect x="246" y="10" width="64" height="22" rx="11" fill="#1D2420" /><text x="278" y="25" fontSize="10" fill="#fff" textAnchor="middle">ISOXML</text>
      </Fig>
      </>)}
      <Notes items={[
        [L("Zones", "المناطق"), L("From the productivity map: parts that were strong or weak over several seasons.", "من خريطة الإنتاجية: أجزاء كانت قوية أو ضعيفة عبر عدة مواسم.")],
        [L("Rate per zone", "معدل كل منطقة"), L("You set kg or L per hectare; the total and cost update as you type.", "تحدد كغ أو لتر للهكتار، ويتحدث المجموع والتكلفة أثناء الكتابة.")],
        [L("To the tractor", "إلى الجرار"), L("Export as ISOXML or Shapefile, or send to John Deere.", "صدّرها ISOXML أو Shapefile، أو أرسلها إلى John Deere.")],
        [L("Check after", "تحقق بعدها"), L("Import the as-applied file to see what the machine really put down.", "استورد ملف التطبيق الفعلي لترى ما وضعته الآلة فعلاً.")],
      ]} />
      <Link to="/fields" className="bk-link">{L("Open a field ▸ Prescription maps", "افتح حقلاً ▸ خرائط الوصفات")} <ArrowUpRight size={14} aria-hidden /></Link>
    </Page>,
    <Page key="fleet" kick={unit(6, L("Machinery", "الآليات"))} title={L("Your fleet on the map", "أسطولك على الخريطة")} hl={L("fleet", "أسطولك")}
      sub={L("Where each machine is, what it did and where it is still to go.", "أين كل آلة، وماذا أنجزت، وأين ستذهب بعد.")} no={8}>
      {real("ndvi", [[1, "50%", "50%"], [2, "40%", "40%"]], <>
      <Fig label={L("A field with a tractor and its covered strips", "حقل مع جرار والمساحة التي غطاها")} pins={[[1, "47%", "26%"], [2, "24%", "62%"], [3, "71%", "12%"], [4, "71%", "88%"]]}>
        {rows}
        <rect x="40" y="40" width="200" height="120" rx="6" fill="#B8A57E" stroke="#fff" strokeWidth="2" />
        {[0, 1, 2, 3].map((i) => <rect key={i} x={48 + i * 22} y="48" width="18" height="104" fill={G} opacity=".75" />)}
        <path d="M144 150 L144 52" stroke="#fff" strokeWidth="2" strokeDasharray="4 4" />
        <circle cx="144" cy="52" r="9" fill="#fff" /><path d="M139 55 h10 v-5 h-3 l-2 -3 h-3z" fill={G} />
        <rect x="248" y="12" width="64" height="22" rx="11" fill="#1D2420" /><circle cx="262" cy="23" r="4" fill="#5BD08A" /><text x="292" y="27" fontSize="10" fill="#fff" textAnchor="middle">Working</text>
        <rect x="248" y="146" width="64" height="22" rx="6" fill="#fff" /><text x="280" y="161" fontSize="10" fill="#14201A" textAnchor="middle">4.2 ha · 1 h</text>
      </Fig>
      </>)}
      <Notes items={[
        [L("Live position", "الموقع المباشر"), L("From John Deere, Trimble or a GPS tracker (Traccar).", "من John Deere أو Trimble أو جهاز تتبع GPS (Traccar).")],
        [L("Work done", "العمل المنجز"), L("The strips the machine has covered in this field.", "المساحات التي غطتها الآلة في هذا الحقل.")],
        [L("Status", "الحالة"), L("Working, moving, idle, engine off or offline.", "تعمل، تتحرك، متوقفة، المحرك مطفأ أو غير متصلة.")],
        [L("Into operations", "إلى العمليات"), L("Each job is recorded with its area and time.", "تُسجَّل كل مهمة بمساحتها ووقتها.")],
      ]} />
      <Link to="/fleet" className="bk-link">{L("Open Fleet", "افتح الأسطول")} <ArrowUpRight size={14} aria-hidden /></Link>
    </Page>,
    <Page key="reports" kick={unit(7, L("Reports", "التقارير"))} title={L("A report in one click", "تقرير بضغطة واحدة")} hl={L("report", "تقرير")}
      sub={L("Everything about a field on a few pages, to print or send.", "كل ما يخص الحقل في صفحات قليلة، للطباعة أو الإرسال.")} no={9}>
      {real("ndvi", [[1, "16%", "8%"], [2, "50%", "50%"], [3, "16%", "88%"]], <>
      <Fig label={L("A field report page", "صفحة من تقرير الحقل")} pins={[[1, "30%", "14%"], [2, "28%", "56%"], [3, "72%", "56%"], [4, "79%", "11%"]]}>
        <rect width="320" height="180" fill="#ECE9E1" />
        <rect x="60" y="10" width="200" height="164" rx="6" fill="#fff" stroke="#DDD8CC" />
        <rect x="74" y="24" width="90" height="10" rx="3" fill="#14201A" /><rect x="74" y="40" width="130" height="6" rx="3" fill="#C9C3B3" />
        <path d="M78 130 L120 76 L140 76 L160 112 L130 126Z" fill="url(#bk-rp)" /><defs><linearGradient id="bk-rp" x1="0" x2="1"><stop offset="0" stopColor="#1A9850" /><stop offset=".5" stopColor="#FEE08B" /><stop offset="1" stopColor="#D73027" /></linearGradient></defs>
        <path d="M178 120 L196 110 L214 104 L232 112 L246 96" stroke="#2E7FC0" strokeWidth="2.5" fill="none" /><line x1="176" y1="118" x2="248" y2="118" stroke="#B42318" strokeDasharray="3 3" />
        <rect x="74" y="146" width="172" height="6" rx="3" fill="#E6E2D8" /><rect x="74" y="158" width="120" height="6" rx="3" fill="#E6E2D8" />
        <rect x="270" y="12" width="44" height="20" rx="10" fill={G} /><text x="292" y="26" fontSize="10" fill="#fff" textAnchor="middle">PDF</text>
      </Fig>
      </>)}
      <Notes items={[
        [L("The field", "الحقل"), L("Name, Location ID, crop, area and season.", "الاسم ورمز الموقع والمحصول والمساحة والموسم.")],
        [L("Index map", "خريطة المؤشر"), L("The latest clear image with its classes and hectares.", "آخر صورة صافية بفئاتها وهكتاراتها.")],
        [L("Water and trends", "الماء والاتجاهات"), L("Soil water, irrigation and the index over the season.", "ماء التربة والري والمؤشر عبر الموسم.")],
        [L("Export", "التصدير"), L("PDF, Word or Excel, in Arabic or English.", "PDF أو Word أو Excel، بالعربية أو الإنجليزية.")],
      ]} />
      <Link to="/analytics" className="bk-link">{L("Open Analytics ▸ Season report", "افتح التحليلات ▸ تقرير الموسم")} <ArrowUpRight size={14} aria-hidden /></Link>
    </Page>,
    <Page key="fixes" kick={unit(8, L("Problems and fixes", "المشاكل وحلولها"))} title={L("When something looks wrong", "عندما يبدو شيء غير صحيح")} hl={L("wrong", "غير صحيح")}
      sub={L("What you see, why, and what to do.", "ماذا ترى، ولماذا، وماذا تفعل.")} no={10}>
      <table className="bk-table">
        <thead><tr><th>{L("You see", "ترى")}</th><th>{L("Why, and what to do", "السبب وماذا تفعل")}</th></tr></thead>
        <tbody>
          {([
            [L("Grey field, no colours", "حقل رمادي بلا ألوان"), L("Clouds on the last image. Pick an earlier clear date in the date cards, or wait for the next pass (every few days).", "غيوم على آخر صورة. اختر تاريخاً صافياً سابقاً من بطاقات التواريخ، أو انتظر المرور التالي (كل بضعة أيام).")],
            [L("Half the field is red", "نصف الحقل أحمر"), L("In Contrast the weakest part is always red, even in a good field. Switch to Classes to see the real values.", "في التباين يكون الجزء الأضعف أحمر دائماً حتى في حقل جيد. انتقل إلى الفئات لترى القيم الحقيقية.")],
            [L("No new images", "لا صور جديدة"), L("The image catalogue could not be reached. The administrator puts the Sentinel Hub keys in the server's .env.", "تعذّر الوصول لكتالوج الصور. يضع المسؤول مفاتيح Sentinel Hub في ملف ‎.env‎ على الخادم.")],
            [L("Weather shows dashes", "الطقس يظهر شرطات"), L("The weather service is out of reach for now; it returns by itself.", "خدمة الطقس غير متاحة الآن، وتعود وحدها.")],
            [L("Short answers from the Advisor", "إجابات قصيرة من المستشار"), L("No AI key is set, so the built-in advisor answers. The administrator adds OPENAI_API_KEY to .env.", "لا يوجد مفتاح ذكاء اصطناعي، فيجيب المستشار المدمج. يضيف المسؤول OPENAI_API_KEY إلى ‎.env‎.")],
          ] as [string, string][]).map(([a, b]) => <tr key={a}><td><b>{a}</b></td><td>{b}</td></tr>)}
        </tbody>
      </table>
    </Page>,
  ];
}

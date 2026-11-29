import { ArrowRight, Columns2, Database, FileText, Gauge, Grid3x3, Mail, Wheat, BarChart3, Bell, CalendarRange, ClipboardList, CloudSun, CreditCard, Droplets, FlaskConical, House, Layers, Map as MapIcon, MapPinned, MessagesSquare, Plug, RadioTower, Repeat2, Search, Settings, Sprout, Satellite, Tractor, Users, Warehouse } from "lucide-react";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { currentLang } from "@/lib/i18n";
import { INDEX_GROUPS, INDEX_INFO, indexClasses, indexFamily, type FieldIndex, type IndexGroup } from "@/features/fields/indices";
import "./guide.css";

const L = (en: string, ar: string) => (currentLang() === "ar" ? ar : en);

/** What to do in each of the five classes, low to high, for the families where the advice is the same for every
 *  index of the family. Other families show the class names only. */
const TODO: Partial<Record<IndexGroup, [string, string][]>> = {
  vegetation: [
    ["Bare soil or just sown: nothing to judge yet", "تربة مكشوفة أو زراعة حديثة: لا حكم بعد"],
    ["Scout it: water, pests or poor emergence", "افحصه: الماء أو الآفات أو ضعف الإنبات"],
    ["Growing: compare with the last image", "في نمو: قارنه بالصورة السابقة"],
    ["Keep the plan", "استمر على الخطة"],
    ["Full cover: use NDRE to see more", "غطاء كامل: استخدم NDRE لترى أكثر"],
  ],
  water: [
    ["Dried out or bare", "جاف تماماً أو مكشوف"],
    ["Check the irrigation of this part", "افحص ري هذا الجزء"],
    ["Irrigate soon", "اسقِ قريباً"],
    ["Enough water", "الماء كافٍ"],
    ["Watch for waterlogging", "انتبه للتشبع بالماء"],
  ],
};
/** The index each family opens on (the one people use most). */
const LEAD: Record<IndexGroup, FieldIndex> = { vegetation: "ndvi", chlorophyll: "ndre", stress: "psri", water: "ndmi", openwater: "ndwi", soil: "bsi", salinity: "si" } as Record<IndexGroup, FieldIndex>;
const GROUP_AR: Record<IndexGroup, string> = { vegetation: "الغطاء النباتي", chlorophyll: "الكلوروفيل والنيتروجين", stress: "أصباغ الإجهاد", water: "ماء الغطاء النباتي", openwater: "المياه المكشوفة", soil: "التربة والحرق", salinity: "الملوحة" };
const WHAT: Partial<Record<FieldIndex, [string, string]>> = {
  ndvi: ["How green and dense the crop is: low on bare soil, high under a full canopy.", "مدى خضرة المحصول وكثافته: منخفض على التربة المكشوفة، ومرتفع تحت غطاء نباتي كامل."],
  ndre: ["Chlorophyll in a closed canopy, where NDVI stops changing. Helps plan nitrogen.", "الكلوروفيل في الغطاء المغلق حيث يتوقف NDVI عن التغير. يساعد في تخطيط النيتروجين."],
  ndmi: ["Water held in the leaves. It drops before the crop shows stress to the eye.", "الماء المخزّن في الأوراق. ينخفض قبل أن يظهر الإجهاد للعين."],
  ndwi: ["Standing water and flooding on or around the field.", "المياه الراكدة والغمر في الحقل أو حوله."],
  bsi: ["How much bare soil shows between the plants.", "مقدار التربة المكشوفة بين النباتات."],
  si: ["Salt at the soil surface.", "الأملاح على سطح التربة."],
  psri: ["Pigments of stress and ageing leaves: rises as the crop matures or suffers.", "أصباغ الإجهاد وشيخوخة الأوراق: يرتفع مع النضج أو المعاناة."],
};


type Part = { icon: ReactNode; to: string; n: [string, string]; what: [string, string]; how: [string, string][]; g?: "field" | "reports" };
/** Every part of the app in plain words: what it is and three things you do there. */
const PARTS: Part[] = [
  { icon: <House size={20} />, to: "/dashboard", n: ["Home", "الرئيسية"], what: ["A short summary of your farm today: what changed and what needs you.", "ملخص قصير لمزرعتك اليوم: ما الذي تغيّر وما الذي يحتاجك."],
    how: [["Look at the alerts at the top first", "انظر أولاً إلى التنبيهات في الأعلى"], ["See which fields got better or worse", "اعرف أي الحقول تحسّنت أو تراجعت"], ["Tap a field to open it", "اضغط على حقل لتفتحه"]] },
  { icon: <MapIcon size={20} />, to: "/fields", n: ["Fields", "الحقول"], what: ["The map of your fields, coloured by the satellite. This is where you spend most of your time.", "خريطة حقولك ملوّنة من القمر الصناعي. هنا تقضي معظم وقتك."],
    how: [["Draw a field or import its outline", "ارسم حقلاً أو استورد حدوده"], ["Choose an index (NDVI…) from the button at the top", "اختر مؤشراً (NDVI…) من الزر في الأعلى"], ["Tap a field to see its status, water and work", "اضغط على حقل لترى حالته وماءه وأعماله"]] },
  { icon: <Layers size={20} />, to: "/manage", n: ["Field list", "قائمة الحقول"], what: ["All your fields in one list, to find and manage them quickly.", "كل حقولك في قائمة واحدة، لتجدها وتديرها بسرعة."],
    how: [["Find a field by its name", "ابحث عن حقل باسمه"], ["Read its area, crop and farm", "اقرأ مساحته ومحصوله ومزرعته"], ["Tap it to open the field", "اضغط عليه لفتح الحقل"]] },
  { icon: <MessagesSquare size={20} />, to: "/assistant", n: ["Advisor", "المستشار"], what: ["Ask in your own words, by text or voice. It answers from your fields' data and can prepare tasks for you to confirm.", "اسأل بكلماتك كتابةً أو صوتاً. يجيب من بيانات حقولك ويجهّز لك مهام لتؤكدها."],
    how: [["Ask: \"Which fields need water?\"", "اسأل: «أي الحقول تحتاج ماء؟»"], ["Read the answer and its sources", "اقرأ الإجابة ومصادرها"], ["Confirm or skip the tasks it suggests", "أكّد المهام التي يقترحها أو تجاوزها"]] },
  { icon: <CalendarRange size={20} />, to: "/planning", n: ["Season plan", "خطة الموسم"], what: ["What you will grow this season, where and when.", "ماذا ستزرع هذا الموسم، وأين، ومتى."],
    how: [["Pick the season", "اختر الموسم"], ["Give each field its crop and dates", "حدّد لكل حقل محصوله وتواريخه"], ["Check the total area of each crop", "راجع مجموع مساحة كل محصول"]] },
  { icon: <Repeat2 size={20} />, to: "/rotation", n: ["Crop rotation", "الدورة الزراعية"], what: ["Which crop each field had, year after year, to plan what comes next.", "ما زُرع في كل حقل سنة بعد سنة، لتخطط لما يأتي بعده."],
    how: [["See each field's past crops in a row", "شاهد محاصيل كل حقل السابقة في صف"], ["Add next season's crop", "أضف محصول الموسم القادم"], ["Avoid the same crop twice in a row", "تجنّب زراعة المحصول نفسه مرتين متتاليتين"]] },
  { icon: <ClipboardList size={20} />, to: "/operations", n: ["Operations", "العمليات"], what: ["Every job on the farm: irrigation, spraying, fertiliser, harvest, with its date and cost.", "كل عمل في المزرعة: ري ورش وتسميد وحصاد، بتاريخه وتكلفته."],
    how: [["Add a job and pick the field", "أضف عملاً واختر الحقل"], ["Mark it done when it is finished", "علّمه منجزاً عند انتهائه"], ["Add the cost so the totals are right", "أضف التكلفة لتصح المجاميع"]] },
  { icon: <FlaskConical size={20} />, to: "/trials", n: ["Trials", "التجارب"], what: ["Test one change (a seed, a rate) on part of a field and compare it with the rest.", "جرّب تغييراً واحداً (بذرة أو معدل) في جزء من الحقل وقارنه ببقيته."],
    how: [["Draw the trial area", "ارسم منطقة التجربة"], ["Say what is different there", "اكتب ما المختلف فيها"], ["Compare the satellite and the yield after", "قارن صور القمر الصناعي والإنتاج بعدها"]] },
  { icon: <RadioTower size={20} />, to: "/sensors", n: ["Sensors", "الحساسات"], what: ["Weather stations and soil probes in your fields, read live.", "محطات الطقس ومجسات التربة في حقولك، تُقرأ مباشرة."],
    how: [["Link a station to a field", "اربط محطة بحقل"], ["Check temperature, moisture and rain", "راجع الحرارة والرطوبة والمطر"], ["Watch the silent sensor warning", "انتبه لتنبيه الحساس المتوقف"]] },
  { icon: <Tractor size={20} />, to: "/fleet", n: ["Fleet", "الأسطول"], what: ["Your tractors and machines: where they are and what they did.", "جراراتك وآلياتك: أين هي وماذا عملت."],
    how: [["Add a machine", "أضف آلية"], ["See its last position and work", "شاهد آخر موقع وعمل لها"], ["Link it to a field's job", "اربطها بعمل في حقل"]] },
  { icon: <Warehouse size={20} />, to: "/greenhouses", n: ["Greenhouses", "البيوت المحمية"], what: ["Each greenhouse with its type, size, crop, files and status.", "كل بيت محمي بنوعه وحجمه ومحصوله وملفاته وحالته."],
    how: [["Add a greenhouse on the map", "أضف بيتاً محمياً على الخريطة"], ["Fill its details and add photos", "املأ تفاصيله وأضف صوره"], ["Follow its status", "تابع حالته"]] },
  { icon: <MapPinned size={20} />, to: "/locations", n: ["Locations", "المواقع"], what: ["All fields side by side by their Location ID, with the ones that need attention first.", "كل الحقول جنباً إلى جنب برمز موقعها، والتي تحتاج انتباهاً أولاً."],
    how: [["Turn on \"Needs attention only\"", "فعّل «يحتاج انتباهاً فقط»"], ["Read why each one is flagged", "اقرأ سبب التنبيه لكل موقع"], ["Download the table to Excel", "نزّل الجدول إلى Excel"]] },
  { icon: <BarChart3 size={20} />, to: "/analytics", n: ["Analytics", "التحليلات"], what: ["Charts across the season: indices, weather, water and costs.", "رسوم بيانية عبر الموسم: المؤشرات والطقس والماء والتكاليف."],
    how: [["Pick the fields and the period", "اختر الحقول والفترة"], ["Compare fields on one chart", "قارن الحقول في رسم واحد"], ["Hover a point to see its value", "مرّر على نقطة لترى قيمتها"]] },
  { icon: <CloudSun size={20} />, to: "/fields", n: ["Weather on the map", "الطقس على الخريطة"], what: ["Wind, rain and temperature drawn over the map, with spraying advice.", "الرياح والمطر والحرارة مرسومة على الخريطة، مع نصيحة الرش."],
    how: [["Open the weather button on the map", "افتح زر الطقس على الخريطة"], ["Tap any place to see its forecast", "اضغط على أي مكان لترى توقعاته"], ["Check if it is a good time to spray", "تحقق إن كان الوقت مناسباً للرش"]] },
  { icon: <Bell size={20} />, to: "/dashboard", n: ["Alerts", "التنبيهات"], what: ["The bell tells you when something needs you: a falling index, frost, a silent sensor, late work.", "الجرس يخبرك عندما يحتاجك شيء: مؤشر ينخفض، صقيع، حساس متوقف، عمل متأخر."],
    how: [["Tap the bell at the top", "اضغط على الجرس في الأعلى"], ["Tap \"Show on map\" to see the place", "اضغط «اعرض على الخريطة» لترى المكان"], ["Choose which alerts you want in Settings", "اختر التنبيهات التي تريدها من الإعدادات"]] },
  { icon: <Plug size={20} />, to: "/integrations", n: ["Integrations", "التكاملات"], what: ["Connect other services (machines, sensors) so their data comes in by itself.", "اربط خدمات أخرى (آليات، حساسات) لتصل بياناتها وحدها."],
    how: [["Pick a service", "اختر الخدمة"], ["Sign in to it once", "سجّل الدخول إليها مرة واحدة"], ["Choose what to bring in", "اختر ما تريد جلبه"]] },
  { icon: <Users size={20} />, to: "/team", n: ["Team", "الفريق"], what: ["The people who work with you and what each one may see or change.", "الأشخاص الذين يعملون معك وما يحق لكل منهم رؤيته أو تغييره."],
    how: [["Invite someone by email", "ادعُ شخصاً بالبريد"], ["Give them a role", "أعطه دوراً"], ["Remove access when they leave", "أزل صلاحيته عند مغادرته"]] },
  { icon: <CreditCard size={20} />, to: "/billing", n: ["Billing", "الفوترة"], what: ["Your plan, credits and invoices.", "خطتك ورصيدك وفواتيرك."],
    how: [["See what your plan includes", "اعرف ما تشمله خطتك"], ["Top up credits for paid analyses", "اشحن الرصيد للتحليلات المدفوعة"], ["Download invoices", "نزّل الفواتير"]] },
  { icon: <Settings size={20} />, to: "/settings", n: ["Settings", "الإعدادات"], what: ["Your profile, notifications and reports sent to you.", "ملفك الشخصي والإشعارات والتقارير التي تصلك."],
    how: [["Edit your profile", "عدّل ملفك الشخصي"], ["Pick which alerts reach you", "اختر التنبيهات التي تصلك"], ["Choose which reports are sent to you", "اختر التقارير التي تُرسل إليك"]] },
  // inside a field: open a field, then its tab
  { g: "field", icon: <Gauge size={20} />, to: "/fields", n: ["Status", "الحالة"], what: ["The field at a glance: soil water, the latest index, weather now and the satellite image.", "الحقل بنظرة: ماء التربة وآخر مؤشر والطقس الآن وصورة القمر الصناعي."],
    how: [["Open a field", "افتح حقلاً"], ["Read the four boxes at the top", "اقرأ المربعات الأربعة في الأعلى"], ["Move between image dates with the arrows", "تنقّل بين تواريخ الصور بالأسهم"]] },
  { g: "field", icon: <Droplets size={20} />, to: "/fields", n: ["Irrigation", "الري"], what: ["When to water and how much: the soil water each day against the irrigation line, for the last 7 days and the next 7.", "متى تسقي وكم: ماء التربة كل يوم مقابل حد الري، لآخر 7 أيام والأيام 7 القادمة."],
    how: [["Open a field ▸ Irrigation", "افتح حقلاً ▸ الري"], ["Water before the blue line falls under the red one", "اسقِ قبل أن ينزل الخط الأزرق تحت الأحمر"], ["Log each irrigation so the balance stays right", "سجّل كل ري ليبقى الحساب صحيحاً"]] },
  { g: "field", icon: <Columns2 size={20} />, to: "/fields", n: ["Compare dates", "مقارنة التواريخ"], what: ["The same field twice, side by side: two dates or two indices, or the change between them.", "الحقل نفسه مرتين جنباً إلى جنب: تاريخان أو مؤشران، أو التغيّر بينهما."],
    how: [["Open a field and tap the split button on the map", "افتح حقلاً واضغط زر التقسيم على الخريطة"], ["Choose a date on each side", "اختر تاريخاً لكل جانب"], ["Switch to swipe or change to see what moved", "بدّل إلى السحب أو التغيّر لترى ما تغيّر"]] },
  { g: "field", icon: <FileText size={20} />, to: "/fields", n: ["Field report", "تقرير الحقل"], what: ["One page about the field: crop, images, weather, water and work, ready to download.", "صفحة واحدة عن الحقل: المحصول والصور والطقس والماء والأعمال، جاهزة للتنزيل."],
    how: [["Open a field ▸ Field report", "افتح حقلاً ▸ تقرير الحقل"], ["Pick the period", "اختر الفترة"], ["Download it as PDF, Word or Excel", "نزّله PDF أو Word أو Excel"]] },
  { g: "field", icon: <Grid3x3 size={20} />, to: "/fields", n: ["Prescription maps", "خرائط الوصفات"], what: ["Split the field into strong and weak zones and give each zone its own rate of seed, fertiliser or spray.", "قسّم الحقل إلى مناطق قوية وضعيفة وأعطِ كل منطقة معدلها من البذور أو السماد أو الرش."],
    how: [["Open a field ▸ Prescription maps", "افتح حقلاً ▸ خرائط الوصفات"], ["Set a rate for each zone", "حدّد معدلاً لكل منطقة"], ["Export the file for your machine", "صدّر الملف لآليتك"]] },
  { g: "field", icon: <Tractor size={20} />, to: "/fields", n: ["Machinery", "الآليات"], what: ["The machines that worked on this field and what they did.", "الآليات التي عملت في هذا الحقل وماذا فعلت."],
    how: [["Open a field ▸ Machinery", "افتح حقلاً ▸ الآليات"], ["Add a machine to the field", "أضف آلية إلى الحقل"], ["See its work on the field", "شاهد عملها في الحقل"]] },
  { g: "field", icon: <Satellite size={20} />, to: "/fields", n: ["Spectral lab", "المختبر الطيفي"], what: ["Every index and band of one image, to look deeper than NDVI.", "كل المؤشرات والنطاقات لصورة واحدة، لتنظر أعمق من NDVI."],
    how: [["Open a field ▸ Spectral lab", "افتح حقلاً ▸ المختبر الطيفي"], ["Pick an image date", "اختر تاريخ صورة"], ["Compare the indices side by side", "قارن المؤشرات جنباً إلى جنب"]] },
  { g: "field", icon: <Database size={20} />, to: "/fields", n: ["Data", "البيانات"], what: ["Files and layers you added to the field: soil samples, yield files, drone images.", "الملفات والطبقات التي أضفتها للحقل: عينات التربة وملفات الإنتاج وصور الدرون."],
    how: [["Open a field ▸ Data", "افتح حقلاً ▸ البيانات"], ["Upload a file", "ارفع ملفاً"], ["Show it on the map", "اعرضه على الخريطة"]] },
  { g: "field", icon: <Wheat size={20} />, to: "/fields", n: ["Yield analysis", "تحليل الإنتاج"], what: ["Where the field gives more and where it gives less, season after season.", "أين يعطي الحقل أكثر وأين يعطي أقل، موسماً بعد موسم."],
    how: [["Open a field ▸ Yield analysis", "افتح حقلاً ▸ تحليل الإنتاج"], ["Read the strong and weak parts", "اقرأ الأجزاء القوية والضعيفة"], ["Use them for the next prescription map", "استخدمها في خريطة الوصفة القادمة"]] },
  // reports and comparisons across fields
  { g: "reports", icon: <MapPinned size={20} />, to: "/locations", n: ["Compare fields", "مقارنة الحقول"], what: ["All fields side by side: index, its change in 30 days, alerts, late work and costs.", "كل الحقول جنباً إلى جنب: المؤشر وتغيّره في 30 يوماً والتنبيهات والأعمال المتأخرة والتكاليف."],
    how: [["Open Locations", "افتح المواقع"], ["Sort by any column", "رتّب حسب أي عمود"], ["Download it to Excel", "نزّله إلى Excel"]] },
  { g: "reports", icon: <Mail size={20} />, to: "/settings", n: ["Reports by email", "التقارير بالبريد"], what: ["A weekly brief, a farm month, a field report or a season report, sent to you by itself.", "ملخص أسبوعي أو شهر المزرعة أو تقرير حقل أو تقرير موسم، يصلك وحده."],
    how: [["Open Settings ▸ Report delivery", "افتح الإعدادات ▸ إرسال التقارير"], ["Choose the report and how often", "اختر التقرير وكم مرة"], ["Add who should receive it", "أضف من يستلمه"]] },
];

const fmt = (v: number) => (Math.abs(v) >= 10 ? Math.round(v).toString() : (Math.round(v * 100) / 100).toString());

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="gd-sec">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** One field drawn in five classes, the example beside an index's colours (not the user's data). */
function ExampleField({ colors }: { colors: string[] }) {
  const c = (i: number) => colors[Math.min(colors.length - 1, i)];
  return (
    <svg viewBox="0 0 300 300" className="gd-field" role="img" aria-label={L("An example field in these colours", "حقل مثال بهذه الألوان")}>
      <rect width="300" height="300" fill="#B9A98A" />
      <circle cx="150" cy="150" r="130" fill={c(2)} />
      <path d="M200 30 C260 50 280 110 270 150 C240 130 220 100 190 90 C170 70 175 40 200 30Z" fill={c(1)} />
      <path d="M215 65 C240 85 250 110 246 126 C232 112 220 95 208 86Z" fill={c(0)} />
      <path d="M50 100 C80 80 100 110 95 155 C90 200 65 215 48 185 C35 155 38 115 50 100Z" fill={c(3)} />
      <path d="M62 130 C76 120 85 140 80 165 C72 182 60 176 58 152Z" fill={c(4)} />
      <path d="M120 205 C160 188 225 198 240 226 C220 252 165 258 130 245 C112 236 108 218 120 205Z" fill={c(3)} />
      <circle cx="150" cy="150" r="130" fill="none" stroke="#fff" strokeWidth="3" />
    </svg>
  );
}

const STEPS: { icon: ReactNode; t: [string, string]; s: [string, string]; b: [string, string]; to: string; cta: [string, string] }[] = [
  { icon: <MapIcon size={22} />, t: ["Draw your fields", "ارسم حقولك"], s: ["Outline or import", "ارسم أو استورد"], to: "/fields", cta: ["Open Fields", "افتح الحقول"],
    b: ["Draw each field on the map, or import a shapefile or KML. Each field gets a Location ID (LOC-0001) that links its map, sensors, work, costs and advice.", "ارسم كل حقل على الخريطة أو استورد ملف Shapefile أو KML. يحصل كل حقل على رمز موقع (LOC-0001) يربط خريطته وحساساته وأعماله وتكاليفه والتوصيات."] },
  { icon: <Sprout size={22} />, t: ["Add the crop", "أضف المحصول"], s: ["Crop and sowing date", "المحصول وتاريخ الزراعة"], to: "/rotation", cta: ["Open the crop rotation", "افتح الدورة الزراعية"],
    b: ["Give each field its crop and sowing date, so the indices and the crop's water use are read for that crop and stage.", "حدّد لكل حقل محصوله وتاريخ زراعته، لتُقرأ المؤشرات واستهلاك الماء حسب المحصول ومرحلته."] },
  { icon: <Satellite size={22} />, t: ["Read the latest image", "اقرأ آخر صورة"], s: ["NDVI in Contrast", "NDVI بنمط التباين"], to: "/fields", cta: ["Open the map", "افتح الخريطة"],
    b: ["Open a field and look at NDVI in Contrast: the red and orange parts are the weakest of this field, the greens its strongest.", "افتح الحقل وانظر إلى NDVI بنمط التباين: الأجزاء الحمراء والبرتقالية هي الأضعف في هذا الحقل، والخضراء الأقوى."] },
  { icon: <Search size={22} />, t: ["Scout the weak parts", "افحص الأجزاء الضعيفة"], s: ["Go and look", "اذهب وتحقق"], to: "/assistant", cta: ["Ask the advisor", "اسأل المستشار"],
    b: ["Tap a colour in the legend to see where it is and how many hectares it covers. The advisor can turn it into a scouting task.", "اضغط على لون في مفتاح الألوان لترى مكانه وكم هكتاراً يغطي. ويستطيع المستشار تحويله إلى مهمة فحص."] },
  { icon: <Droplets size={22} />, t: ["Water by the balance", "اسقِ حسب الموازنة المائية"], s: ["The irrigation line", "حد الري"], to: "/fields", cta: ["Open a field ▸ Irrigation", "افتح حقلاً ▸ الري"],
    b: ["The water balance shows the soil water against the irrigation line. Irrigate before the line is crossed, then log the irrigation.", "تعرض الموازنة المائية ماء التربة مقابل حد الري. اسقِ قبل أن ينزل تحته، ثم سجّل الري."] },
  { icon: <ClipboardList size={22} />, t: ["Record what you did", "سجّل ما فعلته"], s: ["Operations and costs", "العمليات والتكاليف"], to: "/operations", cta: ["Open Operations", "افتح العمليات"],
    b: ["Log each irrigation, spray and fertiliser with its cost. The advisor reads them, so the next advice builds on what worked.", "سجّل كل ري ورش وتسميد بتكلفته. يقرأها المستشار فتُبنى التوصية التالية على ما نجح."] },
];

/** The guide: how to read the map, what each index and colour means and what to do, Contrast or classes, a season
 *  step by step, and the words used. */
export default function GuidePage() {
  const ar = currentLang() === "ar";
  const [params] = useSearchParams();
  const groups = INDEX_GROUPS.filter((g) => g.indices.length);
  const fromUrl = params.get("ix") as FieldIndex | null;
  const [ix, setIx] = useState<FieldIndex>(fromUrl && INDEX_INFO[fromUrl] ? fromUrl : "ndvi");
  const [step, setStep] = useState(0);
  const [part, setPart] = useState(0);
  const [q, setQ] = useState("");
  const group = INDEX_INFO[ix].group;
  const cl = useMemo(() => indexClasses(ix) ?? [], [ix]);
  const fam = indexFamily(ix);
  const todo = TODO[group];
  useEffect(() => { if (fromUrl) document.getElementById("indices")?.scrollIntoView({ block: "start" }); }, [fromUrl]);
  const hits = q.trim().length > 1 ? groups.flatMap((g) => g.indices).filter((k) => `${INDEX_INFO[k].label} ${INDEX_INFO[k].desc}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8) : [];
  const pick = (k: FieldIndex) => { setIx(k); setQ(""); document.getElementById("indices")?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const nav: [string, string, string][] = [["start", "Start here", "ابدأ هنا"], ["parts", "Every part of the app", "كل أقسام النظام"], ["map", "Reading the map", "قراءة الخريطة"], ["indices", "Indices and colours", "المؤشرات والألوان"],
    ["modes", "Contrast or classes", "التباين أو الفئات"], ["steps", "A season, step by step", "الموسم خطوة بخطوة"], ["words", "Words used", "المصطلحات"]];
  const s = STEPS[step];
  return (
    <div className="gd" data-no-i18n>
      <nav className="gd-nav" aria-label={L("Guide sections", "أقسام الدليل")}>
        <b>{L("Guide", "الدليل")}</b>
        {nav.map(([id, en, a]) => <a key={id} href={`#${id}`} onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>{ar ? a : en}</a>)}
      </nav>
      <main className="gd-main">
        <section id="start" className="gd-hero">
          <span className="gd-eyebrow">{L("Guide", "الدليل")}</span>
          <h1>{L("What the satellite tells you about your fields", "ماذا يخبرك القمر الصناعي عن حقولك")}</h1>
          <p>{L("Every few days Sentinel-2 photographs your fields in light the eye cannot see. AgroSyntra turns that light into indices, one number for each 10 m square, and paints them in colours you can read at a glance.",
            "كل بضعة أيام يصوّر القمر Sentinel-2 حقولك بضوء لا تراه العين. يحوّل AgroSyntra هذا الضوء إلى مؤشرات، رقماً لكل مربع 10 م، ويرسمها بألوان تُقرأ بنظرة.")}</p>
          <div className="gd-search">
            <label className="gd-searchbox">
              <Search size={16} aria-hidden />
              <span className="sr-only">{L("Find an index", "ابحث عن مؤشر")}</span>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={L("Find an index, e.g. NDMI", "ابحث عن مؤشر، مثل NDMI")} />
            </label>
            {hits.length > 0 && (
              <ul className="gd-hits">{hits.map((k) => <li key={k}><button type="button" onClick={() => pick(k)}><b>{INDEX_INFO[k].label}</b><span>{INDEX_INFO[k].desc}</span></button></li>)}</ul>
            )}
          </div>
        </section>

        <Section id="parts" title={L("Every part of the app", "كل أقسام النظام")}>
          <p className="gd-lead">{L("Tap a part to see what it is for and how to use it.", "اضغط على قسم لتعرف فائدته وطريقة استخدامه.")}</p>
          <div className="gd-parts">
            <div className="gd-parts-grid" role="tablist" aria-label={L("Parts of the app", "أقسام النظام")}>
              {PARTS.map((p, i) => (
                <Fragment key={p.n[0]}>
                  {p.g !== PARTS[i - 1]?.g && <span className="gd-parts-h">{p.g === "field" ? L("Inside a field", "داخل الحقل") : p.g === "reports" ? L("Reports and comparisons", "التقارير والمقارنات") : L("Main parts", "الأقسام الرئيسية")}</span>}
                  <button type="button" role="tab" aria-selected={i === part} onClick={() => setPart(i)}>
                    <span className="gd-part-ic" aria-hidden>{p.icon}</span>{L(...p.n)}
                  </button>
                </Fragment>
              ))}
            </div>
            <div className="gd-card gd-part" role="tabpanel">
              <span className="gd-part-ic is-big" aria-hidden>{PARTS[part].icon}</span>
              <h3>{L(...PARTS[part].n)}</h3>
              <p>{L(...PARTS[part].what)}</p>
              <b className="gd-part-how">{L("How to use it", "طريقة الاستخدام")}</b>
              <ol>{PARTS[part].how.map((h, i) => <li key={i}><span className="gd-n">{(i + 1).toLocaleString(ar ? "ar" : "en")}</span>{L(...h)}</li>)}</ol>
              <Link to={PARTS[part].to} className="gd-cta">{L(`Open ${PARTS[part].n[0]}`, `افتح ${PARTS[part].n[1]}`)} <ArrowRight size={15} aria-hidden className="gd-flip" /></Link>
            </div>
          </div>
        </Section>

        <Section id="map" title={L("Reading the map", "قراءة الخريطة")}>
          <div className="gd-card gd-row">
            <svg viewBox="0 0 320 240" className="gd-mapart" role="img" aria-label={L("A field on the map with its parts numbered", "حقل على الخريطة بأجزائه المرقّمة")}>
              <rect width="320" height="240" fill="#B9A98A" />
              <circle cx="160" cy="112" r="88" fill="#FEE08B" stroke="#fff" strokeWidth="3" />
              <path d="M100 66 C140 46 200 56 228 94 C200 104 160 96 120 106Z" fill="#91CF60" />
              <path d="M120 142 C150 132 200 142 210 166 C180 186 140 181 120 166Z" fill="#1A9850" />
              <path d="M82 112 C92 92 102 132 97 152 C87 157 77 132 82 112Z" fill="#FC8D59" />
              <rect x="12" y="204" width="140" height="26" rx="6" fill="#1D2A23" />
              {["#D73027", "#FC8D59", "#FEE08B", "#91CF60", "#1A9850"].map((c, i) => <rect key={c} x={20 + i * 25} y={213} width={23} height={8} fill={c} />)}
              {[[230, 44, 1], [160, 112, 2], [164, 217, 3]].map(([x, y, n]) => <g key={n}><circle cx={x} cy={y} r={12} fill="#167046" /><text x={x} y={y + 5} textAnchor="middle" fontSize="13" fill="#fff">{n}</text></g>)}
            </svg>
            <ol className="gd-points">
              <li><b>{L("The field's outline", "حدود الحقل")}</b><span>{L("Tap it to open the field: crop, sensors, work and costs.", "اضغط عليه لفتح الحقل: المحصول والحساسات والأعمال والتكاليف.")}</span></li>
              <li><b>{L("The colours inside", "الألوان داخله")}</b><span>{L("One colour for each 10 m square, from the latest clear image. Grey means cloud.", "لون لكل مربع 10 م من آخر صورة صافية. الرمادي يعني غيوماً.")}</span></li>
              <li><b>{L("The legend", "مفتاح الألوان")}</b><span>{L("What each colour means. Tap a colour to show only that part and its hectares.", "معنى كل لون. اضغط على لون لعرض ذلك الجزء وحده وهكتاراته.")}</span></li>
            </ol>
          </div>
        </Section>

        <Section id="indices" title={L("Indices and colours", "المؤشرات والألوان")}>
          <div className="gd-tabs" role="tablist" aria-label={L("Index families", "عائلات المؤشرات")}>
            {groups.map((g) => (
              <button key={g.id} type="button" role="tab" aria-selected={g.id === group} onClick={() => setIx(LEAD[g.id] ?? g.indices[0])}>{ar ? GROUP_AR[g.id] : g.label}</button>
            ))}
          </div>
          <div className="gd-card gd-row">
            <div className="gd-ix">
              <span className="gd-muted">{ar ? fam.ar : fam.en}</span>
              <h3>{INDEX_INFO[ix].label}</h3>
              <p>{WHAT[ix] ? L(...WHAT[ix]!) : INDEX_INFO[ix].desc}</p>
              <code dir="ltr">{INDEX_INFO[ix].formula}</code>
              <ul className="gd-classes">
                {cl.map((c, i) => ({ c, i })).reverse().map(({ c, i }) => (
                  <li key={c.color}>
                    <i style={{ background: c.color }} />
                    <div><b>{ar ? c.ar : c.en}</b>{todo?.[i] && <span>{L(...todo[i])}</span>}</div>
                    <span className="num" dir="ltr">{c.lo == null ? `< ${fmt(c.hi!)}` : c.hi == null ? `≥ ${fmt(c.lo)}` : `${fmt(c.lo)} – ${fmt(c.hi)}`}</span>
                  </li>
                ))}
              </ul>
              <div className="gd-others">
                <span className="gd-muted">{L("Same colours, same meaning:", "الألوان نفسها والمعنى نفسه:")}</span>
                {groups.find((g) => g.id === group)!.indices.map((k) => (
                  <button key={k} type="button" aria-pressed={k === ix} onClick={() => setIx(k)}>{INDEX_INFO[k].label}</button>
                ))}
              </div>
            </div>
            <figure className="gd-fig">
              <ExampleField colors={cl.map((c) => c.color)} />
              <figcaption>{L("Example field, not your data", "حقل مثال، ليس من بياناتك")}</figcaption>
            </figure>
          </div>
        </Section>

        <Section id="modes" title={L("Contrast or classes", "التباين أو الفئات")}>
          <div className="gd-two">
            <div className="gd-card"><b>{L("Contrast (the default)", "التباين (الافتراضي)")}</b><p>{L("The five colours spread over this field's own values. Best to find the weak and strong parts of one field, for scouting and variable rates.", "تتوزع الألوان الخمسة على قيم الحقل نفسه. الأفضل لإيجاد الأجزاء الضعيفة والقوية في حقل واحد، للفحص والمعدلات المتغيرة.")}</p></div>
            <div className="gd-card"><b>{L("Classes", "الفئات")}</b><p>{L("Fixed values for every field and date, so a colour always means the same number. Best to compare fields, or to follow one field through the season.", "قيم ثابتة لكل حقل وتاريخ، فيعني اللون الرقم نفسه دائماً. الأفضل لمقارنة الحقول أو متابعة حقل واحد خلال الموسم.")}</p></div>
          </div>
        </Section>

        <Section id="steps" title={L("A season, step by step", "الموسم خطوة بخطوة")}>
          <div className="gd-card gd-row">
            <ol className="gd-steps">
              {STEPS.map((x, i) => (
                <li key={i}>
                  <button type="button" aria-current={i === step ? "step" : undefined} className={i < step ? "is-done" : ""} onClick={() => setStep(i)}>
                    <span className="gd-n">{(i + 1).toLocaleString(ar ? "ar" : "en")}</span>
                    <span><b>{L(...x.t)}</b><small>{L(...x.s)}</small></span>
                  </button>
                </li>
              ))}
            </ol>
            <div className="gd-step">
              <div className="gd-step-art" aria-hidden>{s.icon}</div>
              <b>{(step + 1).toLocaleString(ar ? "ar" : "en")} · {L(...s.t)}</b>
              <p>{L(...s.b)}</p>
              <div className="gd-step-nav">
                <Link to={s.to} className="gd-cta">{L(...s.cta)} <ArrowRight size={15} aria-hidden className="gd-flip" /></Link>
                {step < STEPS.length - 1 && <button type="button" className="gd-next" onClick={() => setStep(step + 1)}>{L("Next step", "الخطوة التالية")}</button>}
              </div>
            </div>
          </div>
        </Section>

        <Section id="words" title={L("Words used", "المصطلحات")}>
          <div className="gd-words">
            <div className="gd-card"><b>{L("Location ID", "رمز الموقع")}</b><p>{L("LOC-0001: one code for each field, used by the map, alerts, work and the advisor.", "LOC-0001: رمز واحد لكل حقل، تستخدمه الخريطة والتنبيهات والأعمال والمستشار.")}</p></div>
            <div className="gd-card"><b>{L("Clear image", "صورة صافية")}</b><p>{L("A date when clouds cover little of the field; cloudy parts are drawn grey.", "تاريخ تغطي فيه الغيوم جزءاً صغيراً من الحقل؛ الأجزاء الغائمة تُرسم بالرمادي.")}</p></div>
            <div className="gd-card"><b>{L("Irrigation line", "حد الري")}</b><p>{L("The soil water level below which the crop starts to suffer.", "مستوى ماء التربة الذي يبدأ المحصول تحته بالمعاناة.")}</p></div>
            <div className="gd-card"><b>{L("Hectares per class", "الهكتارات لكل فئة")}</b><p>{L("Tap colours in a legend: the map shows only those parts and adds up their area.", "اضغط على ألوان في مفتاح الألوان: تعرض الخريطة تلك الأجزاء فقط وتجمع مساحتها.")}</p></div>
          </div>
          <p className="gd-muted gd-foot"><MessagesSquare size={14} aria-hidden /> {L("Still unsure? Ask the advisor about any colour on your map.", "ما زلت غير متأكد؟ اسأل المستشار عن أي لون على خريطتك.")}</p>
        </Section>
      </main>
    </div>
  );
}

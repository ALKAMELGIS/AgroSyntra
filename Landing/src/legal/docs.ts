/**
 * The legal pages of the public site: privacy, terms and cookies, in English and Arabic.
 *
 * DRAFT. Written from what the product actually does (what it stores, which services it sends data to), not reviewed
 * by a lawyer. Everything in [BRACKETS] must be filled in, and the whole text checked against the law of the country
 * the company is registered in, before launch. Set REVIEWED to true once that is done: the draft notice then disappears.
 */
export const REVIEWED = false;

export type Lang = "en" | "ar";
export type Section = { h: string; p?: string[]; li?: string[] };
export type Doc = { title: string; updated: string; intro: string; sections: Section[] };
export type DocId = "privacy" | "terms" | "cookies";

const CO_EN = "[COMPANY LEGAL NAME]", CO_AR = "[الاسم القانوني للشركة]";
const MAIL = "[CONTACT EMAIL]";
const DATE_EN = "[EFFECTIVE DATE]", DATE_AR = "[تاريخ السريان]";

export const DOCS: Record<DocId, Record<Lang, Doc>> = {
  privacy: {
    en: {
      title: "Privacy policy", updated: DATE_EN,
      intro: `This policy explains what ${CO_EN} ("AgroSyntra", "we") collects when you use the AgroSyntra website, web app and mobile apps, why, who else receives it, and the choices you have.`,
      sections: [
        { h: "Who we are", p: [`${CO_EN}, [REGISTERED ADDRESS], is responsible for your personal data. Contact: ${MAIL}.`] },
        { h: "What we collect", li: [
          "Account: your name, email address, password (stored only as a one-way hash), your organisation's name, and your role in it.",
          "Farm data you add: field boundaries, farms, seasons and crops, operations, notes and photos, soil samples, yield and machine files, sensor readings and anything else you upload.",
          "Data we produce for you: satellite index maps and statistics, zones, prescriptions, reports, alerts and advisor answers.",
          "Billing: your plan, invoices and payment status. Card details are entered on Stripe's page and never reach our servers.",
          "Technical: sign-in times, IP address and device/browser type in our security logs, and error reports when something breaks.",
          "Location: only when you ask the mobile app to use it (for example to find your position in a field).",
        ] },
        { h: "Why we use it", li: [
          "To provide the service you signed up for: show your fields, analyse satellite images, run the features of your plan (performance of a contract).",
          "To bill you and keep accounting records (legal obligation).",
          "To keep the service secure, prevent abuse and fix errors (legitimate interest).",
          "To send the emails the service needs: confirming your address, password resets, invoices and the alerts you switch on. We do not send marketing email without your consent.",
        ] },
        { h: "Who else receives data", p: ["We use these providers only to run the service. Each receives only what it needs:"], li: [
          "Stripe: payment processing (your email and the amount; card details are entered on Stripe).",
          "Sentinel Hub / Copernicus Data Space Ecosystem and Element 84 Earth Search (on Amazon Web Services): satellite imagery; they receive the area of a field, not who owns it. Sharper 2.5 m / 5 m images are made on our own servers; no other company receives them.",
          "Weather providers (OpenWeather, Open-Meteo): forecasts and history for a field's coordinates.",
          "Map tile providers (Esri, Mapbox): the map tiles your browser loads; they see your IP address and the area viewed.",
          "Anthropic: when the AI advisor is used, the question and the field facts needed to answer it are sent to Anthropic's API. They are not used to train models under Anthropic's commercial terms.",
          "Google (Gemini API): when the platform runs the AI advisor on Gemini, the same question and field facts are sent to Google's Gemini API instead, under Google's paid-service terms; the AI provider in use is the one the platform has set, with the other as a backup.",
          "WhatsApp (Meta or Twilio, the one the platform uses): only if you link a WhatsApp number, to deliver the alerts and the weather brief you switched on; they receive your number and the message.",
          "Services you connect yourself (John Deere Operations Center, Trimble, METOS FieldClimate): when you connect an account, we exchange with it the fields, machine records or sensor readings you allow; you can disconnect at any time.",
          "Soil maps (OpenLandMap): a field's coordinates, to read public soil layers.",
          "Error reporting (Sentry, if the platform switches it on): technical details of a failure, which may include your user id and the page you were on.",
          "Our email provider: to deliver the service emails above.",
          "Our hosting provider: [HOSTING PROVIDER, REGION], where the database and files are stored.",
        ] },
        { h: "International transfers", p: ["Some of these providers process data outside your country. Where the law requires it, transfers are covered by the provider's standard contractual safeguards."] },
        { h: "How long we keep it", li: [
          "Account and farm data: for as long as your organisation's account is open. After closure we delete it within [30] days, except backups, which are overwritten within [35] days.",
          "Invoices: as long as tax law requires ([number] years).",
          "Security logs: [90] days.",
        ] },
        { h: "Your rights", p: [`You can ask to see, correct, export or delete your personal data, object to or restrict its use, and withdraw consent you gave. Write to ${MAIL}; we answer within [30] days. You can also complain to your data-protection authority.`, "Farm data belongs to your organisation. Its owner can export it from the app (fields as GeoJSON, KML or Shapefile; reports as PDF) and ask us to delete the organisation.", "You can delete your account yourself at any time: in the app, Settings ▸ Security ▸ Delete account. Farms where you are the only member are deleted with all their data and files; in shared farms only your access ends."] },
        { h: "Security", p: ["Connections are encrypted (HTTPS), passwords are hashed, each organisation sees only its own data, and access inside an organisation follows the roles its owner sets."] },
        { h: "Children", p: ["The service is for businesses and is not meant for children under 16."] },
        { h: "Changes", p: ["When we change this policy we update the date above, and tell account owners by email when the change is significant."] },
      ],
    },
    ar: {
      title: "سياسة الخصوصية", updated: DATE_AR,
      intro: `توضح هذه السياسة ما تجمعه ${CO_AR} ("أجروسينترا"، "نحن") عند استخدامك موقع أجروسينترا وتطبيق الويب وتطبيقات الجوال، ولماذا، ومن يتلقاه غيرنا، والخيارات المتاحة لك.`,
      sections: [
        { h: "من نحن", p: [`${CO_AR}، [العنوان المسجل]، هي المسؤولة عن بياناتك الشخصية. للتواصل: ${MAIL}.`] },
        { h: "ما الذي نجمعه", li: [
          "الحساب: اسمك وبريدك الإلكتروني وكلمة المرور (تُحفظ مُشفّرة باتجاه واحد فقط) واسم منظمتك ودورك فيها.",
          "بيانات المزرعة التي تضيفها: حدود الحقول والمزارع والمواسم والمحاصيل والعمليات والملاحظات والصور وعينات التربة وملفات الإنتاج والمعدات وقراءات الحساسات وأي ملف ترفعه.",
          "ما ننتجه لك: خرائط المؤشرات وإحصاءاتها والمناطق والوصفات والتقارير والتنبيهات وإجابات المستشار.",
          "الفوترة: باقتك وفواتيرك وحالة الدفع. بيانات البطاقة تُدخل في صفحة Stripe ولا تصل إلى خوادمنا.",
          "بيانات تقنية: أوقات الدخول وعنوان IP ونوع الجهاز والمتصفح في سجلات الأمان، وتقارير الأخطاء عند حدوث خلل.",
          "الموقع: فقط عندما تطلب من تطبيق الجوال استخدامه (مثلاً لتحديد مكانك داخل الحقل).",
        ] },
        { h: "لماذا نستخدمها", li: [
          "لتقديم الخدمة التي اشتركت فيها: عرض حقولك وتحليل صور الأقمار الصناعية وتشغيل مزايا باقتك (تنفيذ العقد).",
          "لإصدار الفواتير وحفظ السجلات المحاسبية (التزام قانوني).",
          "لحماية الخدمة ومنع إساءة الاستخدام وإصلاح الأخطاء (مصلحة مشروعة).",
          "لإرسال الرسائل التي تحتاجها الخدمة: تأكيد البريد واستعادة كلمة المرور والفواتير والتنبيهات التي تفعّلها. لا نرسل رسائل تسويقية دون موافقتك.",
        ] },
        { h: "من يتلقى البيانات غيرنا", p: ["نستخدم هؤلاء المزوّدين لتشغيل الخدمة فقط، ويتلقى كل منهم ما يحتاجه فقط:"], li: [
          "Stripe: معالجة الدفع (بريدك والمبلغ؛ بيانات البطاقة تُدخل لدى Stripe).",
          "Sentinel Hub / منظومة Copernicus Data Space وElement 84 Earth Search (على خدمات Amazon Web Services): صور الأقمار الصناعية؛ يتلقون منطقة الحقل لا هوية مالكه. الصور الأوضح بدقة 2.5 م و5 م تُصنع على خوادمنا، ولا تتلقاها أي شركة أخرى.",
          "مزوّدو الطقس (OpenWeather وOpen-Meteo): التوقعات والسجل لإحداثيات الحقل.",
          "مزوّدو الخرائط (Esri وMapbox): مربعات الخريطة التي يحمّلها متصفحك؛ يرون عنوان IP والمنطقة المعروضة.",
          "Anthropic: عند استخدام المستشار الذكي يُرسل السؤال ومعلومات الحقل اللازمة للإجابة إلى واجهة Anthropic، ولا تُستخدم لتدريب النماذج وفق شروطها التجارية.",
          "Google (واجهة Gemini): عندما تُشغّل المنصة المستشار الذكي على Gemini يُرسل نفس السؤال ومعلومات الحقل إلى واجهة Gemini من Google بدلاً من ذلك، وفق شروط Google للخدمة المدفوعة؛ ويُستخدم المزوّد الذي تضبطه المنصة، والآخر احتياطي.",
          "واتساب (Meta أو Twilio، حسب ما تستخدمه المنصة): فقط إن ربطت رقم واتساب، لإيصال التنبيهات وملخص الطقس الذي فعّلته؛ يتلقون رقمك والرسالة.",
          "الخدمات التي تربطها بنفسك (John Deere Operations Center وTrimble وMETOS FieldClimate): عند ربط حساب نتبادل معه الحقول أو سجلات الآلات أو قراءات المجسات التي تسمح بها، ويمكنك إلغاء الربط في أي وقت.",
          "خرائط التربة (OpenLandMap): إحداثيات الحقل لقراءة طبقات التربة العامة.",
          "تقارير الأعطال (Sentry، إن فعّلتها المنصة): تفاصيل تقنية عن العطل، قد تشمل معرّف المستخدم والصفحة التي كنت فيها.",
          "مزوّد البريد لدينا: لإيصال رسائل الخدمة المذكورة أعلاه.",
          "مزوّد الاستضافة: [مزوّد الاستضافة، المنطقة]، حيث تُحفظ قاعدة البيانات والملفات.",
        ] },
        { h: "النقل خارج الدولة", p: ["يعالج بعض هؤلاء المزوّدين البيانات خارج دولتك. حيث يشترط القانون ذلك، يغطي النقلَ الضماناتُ التعاقدية القياسية لدى المزوّد."] },
        { h: "مدة الاحتفاظ", li: [
          "بيانات الحساب والمزرعة: ما دام حساب منظمتك مفتوحاً. بعد الإغلاق نحذفها خلال [30] يوماً، أما النسخ الاحتياطية فتُستبدل خلال [35] يوماً.",
          "الفواتير: المدة التي يفرضها قانون الضرائب ([عدد] سنوات).",
          "سجلات الأمان: [90] يوماً.",
        ] },
        { h: "حقوقك", p: [`يحق لك طلب الاطلاع على بياناتك الشخصية أو تصحيحها أو تصديرها أو حذفها، والاعتراض على استخدامها أو تقييده، وسحب موافقة سبق أن أعطيتها. راسلنا على ${MAIL} ونرد خلال [30] يوماً. ويحق لك أيضاً تقديم شكوى إلى جهة حماية البيانات في بلدك.`, "بيانات المزرعة ملك لمنظمتك. يستطيع مالكها تصديرها من التطبيق (الحقول بصيغ GeoJSON وKML وShapefile، والتقارير بصيغة PDF) وطلب حذف المنظمة.", "يمكنك حذف حسابك بنفسك في أي وقت: في التطبيق، الإعدادات ◂ الأمان ◂ حذف الحساب. المزارع التي أنت عضوها الوحيد تُحذف مع كل بياناتها وملفاتها، وفي المزارع المشتركة ينتهي وصولك فقط."] },
        { h: "الأمان", p: ["الاتصالات مشفّرة (HTTPS)، وكلمات المرور مُشفّرة، وكل منظمة ترى بياناتها فقط، والصلاحيات داخل المنظمة تتبع الأدوار التي يحددها مالكها."] },
        { h: "الأطفال", p: ["الخدمة موجهة للأعمال وليست مخصصة لمن هم دون 16 عاماً."] },
        { h: "التعديلات", p: ["عند تعديل هذه السياسة نحدّث التاريخ أعلاه، ونُبلغ مالكي الحسابات بالبريد عندما يكون التعديل جوهرياً."] },
      ],
    },
  },
  terms: {
    en: {
      title: "Terms of service", updated: DATE_EN,
      intro: `These terms are an agreement between ${CO_EN} and the organisation that opens an AgroSyntra account ("you"). By creating an account or using the service you accept them on behalf of your organisation.`,
      sections: [
        { h: "The service", p: ["AgroSyntra is a precision-agriculture platform: field mapping, satellite monitoring, analysis, prescriptions, reports and an advisor, on the web and on mobile. Features depend on your plan."] },
        { h: "Your account", li: [
          "Give accurate details and keep your password secret. You are responsible for what is done with your account and by the members you invite.",
          "The organisation's owner manages members, roles, billing and the organisation's data.",
        ] },
        { h: "Plans, credits and payment", li: [
          "Prices and what each plan includes are shown on the pricing page and in the app. Paid plans renew automatically each month or year until cancelled.",
          "Some analyses use credits. Credits added with your plan stay in your balance while the account is open.",
          "If a payment fails, the account is past due; after 7 days of grace it moves to the Free plan. Your data is kept.",
          "Fees are non-refundable except where the law requires otherwise or we say so in writing. Prices exclude taxes unless stated.",
        ] },
        { h: "Your data", p: ["You keep all rights to the data you upload and to the reports produced for you. You give us the permission needed to store and process it to run the service for you. We do not sell your data or use it for anything else without your consent. You can export it at any time."] },
        { h: "Acceptable use", li: [
          "Do not break the law, infringe others' rights, upload malware, probe or overload the service, or try to reach other organisations' data.",
          "Do not resell or copy the service, or scrape it, without our written permission.",
        ] },
        { h: "Agronomic information", p: ["Satellite indices, maps, zones, prescriptions, forecasts and advisor answers are estimates to support your decisions. They can be wrong (clouds, sensor limits, missing data). Check them in the field and follow product labels and local regulations. You remain responsible for decisions on your farm."] },
        { h: "Third-party data", p: ["Imagery contains modified Copernicus Sentinel data. Maps, weather and other data come from third parties under their own terms and may change or stop."] },
        { h: "Availability", p: ["We aim for the service to be available at all times but do not guarantee it will be uninterrupted. We may change features; we will tell you in advance of changes that reduce what your paid plan includes."] },
        { h: "Liability", p: ["To the extent the law allows, the service is provided \"as is\"; we are not liable for indirect or consequential loss, including lost crops, yield or profit; and our total liability is limited to the fees you paid in the 12 months before the claim. Nothing limits liability that cannot be limited by law."] },
        { h: "Ending the agreement", p: ["You can cancel your plan or close the organisation at any time. We may suspend or close an account that seriously breaks these terms, after notice where possible. After closure you have [30] days to export your data."] },
        { h: "Law and disputes", p: ["These terms are governed by [GOVERNING LAW]. Disputes go to [COURTS / ARBITRATION]."] },
        { h: "Contact", p: [`${CO_EN}, [REGISTERED ADDRESS] · ${MAIL}`] },
      ],
    },
    ar: {
      title: "شروط الخدمة", updated: DATE_AR,
      intro: `هذه الشروط اتفاق بين ${CO_AR} والمنظمة التي تفتح حساباً في أجروسينترا ("أنت"). بإنشاء الحساب أو استخدام الخدمة فإنك تقبلها نيابةً عن منظمتك.`,
      sections: [
        { h: "الخدمة", p: ["أجروسينترا منصة للزراعة الدقيقة: رسم الحقول ومراقبتها بالأقمار الصناعية والتحليل والوصفات والتقارير والمستشار، على الويب والجوال. تختلف المزايا حسب الباقة."] },
        { h: "حسابك", li: [
          "قدّم بيانات صحيحة واحفظ كلمة المرور سراً. أنت مسؤول عمّا يُفعل بحسابك وبواسطة الأعضاء الذين تدعوهم.",
          "مالك المنظمة يدير الأعضاء والأدوار والفوترة وبيانات المنظمة.",
        ] },
        { h: "الباقات والرصيد والدفع", li: [
          "الأسعار وما تتضمنه كل باقة معروضة في صفحة الأسعار وفي التطبيق. الباقات المدفوعة تتجدد تلقائياً كل شهر أو سنة حتى إلغائها.",
          "بعض التحليلات تستهلك رصيداً. الرصيد المضاف مع باقتك يبقى في حسابك ما دام الحساب مفتوحاً.",
          "إذا فشل الدفع يصبح الحساب متأخراً، وبعد مهلة 7 أيام ينتقل إلى الباقة المجانية. بياناتك تبقى محفوظة.",
          "الرسوم غير قابلة للاسترداد إلا حيث يفرض القانون غير ذلك أو نوافق كتابياً. الأسعار لا تشمل الضرائب ما لم يُذكر.",
        ] },
        { h: "بياناتك", p: ["تبقى لك كل الحقوق في البيانات التي ترفعها وفي التقارير المنتجة لك. وتمنحنا الإذن اللازم لحفظها ومعالجتها لتشغيل الخدمة لك. لا نبيع بياناتك ولا نستخدمها لغير ذلك دون موافقتك. يمكنك تصديرها في أي وقت."] },
        { h: "الاستخدام المقبول", li: [
          "لا تخالف القانون، ولا تعتدِ على حقوق الآخرين، ولا ترفع برمجيات ضارة، ولا تحاول اختراق الخدمة أو إثقالها أو الوصول إلى بيانات منظمات أخرى.",
          "لا تُعِد بيع الخدمة أو نسخها أو استخراج محتواها آلياً دون إذن كتابي منا.",
        ] },
        { h: "المعلومات الزراعية", p: ["المؤشرات والخرائط والمناطق والوصفات والتوقعات وإجابات المستشار تقديرات لدعم قراراتك، وقد تخطئ (الغيوم، حدود المستشعرات، نقص البيانات). تحقق منها في الحقل والتزم بتعليمات المنتجات والأنظمة المحلية. تبقى أنت المسؤول عن قرارات مزرعتك."] },
        { h: "بيانات الغير", p: ["الصور تحتوي على بيانات Copernicus Sentinel معدّلة. الخرائط والطقس وغيرها من مزوّدين آخرين وفق شروطهم، وقد تتغير أو تتوقف."] },
        { h: "التوفر", p: ["نسعى لإتاحة الخدمة دائماً دون أن نضمن عدم انقطاعها. قد نغيّر المزايا، وسنُبلغك مسبقاً بأي تغيير ينقص ما تتضمنه باقتك المدفوعة."] },
        { h: "المسؤولية", p: ["في الحدود التي يسمح بها القانون، تُقدَّم الخدمة \"كما هي\"، ولا نتحمل الخسائر غير المباشرة أو التبعية ومنها خسارة المحصول أو الإنتاج أو الربح، وتقتصر مسؤوليتنا الإجمالية على الرسوم التي دفعتها خلال الأشهر الاثني عشر السابقة للمطالبة. لا شيء هنا يحدّ من مسؤولية لا يجوز قانوناً الحدّ منها."] },
        { h: "إنهاء الاتفاق", p: ["يمكنك إلغاء باقتك أو إغلاق المنظمة في أي وقت. وقد نعلّق أو نغلق حساباً يخالف هذه الشروط مخالفة جسيمة، بعد إشعار حيث أمكن. بعد الإغلاق لديك [30] يوماً لتصدير بياناتك."] },
        { h: "القانون والنزاعات", p: ["تخضع هذه الشروط لـ [القانون الحاكم]، وتُحال النزاعات إلى [المحاكم / التحكيم]."] },
        { h: "التواصل", p: [`${CO_AR}، [العنوان المسجل] · ${MAIL}`] },
      ],
    },
  },
  cookies: {
    en: {
      title: "Cookies and local storage", updated: DATE_EN,
      intro: "AgroSyntra uses no advertising or tracking cookies and no third-party analytics. It keeps only what it needs to work in your browser's local storage.",
      sections: [
        { h: "What is stored", li: [
          "Your sign-in session, so you stay signed in (removed when you sign out).",
          "Preferences: language, light or dark theme, map and panel settings, the last satellite date and period you chose.",
        ] },
        { h: "Third parties", p: ["Map tiles and payment pages are loaded from their providers (Esri, Mapbox, Stripe), which may set their own strictly necessary cookies under their own policies."] },
        { h: "Your choice", p: ["Because these are strictly necessary for the service, no consent banner is shown. You can clear them in your browser at any time; you will be signed out and your preferences reset."] },
      ],
    },
    ar: {
      title: "ملفات تعريف الارتباط والتخزين المحلي", updated: DATE_AR,
      intro: "لا تستخدم أجروسينترا ملفات تعريف ارتباط إعلانية أو للتتبع، ولا أدوات تحليل من أطراف أخرى. تحتفظ فقط بما تحتاجه للعمل في التخزين المحلي لمتصفحك.",
      sections: [
        { h: "ما الذي يُحفظ", li: [
          "جلسة الدخول، لتبقى مسجلاً (تُحذف عند تسجيل الخروج).",
          "التفضيلات: اللغة، والوضع الفاتح أو الداكن، وإعدادات الخريطة واللوحات، وآخر تاريخ صورة وفترة اخترتهما.",
        ] },
        { h: "الأطراف الأخرى", p: ["مربعات الخريطة وصفحات الدفع تُحمّل من مزوّديها (Esri وMapbox وStripe)، وقد يضعون ملفات ضرورية خاصة بهم وفق سياساتهم."] },
        { h: "خيارك", p: ["لأن هذه ضرورية لعمل الخدمة لا تظهر نافذة طلب موافقة. يمكنك مسحها من متصفحك في أي وقت، فيُسجَّل خروجك وتعود التفضيلات للوضع الافتراضي."] },
      ],
    },
  },
};

export const LEGAL_LINKS: Record<Lang, [DocId, string][]> = {
  en: [["privacy", "Privacy"], ["terms", "Terms"], ["cookies", "Cookies"]],
  ar: [["privacy", "الخصوصية"], ["terms", "الشروط"], ["cookies", "ملفات الارتباط"]],
};

/**
 * The legal pages of the public site: privacy, terms and cookies, in English and Arabic.
 *
 * Written from what the product actually does (what it stores, which services it sends data to) and reviewed against
 * the UAE Personal Data Protection Law (Federal Decree-Law 45/2021), the Saudi PDPL, the GDPR principles, Apple App
 * Store guideline 5.1.1 and Google Play's account-deletion and Data safety rules. Not a lawyer's sign-off: everything
 * in [BRACKETS] must be filled in, and a lawyer licensed where the company is registered should approve the text
 * before launch. Set REVIEWED to true once that is done: the draft notice then disappears.
 *
 * When the product starts sending data somewhere new (a provider, a country), the list under "Who else receives
 * data" changes in the same commit.
 */
export const REVIEWED = false;

export type Lang = "en" | "ar";
export type Section = { h: string; id?: string; p?: string[]; li?: string[] };
export type Doc = { title: string; updated: string; intro: string; sections: Section[] };
export type DocId = "privacy" | "terms" | "cookies";

const CO_EN = "[COMPANY LEGAL NAME]", CO_AR = "[الاسم القانوني للشركة]";
const ADDR_EN = "[REGISTERED ADDRESS, TRADE LICENCE NO.]", ADDR_AR = "[العنوان المسجل ورقم الرخصة التجارية]";
const MAIL = "[PRIVACY EMAIL]";
const DATE_EN = "[EFFECTIVE DATE]", DATE_AR = "[تاريخ السريان]";

export const DOCS: Record<DocId, Record<Lang, Doc>> = {
  privacy: {
    en: {
      title: "Privacy policy", updated: DATE_EN,
      intro: `This policy explains what personal data ${CO_EN} ("AgroSyntra", "we") handles when you use the AgroSyntra website, web app and mobile apps, why, who else receives it, how long we keep it, and your rights.`,
      sections: [
        { h: "Who we are and our role", p: [
          `${CO_EN}, ${ADDR_EN}. Privacy contact: ${MAIL}.`,
          "AgroSyntra is used by businesses. For the data of your account (name, email, sign-in) and for billing, we decide how it is used: we are the controller. For the farm data your organisation puts in the service, and for the personal data of the people your organisation invites, your organisation decides what is collected and why, and we process it on its instructions to run the service. On request we sign a data processing agreement with your organisation.",
        ] },
        { h: "What we collect", li: [
          "Account: your name, email address, password (stored only as a one-way hash), your organisation's name, your role in it, and your language and time zone.",
          "Contact for alerts: a WhatsApp number, only if you add one, and the alert and brief settings you choose.",
          "Farm data you add: field boundaries, farms, seasons and crops, operations, notes and photos (with the position where they were taken, when you allow it), soil samples, yield and machine files, sensor readings, and anything else you upload.",
          "Data we produce for you: satellite index maps and statistics, sharper AI-enhanced images, zones, prescriptions, reports, alerts, the advisor's answers, and the facts you ask the advisor to remember.",
          "Connected services: when you connect John Deere, Trimble or METOS FieldClimate, the access tokens they give us (stored encrypted) and the records you allow us to read.",
          "Billing: your plan, credits, invoices and payment status. Card details are entered on Stripe's page and never reach our servers.",
          "Technical: sign-in times, IP address and device and browser type in our security and audit logs, and error reports when something breaks.",
          "Location: only when you ask the app to use it (for example to find your position in a field), and never in the background.",
          "Photos of plants are checked by a model on your own device; the photo is sent to us only when you save the finding to the field.",
        ] },
        { h: "Why we use it, and on what basis", li: [
          "To provide the service you or your organisation signed up for: show your fields, analyse satellite images, run the features of your plan, deliver the alerts you switch on (performance of a contract).",
          "To bill, keep accounting records and answer lawful requests from authorities (legal obligation).",
          "To keep the service secure, prevent abuse and fraud, and fix errors (legitimate interest).",
          "To send you WhatsApp messages and, if you agree, news about AgroSyntra (consent, which you can withdraw at any time in Settings ▸ Notifications).",
          "We do not sell personal data, we do not use it for advertising, and we do not use your farm data to train AI models.",
        ] },
        { h: "The AI advisor and automated results", p: [
          "The advisor answers with the help of a large language model; satellite maps, zones, prescriptions and the sharper 2.5 m and 5 m images are produced by algorithms and machine-learning models. These results are suggestions for a person to check, not decisions: nothing we produce changes your rights, your account or what you pay without a person choosing it. AI answers and enhanced images can be wrong; the app marks them as AI-enhanced or estimated.",
        ] },
        { h: "Who else receives data", p: ["We use these providers only to run the service, under contracts that bind them to protect the data and use it only for us. Each receives only what it needs:"], li: [
          "Hosting: [HOSTING PROVIDER, COUNTRY], where the database and files are stored.",
          "Stripe (payments): your email and the amount; card details are entered on Stripe.",
          "Satellite imagery: Sentinel Hub / Copernicus Data Space Ecosystem (EU) and Element 84 Earth Search on Amazon Web Services (USA) receive the area of a field, not who owns it. The sharper 2.5 m and 5 m images are made on our own servers.",
          "Weather (Open-Meteo, OpenWeather) and soil maps (OpenLandMap): a field's coordinates.",
          "Map tiles (Esri, Mapbox): the tiles your device loads; they see your IP address and the area viewed.",
          "AI advisor (Anthropic or Google Gemini, the one the platform uses, with the other as a backup; USA): the question and the field facts needed to answer it. Under their commercial terms they do not use it to train their models.",
          "WhatsApp (Meta or Twilio): only if you add a number; your number and the message.",
          "Services you connect yourself (John Deere Operations Center, Trimble, METOS FieldClimate): the fields, machine records or sensor readings you allow; you can disconnect at any time, and their own policies apply on their side.",
          "Error reporting (Sentry, if switched on): technical details of a failure, which may include your user id and the page you were on.",
          "Email delivery: [EMAIL PROVIDER], to send the service emails.",
          "Authorities, when the law requires it, and a buyer of the business, under the same promises as this policy.",
        ] },
        { h: "International transfers", p: ["Some of these providers process data outside your country (in particular the EU and the USA). We transfer data only where the law of your country allows it: to countries it recognises as protecting data adequately, or under contractual safeguards such as the providers' standard contractual clauses. You can ask us for a copy of the safeguard that applies."] },
        { h: "How long we keep it", li: [
          "Account and farm data: while the organisation's account is open. After an account or organisation is deleted, it is removed from the live service at once and from backups within [35] days.",
          "Advisor conversations and remembered facts: while the organisation's account is open, or until you delete them.",
          "Invoices and payment records: as long as tax and commercial law requires ([5] years in the UAE).",
          "Security and audit logs: [12] months.",
        ] },
        { h: "Your rights", p: [
          `Depending on the law of your country (for example the UAE and Saudi personal data protection laws, or the GDPR), you can ask to access, correct, complete, export or delete your personal data, to restrict or object to its use, and to withdraw a consent you gave. Write to ${MAIL} from the address of your account; we may ask you to confirm who you are. We answer within [30] days. If your request concerns your organisation's farm data, we pass it to your organisation, which decides. You can also complain to the data-protection authority of your country.`,
          "Farm data belongs to your organisation. Its owner can export it from the app (fields as GeoJSON, KML or Shapefile; reports as PDF) at any time.",
        ] },
        { h: "Deleting your account", id: "delete-account", p: [
          "In the app: Settings ▸ Account ▸ Delete account. You confirm with your email address and password, and the account is closed at once.",
          `Without the app: write to ${MAIL} from the address of your account and ask for it to be deleted; we confirm within [7] days.`,
          "What is deleted: your account, and every organisation where you are the only member with all its fields, imagery, records and files. In organisations shared with others, only your access ends; their data stays with them (an organisation's only owner hands it over first). Kept: invoices for as long as the law requires, and security logs for their period above. Backups are overwritten within [35] days. Paid plans end with the organisation; nothing more is charged.",
        ] },
        { h: "Security", p: ["Connections are encrypted (HTTPS), passwords are hashed, tokens for connected services are encrypted, each organisation sees only its own data, and access inside an organisation follows the roles its owner sets. If a breach puts your data at risk, we tell you and the authorities as the law requires."] },
        { h: "Children", p: ["The service is for businesses and for adults who can enter contracts. It is not meant for children, and we do not knowingly collect data about them."] },
        { h: "Changes", p: ["When we change this policy we update the date above. If a change is significant, we tell account owners by email or in the app at least [30] days before it takes effect."] },
      ],
    },
    ar: {
      title: "سياسة الخصوصية", updated: DATE_AR,
      intro: `توضح هذه السياسة البيانات الشخصية التي تتعامل معها ${CO_AR} ("أجروسينترا"، "نحن") عند استخدامك موقع أجروسينترا وتطبيق الويب وتطبيقات الجوال، ولماذا، ومن يتلقاها غيرنا، ومدة الاحتفاظ بها، وحقوقك.`,
      sections: [
        { h: "من نحن ودورنا", p: [
          `${CO_AR}، ${ADDR_AR}. للتواصل في شؤون الخصوصية: ${MAIL}.`,
          "تستخدم الأعمال أجروسينترا. في بيانات حسابك (الاسم والبريد وتسجيل الدخول) والفوترة نحن من يحدد طريقة استخدامها، أي أننا «المتحكم». أما بيانات المزرعة التي تُدخلها منظمتك في الخدمة، والبيانات الشخصية للأشخاص الذين تدعوهم، فمنظمتك هي التي تحدد ما يُجمع ولماذا، ونحن نعالجها وفق تعليماتها لتشغيل الخدمة. ونوقّع عند الطلب اتفاقية معالجة بيانات مع منظمتك.",
        ] },
        { h: "ما الذي نجمعه", li: [
          "الحساب: اسمك وبريدك الإلكتروني وكلمة المرور (تُحفظ مُشفّرة باتجاه واحد فقط) واسم منظمتك ودورك فيها ولغتك ومنطقتك الزمنية.",
          "التواصل للتنبيهات: رقم واتساب، فقط إن أضفته، وإعدادات التنبيهات والملخص التي تختارها.",
          "بيانات المزرعة التي تضيفها: حدود الحقول والمزارع والمواسم والمحاصيل والعمليات والملاحظات والصور (مع مكان التقاطها إن سمحت بذلك) وعينات التربة وملفات الإنتاج والآلات وقراءات المجسات وأي ملف ترفعه.",
          "ما ننتجه لك: خرائط المؤشرات وإحصاءاتها والصور الأوضح المحسّنة بالذكاء الاصطناعي والمناطق والوصفات والتقارير والتنبيهات وإجابات المستشار والمعلومات التي تطلب من المستشار تذكّرها.",
          "الخدمات المربوطة: عند ربط John Deere أو Trimble أو METOS FieldClimate، رموز الوصول التي تمنحنا إياها (تُحفظ مشفّرة) والسجلات التي تسمح لنا بقراءتها.",
          "الفوترة: باقتك ورصيدك وفواتيرك وحالة الدفع. بيانات البطاقة تُدخل في صفحة Stripe ولا تصل إلى خوادمنا.",
          "بيانات تقنية: أوقات الدخول وعنوان IP ونوع الجهاز والمتصفح في سجلات الأمان والتدقيق، وتقارير الأخطاء عند حدوث خلل.",
          "الموقع الجغرافي: فقط عندما تطلب من التطبيق استخدامه (مثلاً لتحديد مكانك داخل الحقل)، ولا يُستخدم أبداً في الخلفية.",
          "صور النباتات يفحصها نموذج على جهازك أنت؛ ولا تصلنا الصورة إلا عند حفظ النتيجة في الحقل.",
        ] },
        { h: "لماذا نستخدمها وعلى أي أساس", li: [
          "لتقديم الخدمة التي اشتركت فيها أنت أو منظمتك: عرض حقولك وتحليل صور الأقمار الصناعية وتشغيل مزايا باقتك وإيصال التنبيهات التي تفعّلها (تنفيذ العقد).",
          "لإصدار الفواتير وحفظ السجلات المحاسبية والرد على الطلبات النظامية من الجهات الرسمية (التزام قانوني).",
          "لحماية الخدمة ومنع إساءة الاستخدام والاحتيال وإصلاح الأخطاء (مصلحة مشروعة).",
          "لإرسال رسائل واتساب، وأخبار أجروسينترا إن وافقت على ذلك (الموافقة، ويمكنك سحبها في أي وقت من الإعدادات ◂ الإشعارات).",
          "لا نبيع البيانات الشخصية، ولا نستخدمها للإعلانات، ولا نستخدم بيانات مزرعتك لتدريب نماذج الذكاء الاصطناعي.",
        ] },
        { h: "المستشار الذكي والنتائج الآلية", p: [
          "يجيب المستشار بمساعدة نموذج لغوي كبير، والخرائط والمناطق والوصفات والصور الأوضح بدقة 2.5 م و5 م تُنتجها خوارزميات ونماذج تعلّم آلي. هذه النتائج اقتراحات يراجعها إنسان، وليست قرارات: لا يغيّر شيءٌ ننتجه حقوقك أو حسابك أو ما تدفعه دون أن يختار ذلك شخص. قد تخطئ إجابات الذكاء الاصطناعي والصور المحسّنة، ويشير التطبيق إليها بأنها محسّنة أو تقديرية.",
        ] },
        { h: "من يتلقى البيانات غيرنا", p: ["نستخدم هؤلاء المزوّدين لتشغيل الخدمة فقط، بعقود تُلزمهم بحماية البيانات وعدم استخدامها إلا لصالحنا، ويتلقى كل منهم ما يحتاجه فقط:"], li: [
          "الاستضافة: [مزوّد الاستضافة، الدولة]، حيث تُحفظ قاعدة البيانات والملفات.",
          "Stripe (الدفع): بريدك والمبلغ؛ بيانات البطاقة تُدخل لدى Stripe.",
          "صور الأقمار الصناعية: Sentinel Hub / منظومة Copernicus Data Space (الاتحاد الأوروبي) وElement 84 Earth Search على خدمات Amazon Web Services (الولايات المتحدة) يتلقون منطقة الحقل لا هوية مالكه. الصور الأوضح بدقة 2.5 م و5 م تُصنع على خوادمنا.",
          "الطقس (Open-Meteo وOpenWeather) وخرائط التربة (OpenLandMap): إحداثيات الحقل.",
          "مربعات الخرائط (Esri وMapbox): المربعات التي يحمّلها جهازك؛ يرون عنوان IP والمنطقة المعروضة.",
          "المستشار الذكي (Anthropic أو Google Gemini، حسب ما تستخدمه المنصة، والآخر احتياطي؛ الولايات المتحدة): السؤال ومعلومات الحقل اللازمة للإجابة. ووفق شروطهم التجارية لا يستخدمونها لتدريب نماذجهم.",
          "واتساب (Meta أو Twilio): فقط إن أضفت رقماً؛ رقمك والرسالة.",
          "الخدمات التي تربطها بنفسك (John Deere Operations Center وTrimble وMETOS FieldClimate): الحقول أو سجلات الآلات أو قراءات المجسات التي تسمح بها؛ يمكنك إلغاء الربط في أي وقت، وتسري سياساتهم على جانبهم.",
          "تقارير الأعطال (Sentry، إن كانت مفعّلة): تفاصيل تقنية عن العطل، قد تشمل معرّف المستخدم والصفحة التي كنت فيها.",
          "إرسال البريد: [مزوّد البريد]، لإرسال رسائل الخدمة.",
          "الجهات الرسمية عندما يفرض القانون ذلك، ومشترٍ للنشاط التجاري ملتزم بنفس تعهدات هذه السياسة.",
        ] },
        { h: "النقل خارج الدولة", p: ["يعالج بعض هؤلاء المزوّدين البيانات خارج دولتك (خصوصاً في الاتحاد الأوروبي والولايات المتحدة). لا ننقل البيانات إلا حيث يسمح قانون دولتك: إلى دول يعترف بأنها توفر حماية كافية، أو بضمانات تعاقدية مثل البنود التعاقدية القياسية لدى المزوّدين. يمكنك طلب نسخة من الضمان المطبّق."] },
        { h: "مدة الاحتفاظ", li: [
          "بيانات الحساب والمزرعة: ما دام حساب المنظمة مفتوحاً. بعد حذف الحساب أو المنظمة تُزال من الخدمة فوراً، ومن النسخ الاحتياطية خلال [35] يوماً.",
          "محادثات المستشار والمعلومات المحفوظة: ما دام حساب المنظمة مفتوحاً، أو حتى تحذفها.",
          "الفواتير وسجلات الدفع: المدة التي يفرضها قانون الضرائب والتجارة ([5] سنوات في الإمارات).",
          "سجلات الأمان والتدقيق: [12] شهراً.",
        ] },
        { h: "حقوقك", p: [
          `بحسب قانون دولتك (مثل قانونَي حماية البيانات الشخصية في الإمارات والسعودية، أو اللائحة الأوروبية GDPR)، يحق لك طلب الاطلاع على بياناتك الشخصية أو تصحيحها أو استكمالها أو تصديرها أو حذفها، وتقييد استخدامها أو الاعتراض عليه، وسحب موافقة سبق أن أعطيتها. راسلنا على ${MAIL} من عنوان بريد حسابك، وقد نطلب التحقق من هويتك. نرد خلال [30] يوماً. وإذا كان طلبك يتعلق ببيانات مزرعة منظمتك نحيله إلى منظمتك لتقرر فيه. ويحق لك أيضاً تقديم شكوى إلى جهة حماية البيانات في دولتك.`,
          "بيانات المزرعة ملك لمنظمتك، ويستطيع مالكها تصديرها من التطبيق في أي وقت (الحقول بصيغ GeoJSON وKML وShapefile، والتقارير بصيغة PDF).",
        ] },
        { h: "حذف حسابك", id: "delete-account", p: [
          "من التطبيق: الإعدادات ◂ الحساب ◂ حذف الحساب. تؤكد ببريدك الإلكتروني وكلمة المرور، فيُغلق الحساب فوراً.",
          `دون التطبيق: راسلنا على ${MAIL} من عنوان بريد حسابك واطلب حذفه، ونؤكد لك خلال [7] أيام.`,
          "ما يُحذف: حسابك، وكل منظمة أنت عضوها الوحيد مع جميع حقولها وصورها وسجلاتها وملفاتها. في المنظمات المشتركة مع آخرين ينتهي وصولك فقط وتبقى بياناتهم لهم (والمالك الوحيد لمنظمة ينقل ملكيتها أولاً). ما يُحتفظ به: الفواتير للمدة التي يفرضها القانون، وسجلات الأمان لمدتها المذكورة أعلاه. النسخ الاحتياطية تُستبدل خلال [35] يوماً. الباقة المدفوعة تنتهي مع المنظمة ولا يُخصم أي مبلغ بعد ذلك.",
        ] },
        { h: "الأمان", p: ["الاتصالات مشفّرة (HTTPS)، وكلمات المرور مُشفّرة، ورموز الخدمات المربوطة مشفّرة، وكل منظمة ترى بياناتها فقط، والصلاحيات داخل المنظمة تتبع الأدوار التي يحددها مالكها. وإذا عرّض اختراقٌ بياناتك للخطر نُبلغك ونُبلغ الجهات المختصة كما يفرض القانون."] },
        { h: "الأطفال", p: ["الخدمة موجهة للأعمال وللبالغين الذين يحق لهم إبرام العقود، وليست مخصصة للأطفال، ولا نجمع بياناتهم عن علم."] },
        { h: "التعديلات", p: ["عند تعديل هذه السياسة نحدّث التاريخ أعلاه. وإذا كان التعديل جوهرياً نُبلغ مالكي الحسابات بالبريد أو داخل التطبيق قبل سريانه بـ [30] يوماً على الأقل."] },
      ],
    },
  },
  terms: {
    en: {
      title: "Terms of service", updated: DATE_EN,
      intro: `These terms are an agreement between ${CO_EN} ("we") and the business or organisation that opens an AgroSyntra account ("you"). The person who accepts them confirms they are allowed to bind that organisation. By creating an account or using the service you accept them.`,
      sections: [
        { h: "The service", p: ["AgroSyntra is a precision-agriculture platform: field mapping, satellite monitoring, analysis, prescriptions, reports and an AI advisor, on the web and on mobile. Features depend on your plan. Features marked beta or preview may change or stop, and are provided without any commitment."] },
        { h: "Your account", li: [
          "Give accurate details and keep your password secret. You are responsible for what is done with your account and by the members you invite.",
          "The organisation's owner manages members, roles, billing and the organisation's data.",
        ] },
        { h: "Plans, credits and payment", li: [
          "Prices and what each plan includes are shown on the pricing page and in the app before you pay. Paid plans renew automatically for the same period (month or year) until cancelled; you can cancel at any time on the Billing page and the plan then ends at the close of the period already paid.",
          "Some analyses use credits; the app shows what each one costs. Credits have no cash value, cannot be transferred or exchanged, and end when the organisation is deleted. Credits bought in packs do not expire while the account is open.",
          "If a payment fails, the account is past due; after 7 days of grace it moves to the Free plan. Your data is kept.",
          "Fees are non-refundable except where the law requires otherwise or we agree in writing. Prices exclude VAT and other taxes unless stated.",
          "Purchases made through Apple's App Store or Google Play follow their payment and refund rules.",
        ] },
        { h: "Your data", p: ["You keep all rights to the data you upload and to the reports produced for you. You give us the permission needed to store, process and display it to run the service for you, and to make anonymous, aggregated statistics that do not identify you, your farms or your people. We do not sell your data and we do not use it to train AI models. You can export it at any time. Our Privacy policy, and a data processing agreement if you ask for one, explain how we protect personal data."] },
        { h: "Our platform", p: ["The software, models, designs and content of AgroSyntra, other than your data, belong to us or our licensors. We give you a non-exclusive, non-transferable right to use the service during your subscription. Suggestions you send us may be used freely to improve the service."] },
        { h: "Acceptable use", li: [
          "Do not break the law, infringe others' rights, upload malware, probe or overload the service, or try to reach other organisations' data.",
          "Do not resell, copy, reverse-engineer or scrape the service without our written permission.",
          "Upload only data you have the right to use. You are responsible to us for claims caused by data or content you upload in breach of these terms.",
        ] },
        { h: "Agronomic information and AI results", p: [
          "Satellite indices, maps, zones, prescriptions, forecasts, sharper AI-enhanced images and the advisor's answers are estimates to support your decisions. They can be wrong (clouds, sensor limits, missing data, model errors). AI-enhanced images add detail estimated by a model, not measured. Check results in the field, follow product labels and the rules of your country (in the UAE, the Ministry of Climate Change and Environment), and use a qualified agronomist for decisions that need one. You remain responsible for the decisions taken on your farm.",
        ] },
        { h: "Third-party services and data", p: ["Imagery contains modified Copernicus Sentinel data. Maps, weather, soil data and the services you connect (John Deere, Trimble, METOS FieldClimate) come from third parties under their own terms, and may change or stop; we are not responsible for them."] },
        { h: "Availability", p: ["We aim for the service to be available at all times but do not guarantee it will be uninterrupted or error-free. We may change features; we will tell you at least [30] days in advance of changes that reduce what your paid plan includes, and you may then cancel and receive a pro-rata refund of the unused period."] },
        { h: "Liability", p: ["To the extent the law allows: the service is provided \"as is\"; neither party is liable for indirect or consequential loss, including lost crops, yield, revenue or profit; and each party's total liability is limited to the fees you paid in the 12 months before the claim. These limits do not apply to fraud, wilful misconduct, your payment obligations, or any liability the law does not allow to be limited."] },
        { h: "Events beyond control", p: ["Neither party is responsible for delays or failures caused by events beyond its reasonable control, such as natural disasters, outages of satellite, cloud or telecom providers, or acts of authorities."] },
        { h: "Ending the agreement", p: ["You can cancel your plan or delete the organisation at any time. We may suspend or close an account that seriously breaks these terms or that the law requires us to close, after notice where possible. When we close an account for any reason other than your serious breach, you have [30] days to export your data first; then it is deleted as the Privacy policy describes."] },
        { h: "Changes to these terms", p: ["We may update these terms. We will tell account owners by email or in the app at least [30] days before a significant change takes effect; if you do not agree, you may cancel before then. Continuing to use the service after that date means you accept the new terms."] },
        { h: "Law and disputes", p: ["These terms are governed by [GOVERNING LAW — e.g. the federal laws of the United Arab Emirates as applied in the Emirate of Dubai]. Disputes that cannot be settled amicably within 30 days go to [COURTS / ARBITRATION — e.g. the courts of Dubai]. These terms are published in Arabic and English; if they differ, the [Arabic] version prevails."] },
        { h: "General", p: ["These terms, the Privacy policy and the details of your plan are the whole agreement between us. If a part of them is found invalid, the rest still applies. You may not transfer this agreement without our consent; we may transfer it to a company that takes over the service, and we will tell you. Notices to you go to the owner's email address; notices to us go to the contact below."] },
        { h: "Contact", p: [`${CO_EN}, ${ADDR_EN} · ${MAIL}`] },
      ],
    },
    ar: {
      title: "شروط الخدمة", updated: DATE_AR,
      intro: `هذه الشروط اتفاق بين ${CO_AR} ("نحن") والشركة أو المنظمة التي تفتح حساباً في أجروسينترا ("أنت"). ويؤكد من يقبلها أنه مخوّل بإلزام تلك المنظمة. بإنشاء الحساب أو استخدام الخدمة فإنك تقبل هذه الشروط.`,
      sections: [
        { h: "الخدمة", p: ["أجروسينترا منصة للزراعة الدقيقة: رسم الحقول ومراقبتها بالأقمار الصناعية والتحليل والوصفات والتقارير والمستشار الذكي، على الويب والجوال. تختلف المزايا حسب الباقة. والمزايا الموسومة «تجريبية» أو «معاينة» قد تتغير أو تتوقف، وتُقدَّم دون أي التزام."] },
        { h: "حسابك", li: [
          "قدّم بيانات صحيحة واحفظ كلمة المرور سراً. أنت مسؤول عمّا يُفعل بحسابك وبواسطة الأعضاء الذين تدعوهم.",
          "مالك المنظمة يدير الأعضاء والأدوار والفوترة وبيانات المنظمة.",
        ] },
        { h: "الباقات والرصيد والدفع", li: [
          "الأسعار وما تتضمنه كل باقة معروضة في صفحة الأسعار وفي التطبيق قبل الدفع. الباقات المدفوعة تتجدد تلقائياً لنفس المدة (شهر أو سنة) حتى إلغائها؛ ويمكنك الإلغاء في أي وقت من صفحة الفوترة، فتنتهي الباقة بنهاية المدة المدفوعة.",
          "بعض التحليلات تستهلك رصيداً، ويعرض التطبيق تكلفة كل منها. الرصيد ليس له قيمة نقدية، ولا يُحوَّل ولا يُستبدل، وينتهي بحذف المنظمة. والرصيد المشترى في باقات لا تنتهي صلاحيته ما دام الحساب مفتوحاً.",
          "إذا فشل الدفع يصبح الحساب متأخراً، وبعد مهلة 7 أيام ينتقل إلى الباقة المجانية، وتبقى بياناتك محفوظة.",
          "الرسوم غير قابلة للاسترداد إلا حيث يفرض القانون غير ذلك أو نوافق كتابياً. الأسعار لا تشمل ضريبة القيمة المضافة والضرائب الأخرى ما لم يُذكر.",
          "المشتريات عبر متجر Apple أو Google Play تخضع لقواعد الدفع والاسترداد لديهما.",
        ] },
        { h: "بياناتك", p: ["تبقى لك كل الحقوق في البيانات التي ترفعها وفي التقارير المنتجة لك. وتمنحنا الإذن اللازم لحفظها ومعالجتها وعرضها لتشغيل الخدمة لك، ولإعداد إحصاءات مجمّعة مجهولة الهوية لا تكشفك ولا مزارعك ولا الأشخاص لديك. لا نبيع بياناتك ولا نستخدمها لتدريب نماذج الذكاء الاصطناعي. يمكنك تصديرها في أي وقت. وتوضح سياسة الخصوصية، واتفاقية معالجة البيانات إن طلبتها، كيف نحمي البيانات الشخصية."] },
        { h: "منصتنا", p: ["البرمجيات والنماذج والتصاميم والمحتوى في أجروسينترا، عدا بياناتك، ملك لنا أو للجهات التي رخّصتها لنا. ونمنحك حقاً غير حصري وغير قابل للتحويل لاستخدام الخدمة خلال اشتراكك. ويجوز لنا استخدام الاقتراحات التي ترسلها إلينا بحرية لتحسين الخدمة."] },
        { h: "الاستخدام المقبول", li: [
          "لا تخالف القانون، ولا تعتدِ على حقوق الآخرين، ولا ترفع برمجيات ضارة، ولا تحاول اختراق الخدمة أو إثقالها أو الوصول إلى بيانات منظمات أخرى.",
          "لا تُعِد بيع الخدمة أو نسخها أو تفكيكها هندسياً أو استخراج محتواها آلياً دون إذن كتابي منا.",
          "لا ترفع إلا بيانات يحق لك استخدامها. وأنت مسؤول أمامنا عن المطالبات الناشئة عن بيانات أو محتوى ترفعه بالمخالفة لهذه الشروط.",
        ] },
        { h: "المعلومات الزراعية ونتائج الذكاء الاصطناعي", p: [
          "المؤشرات والخرائط والمناطق والوصفات والتوقعات والصور الأوضح المحسّنة بالذكاء الاصطناعي وإجابات المستشار تقديرات لدعم قراراتك، وقد تخطئ (الغيوم، حدود المستشعرات، نقص البيانات، أخطاء النماذج). والصور المحسّنة تضيف تفاصيل يقدّرها نموذج ولا يقيسها. تحقق من النتائج في الحقل، والتزم بتعليمات المنتجات وأنظمة دولتك (في الإمارات: وزارة التغير المناخي والبيئة)، واستعن بمهندس زراعي مؤهل في القرارات التي تحتاج إليه. وتبقى أنت المسؤول عن القرارات المتخذة في مزرعتك.",
        ] },
        { h: "خدمات وبيانات الغير", p: ["الصور تحتوي على بيانات Copernicus Sentinel معدّلة. والخرائط والطقس وبيانات التربة والخدمات التي تربطها (John Deere وTrimble وMETOS FieldClimate) من أطراف أخرى وفق شروطهم، وقد تتغير أو تتوقف، ولسنا مسؤولين عنها."] },
        { h: "التوفر", p: ["نسعى لإتاحة الخدمة دائماً دون أن نضمن خلوّها من الانقطاع أو الأخطاء. قد نغيّر المزايا، وسنُبلغك قبل [30] يوماً على الأقل بأي تغيير ينقص ما تتضمنه باقتك المدفوعة، ويحق لك عندها الإلغاء واسترداد المبلغ عن المدة غير المستخدمة بالتناسب."] },
        { h: "المسؤولية", p: ["في الحدود التي يسمح بها القانون: تُقدَّم الخدمة \"كما هي\"؛ ولا يتحمل أي طرف الخسائر غير المباشرة أو التبعية، ومنها خسارة المحصول أو الإنتاج أو الإيراد أو الربح؛ وتقتصر المسؤولية الإجمالية لكل طرف على الرسوم التي دفعتها خلال الأشهر الاثني عشر السابقة للمطالبة. ولا تسري هذه الحدود على الاحتيال أو سوء السلوك المتعمد أو التزاماتك بالدفع أو أي مسؤولية لا يجيز القانون الحدّ منها."] },
        { h: "القوة القاهرة", p: ["لا يتحمل أي طرف مسؤولية التأخير أو الإخفاق الناتج عن أحداث خارجة عن سيطرته المعقولة، مثل الكوارث الطبيعية أو انقطاع خدمات الأقمار الصناعية أو الحوسبة السحابية أو الاتصالات أو قرارات السلطات."] },
        { h: "إنهاء الاتفاق", p: ["يمكنك إلغاء باقتك أو حذف المنظمة في أي وقت. وقد نعلّق أو نغلق حساباً يخالف هذه الشروط مخالفة جسيمة أو يفرض القانون إغلاقه، بعد إشعار حيث أمكن. وإذا أغلقنا الحساب لأي سبب غير مخالفتك الجسيمة فلديك [30] يوماً لتصدير بياناتك أولاً، ثم تُحذف كما تصف سياسة الخصوصية."] },
        { h: "تعديل الشروط", p: ["قد نحدّث هذه الشروط، وسنُبلغ مالكي الحسابات بالبريد أو داخل التطبيق قبل سريان أي تعديل جوهري بـ [30] يوماً على الأقل؛ وإن لم توافق يمكنك الإلغاء قبل ذلك. واستمرارك في استخدام الخدمة بعد ذلك التاريخ يعني قبولك الشروط الجديدة."] },
        { h: "القانون والنزاعات", p: ["تخضع هذه الشروط لـ [القانون الحاكم — مثلاً القوانين الاتحادية لدولة الإمارات العربية المتحدة كما تُطبَّق في إمارة دبي]. والنزاعات التي لا تُسوّى ودياً خلال 30 يوماً تُحال إلى [المحاكم / التحكيم — مثلاً محاكم دبي]. هذه الشروط منشورة بالعربية والإنجليزية، وعند الاختلاف يُعتد بالنص [العربي]."] },
        { h: "أحكام عامة", p: ["هذه الشروط وسياسة الخصوصية وتفاصيل باقتك هي كامل الاتفاق بيننا. وإذا ثبت بطلان جزء منها تبقى بقية الأحكام سارية. ولا يجوز لك نقل هذا الاتفاق دون موافقتنا، ويجوز لنا نقله إلى شركة تتولى الخدمة مع إبلاغك. والإشعارات إليك تُرسل إلى بريد المالك، والإشعارات إلينا إلى عنوان التواصل أدناه."] },
        { h: "التواصل", p: [`${CO_AR}، ${ADDR_AR} · ${MAIL}`] },
      ],
    },
  },
  cookies: {
    en: {
      title: "Cookies and local storage", updated: DATE_EN,
      intro: "AgroSyntra uses no advertising or tracking cookies and no third-party analytics. It keeps only what it needs to work in your browser's or device's storage.",
      sections: [
        { h: "What is stored", li: [
          "Your sign-in session, so you stay signed in (removed when you sign out).",
          "Preferences: language, light or dark theme, map and panel settings, the image resolution and the last satellite date and period you chose.",
          "A copy of your fields' charts and of the app itself, so pages open quickly and work with a weak connection (removed when you sign out or clear the site's data).",
        ] },
        { h: "Third parties", p: ["Map tiles and payment pages are loaded from their providers (Esri, Mapbox, Stripe), which may set their own strictly necessary cookies under their own policies."] },
        { h: "Your choice", p: ["Because these are strictly necessary for the service, no consent banner is shown. You can clear them in your browser or device at any time; you will be signed out and your preferences reset. If we ever add optional cookies, we will ask first."] },
      ],
    },
    ar: {
      title: "ملفات تعريف الارتباط والتخزين المحلي", updated: DATE_AR,
      intro: "لا تستخدم أجروسينترا ملفات تعريف ارتباط إعلانية أو للتتبع، ولا أدوات تحليل من أطراف أخرى. تحتفظ فقط بما تحتاجه للعمل في تخزين متصفحك أو جهازك.",
      sections: [
        { h: "ما الذي يُحفظ", li: [
          "جلسة الدخول، لتبقى مسجلاً (تُحذف عند تسجيل الخروج).",
          "التفضيلات: اللغة، والوضع الفاتح أو الداكن، وإعدادات الخريطة واللوحات، ودقة الصورة، وآخر تاريخ صورة وفترة اخترتهما.",
          "نسخة من رسوم حقولك البيانية ومن التطبيق نفسه، لتفتح الصفحات بسرعة وتعمل مع اتصال ضعيف (تُحذف عند تسجيل الخروج أو مسح بيانات الموقع).",
        ] },
        { h: "الأطراف الأخرى", p: ["مربعات الخريطة وصفحات الدفع تُحمّل من مزوّديها (Esri وMapbox وStripe)، وقد يضعون ملفات ضرورية خاصة بهم وفق سياساتهم."] },
        { h: "خيارك", p: ["لأن هذه ضرورية لعمل الخدمة لا تظهر نافذة طلب موافقة. يمكنك مسحها من متصفحك أو جهازك في أي وقت، فيُسجَّل خروجك وتعود التفضيلات للوضع الافتراضي. وإذا أضفنا يوماً ملفات اختيارية فسنطلب موافقتك أولاً."] },
      ],
    },
  },
};

export const LEGAL_LINKS: Record<Lang, [DocId, string][]> = {
  en: [["privacy", "Privacy"], ["terms", "Terms"], ["cookies", "Cookies"]],
  ar: [["privacy", "الخصوصية"], ["terms", "الشروط"], ["cookies", "ملفات الارتباط"]],
};

/** The site paths of the legal pages (each prerendered: /privacy, /terms, /cookies). */
export const LEGAL_PATHS: Record<string, DocId> = { "/privacy": "privacy", "/terms": "terms", "/cookies": "cookies" };

"use client";
import { LEGAL_LINKS } from "./legal/docs";
import "./legal/legal.css";
import { Check, Globe, Menu, Moon, Sun, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FaFacebookF, FaGithub, FaLinkedinIn, FaTwitter, FaWhatsapp } from "react-icons/fa";
import { appHref, demoSrc } from "./live/LiveApp";
import { StoryCards, StoryEnd, StoryHero, type StoryLinks } from "./story/Story";

/** Opened inside the App Store / Google Play app: no prices or plan sign-up there (store payment rules). */
const isStoreApp = () => { try { return /AgroSyntra(Android|iOS)\//.test(navigator.userAgent); } catch { return false; } };


const API = ((process.env.VITE_API_URL as string | undefined) || "").replace(/\/$/, "");
/** Social profiles: each link comes from the build's environment (VITE_SOCIAL_X, …); an icon without a link is shown but not clickable. */
/** Inlined at build time (next.config.ts env): each name is written out so the bundler can replace it. */
const SOCIAL_ENV: Record<string, string | undefined> = {
  VITE_SOCIAL_X: process.env.VITE_SOCIAL_X, VITE_SOCIAL_FACEBOOK: process.env.VITE_SOCIAL_FACEBOOK, VITE_SOCIAL_GITHUB: process.env.VITE_SOCIAL_GITHUB,
  VITE_SOCIAL_WHATSAPP: process.env.VITE_SOCIAL_WHATSAPP, VITE_SOCIAL_LINKEDIN: process.env.VITE_SOCIAL_LINKEDIN,
};
const env = (k: string) => (SOCIAL_ENV[k] || "").trim();
const SOCIAL = [
  { label: "X (Twitter)", href: env("VITE_SOCIAL_X"), Icon: FaTwitter },
  { label: "Facebook", href: env("VITE_SOCIAL_FACEBOOK"), Icon: FaFacebookF },
  { label: "GitHub", href: env("VITE_SOCIAL_GITHUB"), Icon: FaGithub },
  { label: "WhatsApp", href: env("VITE_SOCIAL_WHATSAPP"), Icon: FaWhatsapp },
  { label: "LinkedIn", href: env("VITE_SOCIAL_LINKEDIN"), Icon: FaLinkedinIn },
];

import type { Lang } from "./story/Story";
export type { Lang };
type Theme = "light" | "dark";
type Plan = { id: string; code: string; name: string; description: string; currency: string; price_monthly_cents: number; price_yearly_cents: number; monthly_credits: number; limits: Record<string, number | null>; features: string[] };

const BASE = process.env.AGS_BASE_URL;
/** The site's languages, in the menu's order, each named in itself. */
export const LANGS: [Lang, string, string][] = [["ar", "العربية", "ar"], ["en", "English", "en"], ["fr", "Français", "fr"], ["sr", "Srpski", "sr-Latn"]];
const pickLang = (): Lang => {
  try {
    const s = localStorage.getItem("ags.lang") as Lang | null;
    if (s && LANGS.some(([k]) => k === s)) return s;
  } catch { /* storage blocked */ }
  const n = (typeof navigator === "undefined" ? "en" : navigator.language || "en").slice(0, 2);
  return (["ar", "fr", "sr"].includes(n) ? n : n === "hr" || n === "bs" ? "sr" : "en") as Lang;
};

const TX_EN = {
  nav: ["Satellite", "Irrigation", "Platform", "Pricing"], signin: "Sign in", start: "Start free", language: "Language", tryLive: "Try the live demo",
  priceEy: "Pricing", priceT: "Simple, by the hectare.", monthly: "Monthly", yearly: "Yearly", popular: "Most popular", free: "Free", perM: "/month", perY: "/year",
  credits: "credits / month", unlimited: "unlimited ha", ha: "ha", choose: "Choose", priceErr: "Live pricing is unavailable right now.",
  foot: "Contains modified Copernicus Sentinel data. Weather by Open-Meteo.",
  footAbout: "Satellite intelligence, variable-rate maps and machinery on one map, for farms that run on data.",
  footPlatform: "Explore", footStart: "Get started", footLegal: "Legal", follow: "Follow AgroSyntra", legalNav: "Legal pages",
  legal: ["Privacy", "Terms", "Cookies"],
};
type Copy = typeof TX_EN;
const TX: Record<Lang, Copy> = {
  en: TX_EN,
  ar: {
    nav: ["الأقمار الصناعية", "الري", "المنصة", "الأسعار"], signin: "تسجيل الدخول", start: "ابدأ مجاناً", language: "اللغة", tryLive: "جرّب النسخة التفاعلية",
    priceEy: "الأسعار", priceT: "أسعار واضحة، بحسب المساحة.", monthly: "شهري", yearly: "سنوي", popular: "الأكثر اختياراً", free: "مجاناً", perM: "شهرياً", perY: "سنوياً",
    credits: "رصيد شهرياً", unlimited: "مساحة غير محدودة", ha: "هكتار", choose: "اشترك في", priceErr: "تعذّر عرض الأسعار حالياً.",
    foot: "يتضمّن بيانات Copernicus Sentinel معدّلة، وبيانات الطقس من Open-Meteo.",
    footAbout: "صور الأقمار الصناعية، وخرائط التطبيق بمعدلات متغيرة، وتتبّع الآليات في منصة واحدة، لمزارع تبني قراراتها على البيانات.",
    footPlatform: "تصفّح", footStart: "ابدأ", footLegal: "قانوني", follow: "حساباتنا", legalNav: "الصفحات القانونية",
    legal: ["الخصوصية", "الشروط", "ملفات الارتباط"],
  },
  fr: {
    nav: ["Satellite", "Irrigation", "Plateforme", "Tarifs"], signin: "Se connecter", start: "Commencer gratuitement", language: "Langue", tryLive: "Essayer la démo en direct",
    priceEy: "Tarifs", priceT: "Simple, à l’hectare.", monthly: "Mensuel", yearly: "Annuel", popular: "Le plus choisi", free: "Gratuit", perM: "/mois", perY: "/an",
    credits: "crédits / mois", unlimited: "hectares illimités", ha: "ha", choose: "Choisir", priceErr: "Les tarifs ne sont pas disponibles pour le moment.",
    foot: "Contient des données Copernicus Sentinel modifiées. Météo par Open-Meteo.",
    footAbout: "Imagerie satellite, cartes de modulation et machines sur une seule carte, pour les exploitations qui décident avec les données.",
    footPlatform: "Explorer", footStart: "Commencer", footLegal: "Mentions légales", follow: "Suivre AgroSyntra", legalNav: "Pages légales",
    legal: ["Confidentialité", "Conditions", "Cookies"],
  },
  sr: {
    nav: ["Sateliti", "Navodnjavanje", "Platforma", "Cene"], signin: "Prijava", start: "Počnite besplatno", language: "Jezik", tryLive: "Isprobajte demo uživo",
    priceEy: "Cene", priceT: "Jednostavno, po hektaru.", monthly: "Mesečno", yearly: "Godišnje", popular: "Najčešći izbor", free: "Besplatno", perM: "/mesec", perY: "/godina",
    credits: "kredita / mesec", unlimited: "neograničeno ha", ha: "ha", choose: "Izaberite", priceErr: "Cene trenutno nisu dostupne.",
    foot: "Sadrži izmenjene podatke Copernicus Sentinel. Vremenska prognoza: Open-Meteo.",
    footAbout: "Satelitski podaci, mape promenljive norme i mehanizacija na jednoj mapi, za gazdinstva koja odlučuju na osnovu podataka.",
    footPlatform: "Istražite", footStart: "Počnite", footLegal: "Pravno", follow: "Pratite AgroSyntra", legalNav: "Pravne stranice",
    legal: ["Privatnost", "Uslovi", "Kolačići"],
  },
};

const LI = { en: 0, ar: 1, fr: 2, sr: 3 } as const;
const money = (c: number, cur: string) => new Intl.NumberFormat("en", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(c / 100);
const FEATURES: Record<string, [string, string, string, string]> = {
  fields: ["Field management", "إدارة الحقول", "Gestion des parcelles", "Upravljanje parcelama"], ndvi: ["NDVI monitoring", "رصد الغطاء النباتي (NDVI)", "Suivi NDVI", "Praćenje NDVI"],
  ndmi: ["Moisture (NDMI)", "رطوبة النبات (NDMI)", "Humidité (NDMI)", "Vlažnost (NDMI)"], ndwi: ["Water (NDWI)", "المياه السطحية (NDWI)", "Eau (NDWI)", "Voda (NDWI)"],
  timeseries: ["Season curves", "منحنيات الموسم", "Courbes de saison", "Krive sezone"], mapswipe: ["Map compare", "مقارنة الخرائط", "Comparaison de cartes", "Poređenje mapa"],
  zones: ["Productivity zones", "المناطق الإنتاجية", "Zones de productivité", "Zone produktivnosti"], prescriptions: ["Variable-rate maps", "خرائط التطبيق بمعدلات متغيرة", "Cartes de modulation", "Mape promenljive norme"],
  sampling: ["Soil sampling", "تخطيط عينات التربة", "Échantillonnage du sol", "Uzorkovanje zemljišta"], trials: ["Field trials", "التجارب الحقلية", "Essais au champ", "Ogledi na polju"],
  weather: ["Weather", "توقعات الطقس", "Météo", "Vremenska prognoza"], notes: ["Scouting notes", "ملاحظات الكشف الميداني", "Notes d’observation", "Beleške sa terena"],
  operations: ["Operations", "إدارة العمليات", "Interventions", "Radne operacije"], reports: ["Reports", "التقارير", "Rapports", "Izveštaji"],
  advanced_indices: ["Advanced indices", "مؤشرات طيفية متقدمة", "Indices avancés", "Napredni indeksi"], insights: ["Decision support", "دعم القرار", "Aide à la décision", "Podrška odlučivanju"],
  api: ["API access", "الربط عبر API", "Accès API", "API pristup"], priority_support: ["Priority support", "دعم فني بأولوية", "Support prioritaire", "Prioritetna podrška"],
};
/** Plan names as a reader of each language expects them (English is the API's own name). */
const PLAN_NAME: Partial<Record<Lang, Record<string, string>>> = {
  ar: { free: "المجانية", basic: "الأساسية", professional: "الاحترافية", enterprise: "المؤسسات" },
  fr: { free: "Gratuit", basic: "Essentiel", professional: "Professionnel", enterprise: "Entreprise" },
  sr: { free: "Besplatni", basic: "Osnovni", professional: "Profesionalni", enterprise: "Za preduzeća" },
};
const PLAN_AR_FULL: Record<string, string> = { free: "الباقة المجانية", basic: "الباقة الأساسية", professional: "الباقة الاحترافية", enterprise: "باقة المؤسسات" };

/** The language: one round icon like the theme and menu buttons; it opens the list of languages, each in itself. */
function LangMenu({ lang, setLang, label }: { lang: Lang; setLang: (l: Lang) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", off);
    window.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", off); window.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="lang-menu" ref={box}>
      <button type="button" className="icon-btn glass" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Globe size={16} />
      </button>
      {open && (
        <div className="lang-pop" role="menu" aria-label={label}>
          {LANGS.map(([k, name, tag]) => (
            <button key={k} type="button" role="menuitemradio" aria-checked={k === lang} aria-label={name} title={name} lang={tag} onClick={() => { setLang(k); setOpen(false); }}>
              {k.toUpperCase()}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Logo() {
  return (
    <a href="#top" className="logo" aria-label="AgroSyntra">
      <img className="mark" src={`${BASE}brand/agrosyntra-mark.svg`} alt="" width={32} height={32} />
      <img className="mark mark-w" src={`${BASE}brand/agrosyntra-mark-white.svg`} alt="" width={32} height={32} />
      <span dir="ltr">Agro<b>Syntra</b></span>
    </a>
  );
}







function Pricing({ t, lang }: { t: Copy; lang: Lang }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [err, setErr] = useState(false);
  const [yearly, setYearly] = useState(false);
  useEffect(() => { fetch(`${API}/api/v1/plans`).then((r) => (r.ok ? r.json() : Promise.reject()))
      .catch(() => fetch(`${BASE}plans.json`).then((r) => (r.ok ? r.json() : Promise.reject()))) // static preview: last published plans
      .then(setPlans).catch(() => setErr(true)); }, []);
  return (
    <section id="pricing" className="sec">
      <div className="sec-head row-head reveal">
        <div><p className="eyebrow">{t.priceEy}</p><h2>{t.priceT}</h2></div>
        <div className="toggle glass"><button aria-pressed={!yearly} onClick={() => setYearly(false)}>{t.monthly}</button><button aria-pressed={yearly} onClick={() => setYearly(true)}>{t.yearly} <em>−17%</em></button></div>
      </div>
      {err && <p className="muted center">{t.priceErr}</p>}
      {!plans && !err && <div className="plans">{[0, 1, 2, 3].map((i) => <div key={i} className="plan glass ghost" />)}</div>}
      {plans && (
        <div className="plans">
          {plans.map((p) => {
            const price = yearly ? p.price_yearly_cents : p.price_monthly_cents;
            const featured = p.code === "professional";
            const name = PLAN_NAME[lang]?.[p.code] ?? p.name;
            return (
              <div key={p.id} className={`plan glass ${featured ? "featured" : ""}`}>
                <div className="plan-top"><h3>{name}</h3>{featured && <span className="tag">{t.popular}</span>}</div>
                <div className="price">{price === 0 ? t.free : <bdi dir="ltr">{money(price, p.currency)}</bdi>}{price > 0 && <small>{yearly ? t.perY : t.perM}</small>}</div>
                <p className="plan-meta">{p.monthly_credits.toLocaleString("en")} {t.credits} · {p.limits.max_area_ha != null ? `${p.limits.max_area_ha.toLocaleString("en")} ${t.ha}` : t.unlimited}</p>
                <a className={`btn ${featured ? "btn-pill" : "btn-glass"}`} href={appHref(`/register?plan=${p.code}`, document.documentElement.dataset.theme ?? "dark", lang)}>{price === 0 ? t.start : `${t.choose} ${lang === "ar" ? PLAN_AR_FULL[p.code] ?? name : name}`}</a>
                <ul>{p.features.slice(0, 6).map((f) => <li key={f}><Check size={14} />{FEATURES[f]?.[LI[lang]] ?? f.replace(/_/g, " ")}</li>)}</ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function Home() {
  // the page is prerendered in English and dark; the visitor's language and theme are read once it runs in the browser
  // (the head script hides it meanwhile when they differ, so nothing flashes)
  const [lang, setLang] = useState<Lang>("en");
  const [theme, setTheme] = useState<Theme>("dark");
  const [ready, setReady] = useState(false);
  const [storeApp, setStoreApp] = useState(false);
  useLayoutEffect(() => {
    setLang(pickLang());
    setStoreApp(isStoreApp());
    try { setTheme((localStorage.getItem("ags.theme") as Theme) || "dark"); } catch { /* storage blocked */ }
    setReady(true);
    // the home opens at its top: no restored scroll position sliding the page down (a link to a section still goes there)
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    if (!window.location.hash) window.scrollTo(0, 0);
  }, []);
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [overDark, setOverDark] = useState(true);
  const t = TX[lang];
  useLayoutEffect(() => {
    if (!ready) return;
    document.documentElement.lang = LANGS.find(([k]) => k === lang)?.[2] ?? lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.documentElement.classList.remove("ags-pending");
    try { localStorage.setItem("ags.lang", lang); } catch { /* storage blocked */ }
  }, [lang, ready]);
  useLayoutEffect(() => {
    if (ready) document.documentElement.dataset.theme = theme;
  }, [theme, ready]);
  useEffect(() => {
    const h = () => {
      setScrolled(window.scrollY > 8);
      // the header turns dark while it sits over a dark section (story pages, the platform)
      const el = document.elementFromPoint(window.innerWidth / 2, 80);
      setOverDark(document.documentElement.dataset.theme !== "light" && !!el?.closest(".story, .story-cards"));
    };
    h();
    window.addEventListener("scroll", h, { passive: true });
    return () => window.removeEventListener("scroll", h);
  }, [theme]);
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add("in")), { threshold: 0.12 });
    document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [lang]);
  const ids = ["platform", "platform", "platform", "pricing"];
  // Satellite and Irrigation open the platform section on their reading (Vigour, Water)
  const tabFor = [1, 4, -1, -1];
  const go = (i: number) => () => { if (tabFor[i] >= 0) dispatchEvent(new CustomEvent("ags-tab", { detail: tabFor[i] })); };
  const links: StoryLinks = { start: appHref("/register", theme, lang), demo: demoSrc(theme, lang === "ar" ? "ar" : "en"), pricing: "#pricing" };

  return (
    <div id="top">
      <header className={`nav${scrolled ? " scrolled" : ""}${overDark ? " on-dark" : ""}`}>
        <Logo />
        <nav className={menu ? "open" : ""} onClick={() => setMenu(false)}>
          {t.nav.map((n, i) => (storeApp && ids[i] === "pricing" ? null : <a key={n} href={`#${ids[i]}`} onClick={go(i)}>{n}</a>))}
        </nav>
        <div className="nav-end">
          <LangMenu lang={lang} setLang={setLang} label={t.language} />
          <button type="button" className="icon-btn glass" aria-label="Theme" onClick={() => { const n = theme === "dark" ? "light" : "dark"; setTheme(n); try { localStorage.setItem("ags.theme", n); } catch { /* storage blocked */ } }}>{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}</button>
          <a href={appHref("/login", theme, lang)} className="btn btn-glass sm nav-signin" aria-label={t.signin}><span className="si-long">{t.signin}</span><span className="si-short" aria-hidden>{lang === "ar" ? "دخول" : lang === "fr" ? "Connexion" : t.signin}</span></a>
          <button className="icon-btn glass burger" onClick={() => setMenu(!menu)} aria-label="Menu">{menu ? <X size={16} /> : <Menu size={16} />}</button>
        </div>
      </header>

      <StoryHero lang={lang} links={links} />
      <StoryCards lang={lang} start={links.start} />

      {!storeApp && <Pricing t={t} lang={lang} />}

      <StoryEnd lang={lang} links={links} />

      <footer className="footer">
        <div className="footer-top">
          <div className="footer-brand">
            <Logo />
            <p>{t.footAbout}</p>
            <ul className="footer-social" aria-label={t.follow}>
              {SOCIAL.map(({ label, href, Icon }) => (
                <li key={label}>
                  {href
                    ? <a href={href} target="_blank" rel="noopener" aria-label={label} title={label}><Icon aria-hidden /></a>
                    : <span role="link" aria-disabled="true" aria-label={label} title={label}><Icon aria-hidden /></span>}
                </li>
              ))}
            </ul>
          </div>
          <div className="footer-cols">
            <nav aria-label={t.footPlatform}>
              <h3>{t.footPlatform}</h3>
              <ul>
                {t.nav.map((n, i) => (storeApp && ids[i] === "pricing" ? null : <li key={n}><a href={`#${ids[i]}`} onClick={go(i)}>{n}</a></li>))}
              </ul>
            </nav>
            <nav aria-label={t.footStart}>
              <h3>{t.footStart}</h3>
              <ul>
                <li><a href={appHref("/register", theme, lang)}>{t.start}</a></li>
                <li><a href={appHref("/login", theme, lang)}>{t.signin}</a></li>
                <li><a href={demoSrc(theme, lang === "ar" ? "ar" : "en")} target="_blank" rel="noopener">{t.tryLive}</a></li>
              </ul>
            </nav>
            <nav aria-label={t.legalNav}>
              <h3>{t.footLegal}</h3>
              <ul>
                {LEGAL_LINKS[lang === "ar" ? "ar" : "en"].map(([k], j) => <li key={k}><a href={`${process.env.AGS_BASE_URL}${k}`}>{t.legal[j]}</a></li>)}
              </ul>
            </nav>
          </div>
        </div>
        <div className="footer-bottom">
          <p>© {new Date().getFullYear()} AgroSyntra</p>
          <p>{t.foot}</p>
        </div>
      </footer>
    </div>
  );
}

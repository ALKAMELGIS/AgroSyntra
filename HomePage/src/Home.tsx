import { ArrowRight, Check, CloudSun, FlaskConical, Layers, LineChart, MapPinned, Menu, Satellite, ShieldCheck, Smartphone, Sprout, Tractor, X } from "lucide-react";
import { useEffect, useState } from "react";

const API = ((import.meta.env.VITE_API_URL as string | undefined) || "").replace(/\/$/, "");
const APP = ((import.meta.env.VITE_APP_URL as string | undefined) || "http://localhost:5173").replace(/\/$/, "");

type Plan = { id: string; code: string; name: string; description: string; currency: string; price_monthly_cents: number; price_yearly_cents: number; monthly_credits: number; limits: Record<string, number | null>; features: string[] };

const MODULES = [
  { icon: Satellite, title: "Satellite monitoring", text: "Sentinel-2 imagery every 2–5 days. NDVI, NDMI and NDWI clipped to each field with automatic cloud masking." },
  { icon: LineChart, title: "Time series & MapSwipe", text: "Follow crop development through the season and swipe between dates or indices to see exactly what changed." },
  { icon: Layers, title: "Productivity zones", text: "Multi-year, normalised vegetation history reveals the stable high- and low-yielding parts of every field." },
  { icon: Tractor, title: "Prescription maps", text: "Variable-rate seeding, fertiliser and crop-protection task maps with totals, savings and Shapefile export." },
  { icon: FlaskConical, title: "Soil sampling", text: "Grid or zone-based sampling points with buffers and walking order. Collect on mobile, enter lab results, get advice." },
  { icon: CloudSun, title: "Weather & spray windows", text: "Hyperlocal forecasts, growing degree days, season rainfall and hour-by-hour spraying suitability." },
  { icon: Sprout, title: "Trials & operations", text: "Plan field work, log inputs and costs, and run replicated strip trials with automatic control comparison." },
  { icon: ShieldCheck, title: "Teams & security", text: "Isolated tenant data, five roles, audit trail, rotating tokens — the same account on web, Android and iOS." },
];
const FLOW = ["Monitor", "Zone", "Prescribe", "Sample", "Act"];
const FEATURE_LABELS: Record<string, string> = {
  fields: "Field management", ndvi: "NDVI monitoring", ndmi: "NDMI moisture", ndwi: "NDWI water", timeseries: "Time series", mapswipe: "MapSwipe",
  zones: "Productivity zones", prescriptions: "Prescription maps", sampling: "Soil sampling", trials: "Field trials", weather: "Weather", notes: "Scouting notes",
  operations: "Operations", reports: "PDF reports", insights: "Decision support", api: "API access", priority_support: "Priority support",
};
const money = (c: number, cur: string) => new Intl.NumberFormat(undefined, { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(c / 100);

function Logo() {
  return (
    <a href="#top" className="logo" aria-label="AgroSyntra home">
      <svg width="34" height="34" viewBox="0 0 64 64" aria-hidden><defs><linearGradient id="hg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3BCB7F" /><stop offset="1" stopColor="#087443" /></linearGradient></defs><rect width="64" height="64" rx="16" fill="#0A1628" stroke="rgba(255,255,255,.12)" /><path d="M14 44 L30 14 L50 44 Z" fill="none" stroke="url(#hg)" strokeWidth="5" strokeLinejoin="round" /><path d="M22 44 C28 34 36 34 42 44" fill="none" stroke="#BEF264" strokeWidth="4" strokeLinecap="round" /><circle cx="30" cy="27" r="3.5" fill="#BEF264" /></svg>
      <span>Agro<b>Syntra</b></span>
    </a>
  );
}

/** Original hero illustration: fields being scanned by a satellite pass. */
function HeroVisual() {
  const cells = [
    { d: "M40 70 L210 40 L250 170 L70 200 Z", c: ["#1A9850", "#66BD63", "#A6D96A"] },
    { d: "M230 30 L400 20 L420 150 L265 165 Z", c: ["#FEE08B", "#A6D96A", "#66BD63"] },
    { d: "M75 215 L255 185 L280 320 L95 340 Z", c: ["#006837", "#1A9850", "#66BD63"] },
    { d: "M270 180 L425 165 L440 300 L295 315 Z", c: ["#F46D43", "#FDAE61", "#FEE08B"] },
  ];
  return (
    <div className="hero-visual" aria-hidden>
      <svg viewBox="0 0 480 380" className="hero-svg">
        <defs>
          {cells.map((cell, i) => (
            <linearGradient key={i} id={`f${i}`} x1="0" y1="0" x2="1" y2="1">{cell.c.map((col, j) => <stop key={j} offset={j / 2} stopColor={col} />)}</linearGradient>
          ))}
          <linearGradient id="scan" x1="0" x2="1"><stop offset="0" stopColor="#BEF264" stopOpacity="0" /><stop offset=".5" stopColor="#BEF264" stopOpacity=".55" /><stop offset="1" stopColor="#BEF264" stopOpacity="0" /></linearGradient>
          <clipPath id="clip"><rect width="480" height="380" rx="28" /></clipPath>
        </defs>
        <g clipPath="url(#clip)">
          <rect width="480" height="380" fill="#10213B" />
          {Array.from({ length: 16 }).map((_, i) => <line key={i} x1={i * 32} y1="0" x2={i * 32 - 120} y2="380" stroke="rgba(255,255,255,.04)" />)}
          {cells.map((cell, i) => <path key={i} d={cell.d} fill={`url(#f${i})`} stroke="#fff" strokeOpacity=".7" strokeWidth="1.5" className={`cell cell-${i}`} />)}
          <path d="M270 180 L425 165 L440 300 L295 315 Z" fill="none" stroke="#BEF264" strokeWidth="2.5" strokeDasharray="6 5" className="sel" />
          <rect className="scanline" x="-120" y="0" width="120" height="380" fill="url(#scan)" />
          {[[330, 220], [372, 240], [340, 280], [400, 205]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="5" fill="#fff" stroke="#0A1628" strokeWidth="2" className="pt" style={{ animationDelay: `${i * 0.3}s` }} />)}
        </g>
      </svg>
      <div className="float-card c1"><span className="dot" style={{ background: "#1A9850" }} /> NDVI 0.78 <small>+0.06 vs last pass</small></div>
      <div className="float-card c2"><Layers size={14} /> 3 zones · 105.3 ha</div>
      <div className="float-card c3"><Tractor size={14} /> Seeding 68–86k/ha <small>−4.1% seed</small></div>
      <div className="orbit"><span className="sat"><Satellite size={18} /></span></div>
    </div>
  );
}

function Pricing() {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [err, setErr] = useState(false);
  const [yearly, setYearly] = useState(false);
  useEffect(() => {
    fetch(`${API}/api/v1/plans`).then((r) => (r.ok ? r.json() : Promise.reject())).then(setPlans).catch(() => setErr(true));
  }, []);
  return (
    <section id="pricing" className="section">
      <div className="section-head">
        <span className="eyebrow">Pricing</span>
        <h2>Start free. Scale to every hectare.</h2>
        <p>Every plan includes monthly analysis credits. Top up with credit packs any time — unused pack credits never expire.</p>
        <div className="toggle"><button aria-pressed={!yearly} onClick={() => setYearly(false)}>Monthly</button><button aria-pressed={yearly} onClick={() => setYearly(true)}>Yearly <em>−17%</em></button></div>
      </div>
      {err && <p className="pricing-error">Live pricing is unavailable right now. Please check back shortly or <a href={`${APP}/register`}>start on the Free plan</a>.</p>}
      {!plans && !err && <div className="pricing-grid">{[0, 1, 2, 3].map((i) => <div key={i} className="plan skeleton" />)}</div>}
      {plans && (
        <div className="pricing-grid">
          {plans.map((p) => {
            const price = yearly ? p.price_yearly_cents : p.price_monthly_cents;
            const featured = p.code === "professional";
            return (
              <div key={p.id} className={`plan ${featured ? "featured" : ""}`}>
                {featured && <span className="ribbon">Most popular</span>}
                <h3>{p.name}</h3>
                <p className="plan-desc">{p.description}</p>
                <div className="price">{price === 0 ? "Free" : money(price, p.currency)}{price > 0 && <small>/{yearly ? "year" : "month"}</small>}</div>
                <p className="plan-meta">{p.monthly_credits.toLocaleString()} credits / month · {p.limits.max_area_ha != null ? `${p.limits.max_area_ha.toLocaleString()} ha` : "unlimited ha"}</p>
                <a className={`btn ${featured ? "btn-primary" : "btn-ghost"}`} href={`${APP}/register?plan=${p.code}`}>{price === 0 ? "Start free" : `Choose ${p.name}`}</a>
                <ul>{p.features.slice(0, 9).map((f) => <li key={f}><Check size={15} />{FEATURE_LABELS[f] ?? f}</li>)}</ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function Home() {
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const h = () => setScrolled(window.scrollY > 12);
    window.addEventListener("scroll", h, { passive: true });
    return () => window.removeEventListener("scroll", h);
  }, []);
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add("in")), { threshold: 0.15 });
    document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <div id="top">
      <header className={`nav ${scrolled ? "scrolled" : ""}`}>
        <Logo />
        <nav className={menu ? "open" : ""} onClick={() => setMenu(false)}>
          <a href="#modules">Platform</a><a href="#workflow">Workflow</a><a href="#apps">Apps</a><a href="#pricing">Pricing</a>
          <a href={`${APP}/login`} className="nav-login">Sign in</a>
          <a href={`${APP}/register`} className="btn btn-primary">Get started</a>
        </nav>
        <button className="burger" onClick={() => setMenu(!menu)} aria-label="Menu">{menu ? <X /> : <Menu />}</button>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow pill"><span className="live" /> Sentinel-2 · Web · Android · iOS</span>
          <h1>Precision farming,<br /><span className="grad">seen from orbit.</span></h1>
          <p className="lead">AgroSyntra turns satellite data into decisions — vegetation health, productivity zones, variable-rate prescriptions and soil sampling plans for every field, on every device.</p>
          <div className="cta-row">
            <a className="btn btn-primary btn-lg" href={`${APP}/register`}>Create free workspace <ArrowRight size={18} /></a>
            <a className="btn btn-ghost btn-lg" href="#workflow">See the workflow</a>
          </div>
          <div className="trust"><span><b>10 m</b> resolution</span><span><b>2–5 days</b> revisit</span><span><b>3</b> spectral indices</span><span><b>5</b> team roles</span></div>
        </div>
        <HeroVisual />
      </section>

      <section id="modules" className="section">
        <div className="section-head reveal"><span className="eyebrow">Platform</span><h2>One workspace for the whole season</h2><p>Built for agronomists who need answers, and for farmers who need them on the go.</p></div>
        <div className="modules">
          {MODULES.map((m, i) => (
            <article key={m.title} className="module reveal" style={{ transitionDelay: `${(i % 4) * 60}ms` }}>
              <span className="module-icon"><m.icon size={22} /></span>
              <h3>{m.title}</h3>
              <p>{m.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="workflow" className="section dark">
        <div className="section-head reveal"><span className="eyebrow">Workflow</span><h2>From pixel to prescription in five steps</h2></div>
        <ol className="flow">
          {FLOW.map((s, i) => (
            <li key={s} className="reveal" style={{ transitionDelay: `${i * 80}ms` }}>
              <span className="flow-n">{String(i + 1).padStart(2, "0")}</span>
              <h3>{s}</h3>
              <p>{["Draw or import fields and get fresh index maps after every clear pass.", "Build stable productivity zones from several seasons of imagery.", "Assign rates per zone, see totals vs. flat rate, export to the terminal.", "Place soil samples by zone, collect them with GPS, record lab results.", "Plan operations, check spray windows, compare trial strips, report."][i]}</p>
            </li>
          ))}
        </ol>
      </section>

      <section id="apps" className="section">
        <div className="apps reveal">
          <div>
            <span className="eyebrow">Mobile & Pro</span>
            <h2>Pro on the desktop. Field-ready in your pocket.</h2>
            <p>The Pro workspace gives agronomists a full GIS: split-screen comparisons, zone editing, task-map export and analytics. The mobile app for Android and iOS puts vegetation maps, GPS-tagged scouting notes with photos, and soil-sample collection in the field — synced to the same account.</p>
            <ul className="checks">
              <li><Check size={16} /> Vegetation map with your position</li>
              <li><Check size={16} /> Scouting notes with camera & categories</li>
              <li><Check size={16} /> Navigate to soil sampling points</li>
              <li><Check size={16} /> Weather and spray windows</li>
            </ul>
          </div>
          <div className="phone" aria-hidden>
            <div className="phone-screen">
              <div className="phone-map"><span className="pin"><MapPinned size={18} /></span></div>
              <div className="phone-sheet"><b>New note</b><div className="chips"><i style={{ background: "#E5484D" }} /><i style={{ background: "#F5A524" }} /><i style={{ background: "#16B364" }} /><i style={{ background: "#3B82F6" }} /></div><p>Pests · Stink bugs — nymphs on leaf undersides, re-scout in 3–5 days.</p></div>
            </div>
            <Smartphone className="phone-badge" size={20} />
          </div>
        </div>
      </section>

      <Pricing />

      <section className="section cta-final reveal">
        <h2>Your fields are already being photographed.<br />Start reading them.</h2>
        <a className="btn btn-primary btn-lg" href={`${APP}/register`}>Get started free <ArrowRight size={18} /></a>
      </section>

      <footer className="footer">
        <Logo />
        <p>© {new Date().getFullYear()} AgroSyntra. Contains modified Copernicus Sentinel data. Weather by Open-Meteo.</p>
      </footer>
    </div>
  );
}

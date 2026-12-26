"use client";
import { ArrowLeft } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import { DOCS, LEGAL_LINKS, REVIEWED, type DocId, type Lang } from "./docs";
import "./legal.css";


/** One legal page (privacy, terms, cookies) in the site's language, with links to the other two. */
export function Legal({ id }: { id: DocId }) {
  // the legal texts are in English and Arabic; French and Serbian readers get the English text
  // prerendered in English; the visitor's language is read in the browser (the head script hides the page until then)
  const [lang, setLang] = useState<Lang>("en");
  useLayoutEffect(() => {
    try { const s = localStorage.getItem("ags.lang"); setLang(s ? (s === "ar" ? "ar" : "en") : navigator.language.startsWith("ar") ? "ar" : "en"); } catch { /* storage blocked */ }
  }, []);
  const doc = DOCS[id][lang];
  const ar = lang === "ar";
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = ar ? "rtl" : "ltr";
    document.documentElement.classList.remove("ags-pending");
    try { document.documentElement.dataset.theme = localStorage.getItem("ags.theme") || "dark"; } catch { /* storage blocked */ }
    document.title = `${doc.title} · AgroSyntra`;
  }, [lang, ar, doc.title]);
  return (
    <div className="legal">
      <header className="legal-top">
        <a href={process.env.AGS_BASE_URL} className="legal-home"><ArrowLeft size={16} className="flip" aria-hidden /> AgroSyntra</a>
        <button type="button" className="lang" onClick={() => { const n = ar ? "en" : "ar"; setLang(n); try { localStorage.setItem("ags.lang", n); } catch { /* storage blocked */ } }}>{ar ? "English" : "العربية"}</button>
      </header>
      <main className="legal-doc">
        {!REVIEWED && (
          <p className="legal-draft" role="note">{ar
            ? "مسودة: هذا النص لم تتم مراجعته قانونياً بعد، والقيم بين الأقواس [ ] ستُستكمل قبل الإطلاق."
            : "Draft: this text has not been legally reviewed yet; values in [brackets] will be completed before launch."}</p>
        )}
        <h1>{doc.title}</h1>
        <p className="legal-updated">{ar ? "تاريخ السريان" : "Effective"}: {doc.updated}</p>
        <p className="legal-intro">{doc.intro}</p>
        {doc.sections.map((s) => (
          <section key={s.h} id={s.id}>
            <h2>{s.h}</h2>
            {s.p?.map((t) => <p key={t}>{t}</p>)}
            {s.li && <ul>{s.li.map((t) => <li key={t}>{t}</li>)}</ul>}
          </section>
        ))}
      </main>
      <footer className="legal-foot">
        <nav aria-label={ar ? "الصفحات القانونية" : "Legal pages"}>
          {LEGAL_LINKS[lang].map(([k, label]) => <a key={k} href={`${process.env.AGS_BASE_URL}${k}`} aria-current={k === id ? "page" : undefined}>{label}</a>)}
        </nav>
        <span>© {new Date().getFullYear()} AgroSyntra</span>
      </footer>
    </div>
  );
}

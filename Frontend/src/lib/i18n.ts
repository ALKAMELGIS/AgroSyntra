/**
 * Interface language (English / Arabic) with right-to-left layout.
 *
 * The interface is authored in English. In Arabic, one translator renders every visible interface text through the
 * dictionary in `i18n-ar.ts` (exact strings) and its patterns (texts with numbers/names inside, e.g. "Zone 3",
 * "New clear image of Pivot 2"). It runs on the rendered page — text nodes and the placeholder / title / aria-label /
 * alt attributes — so every screen, toast, chart label and dialog is covered without touching each component.
 * User data (field names, notes, crops typed by the user) never matches the dictionary and stays as written.
 * Numbers stay in Latin digits (common in the UAE). Switching language reloads the page.
 */
// the Arabic dictionary (~180 KB of source) is fetched only when Arabic is on: English never downloads it
let AR: Record<string, string> = {};
let AR_PATTERNS: [RegExp, (m: RegExpMatchArray) => string][] = [];
let ready: Promise<void> = Promise.resolve();
/** Resolves once the interface language is ready to render (the Arabic dictionary loaded, when Arabic is on). */
export const i18nReady = () => ready;

export type Lang = "en" | "ar";
const KEY = "ags.lang";

export function getLang(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "ar" || v === "en") return v;
  } catch { /* storage blocked */ }
  return typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("ar") ? "ar" : "en";
}

export function setLang(l: Lang) {
  try { localStorage.setItem(KEY, l); } catch { /* storage blocked */ }
  window.location.reload();
}

/** Translate one interface string (exact match, then patterns). Returns null when it isn't interface text. */
function tr(s: string): string | null {
  const core = s.trim();
  if (!core || core.length > 600 || !/[A-Za-z]/.test(core)) return null;
  const hit = AR[core];
  if (hit !== undefined) return hit;
  for (const [rx, fn] of AR_PATTERNS) {
    const m = core.match(rx);
    if (m) return fn(m);
  }
  return null;
}

/** For code that builds strings itself (window titles, confirm dialogs, canvas): translated when Arabic is on. */
export function t(s: string): string {
  return lang === "ar" ? tr(s) ?? s : s;
}

let lang: Lang = "en";
const done = new WeakMap<Node, string>(); // node → the Arabic text we wrote (skip our own mutations)
const ATTRS = ["placeholder", "title", "aria-label", "alt"] as const;
const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE"]);

function inSkipped(n: Node): boolean {
  for (let e = n.parentElement; e; e = e.parentElement) {
    if (SKIP.has(e.tagName) || e.hasAttribute("data-no-i18n") || e.isContentEditable) return true;
  }
  return false;
}

const orig = new WeakMap<Text, string>(); // node → its English text (for elements translated as one sentence)

/** <b>Water to apply, next {5} days</b> renders as three text nodes: translate the element's text as one sentence. */
function translateGroup(el: Element): boolean {
  const kids = el.childNodes;
  if (kids.length < 2 || kids.length > 12) return false;
  const texts: Text[] = [];
  for (const k of kids) { if (k.nodeType !== Node.TEXT_NODE) return false; texts.push(k as Text); }
  const src = texts.map((n) => (done.get(n) === n.nodeValue && orig.has(n) ? orig.get(n)! : n.nodeValue ?? "")).join("");
  if (!/[A-Za-z]/.test(src)) return false;
  const out = tr(src);
  if (out == null) return false;
  texts.forEach((n, i) => {
    orig.set(n, done.get(n) === n.nodeValue && orig.has(n) ? orig.get(n)! : n.nodeValue ?? "");
    const nv = i === 0 ? out : "";
    done.set(n, nv);
    if (n.nodeValue !== nv) n.nodeValue = nv;
  });
  return true;
}

function translateText(n: Text) {
  const v = n.nodeValue ?? "";
  if (done.get(n) === v || inSkipped(n)) return;
  const parent = n.parentElement;
  if (parent && parent.childNodes.length > 1 && translateGroup(parent)) return;
  if (!/[A-Za-z]/.test(v)) return;
  const out = tr(v);
  if (out == null) return;
  const lead = v.match(/^\s*/)![0];
  const trail = v.match(/\s*$/)![0];
  const nv = lead + out + trail;
  done.set(n, nv);
  n.nodeValue = nv;
}

function translateAttrs(e: Element) {
  for (const a of ATTRS) {
    const v = e.getAttribute(a);
    if (!v || !/[A-Za-z]/.test(v)) continue;
    const out = tr(v);
    if (out != null && out !== v) e.setAttribute(a, out);
  }
}

function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) { translateText(root as Text); return; }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (SKIP.has(el.tagName) || el.hasAttribute("data-no-i18n")) return;
  translateAttrs(el);
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) translateText(n as Text);
    else translateAttrs(n as Element);
  }
}

/** Apply the saved language: <html lang/dir>, Arabic font and the live translator. Call once before rendering. */
export function initI18n(): Lang {
  lang = getLang();
  const html = document.documentElement;
  html.lang = lang;
  html.dir = lang === "ar" ? "rtl" : "ltr";
  if (lang !== "ar") return lang;
  void import("@fontsource/ibm-plex-sans-arabic/400.css");
  void import("@fontsource/ibm-plex-sans-arabic/500.css");
  void import("@fontsource/ibm-plex-sans-arabic/600.css");
  void import("@fontsource/ibm-plex-sans-arabic/700.css");
  // dates in Arabic (month and weekday names) with Latin digits, wherever the code formats with the default locale
  const AR_LOCALE = "ar-AE-u-nu-latn";
  for (const k of ["toLocaleDateString", "toLocaleTimeString", "toLocaleString"] as const) {
    const native = Date.prototype[k];
    Date.prototype[k] = function (this: Date, loc?: Intl.LocalesArgument, opts?: Intl.DateTimeFormatOptions) {
      return native.call(this, loc ?? AR_LOCALE, opts);
    } as (typeof Date.prototype)[typeof k];
  }
  const nativeConfirm = window.confirm.bind(window);
  window.confirm = (m?: string) => nativeConfirm(m ? t(m) : m);
  const start = () => {
    walk(document.body);
    new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === "characterData") translateText(m.target as Text);
        else if (m.type === "attributes") translateAttrs(m.target as Element);
        else m.addedNodes.forEach(walk);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] });
    const titleEl = document.querySelector("title");
    if (titleEl) {
      const fix = () => { const x = tr(document.title); if (x && x !== document.title) document.title = x; };
      fix();
      new MutationObserver(fix).observe(titleEl, { childList: true, characterData: true, subtree: true });
    }
  };
  ready = import("./i18n-ar").then((m) => {
    AR = m.AR;
    AR_PATTERNS = m.AR_PATTERNS as typeof AR_PATTERNS;
    if (document.body) start();
    else document.addEventListener("DOMContentLoaded", start, { once: true });
  }).catch(() => { /* offline before the dictionary was cached: the interface stays in English */ });
  return lang;
}

export const currentLang = () => lang;

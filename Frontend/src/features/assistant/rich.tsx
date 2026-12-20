import { Fragment, type ReactNode } from "react";

/** Direction of a line from its first strong letter: Arabic → rtl, Latin → ltr (each line on its own, so mixed answers read right). */
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR = /[A-Za-z\u00C0-\u024F]/;
export function dirOf(s: string, fallback: "rtl" | "ltr" = "ltr"): "rtl" | "ltr" {
  for (const ch of s) { if (RTL.test(ch)) return "rtl"; if (LTR.test(ch)) return "ltr"; }
  return fallback;
}

/** **bold**, "- " bullets and line breaks: all the formatting the assistant uses. Text only, never HTML. */
export function rich(text: string, fallback: "rtl" | "ltr"): ReactNode {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <b key={i}>{p.slice(2, -2)}</b> : <Fragment key={i}>{p}</Fragment>));
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (!list.length) return;
    const d = dirOf(list.join(" "), fallback);
    blocks.push(<ul key={blocks.length} dir={d}>{list.map((l, i) => <li key={i} dir={dirOf(l, d)}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(?:[-•*]|\d+[.)])\s+(.*)$/);
    if (m) { list.push(m[1]); continue; }
    flush();
    // "## What to do" or a line that is only "**What to do:**": a small heading
    const h = line.match(/^\s*#{2,4}\s+(.*)$/) ?? line.match(/^\s*\*\*([^*]+)\*\*\s*$/);
    if (h) { blocks.push(<h5 key={blocks.length} dir={dirOf(h[1], fallback)}>{h[1].replace(/:$/, "")}</h5>); continue; }
    if (line.trim()) blocks.push(<p key={blocks.length} dir={dirOf(line, fallback)}>{inline(line)}</p>);
  }
  flush();
  return blocks;
}

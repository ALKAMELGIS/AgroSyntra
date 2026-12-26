// Static build of a Next.js project of this repo (the app, or the site with --cwd site), with the options the old
// `vite build` took: node scripts/build.mjs [--base /path/] [--outDir dir] [--emptyOutDir]. Writes plain files that any
// web server or static host can serve (Hostinger, GitHub Pages, nginx, the Android assets).
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const project = resolve(opt("--cwd") ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
const base = opt("--base") ?? "/";
const outDir = resolve(project, opt("--outDir") ?? "dist");
const env = { ...process.env, AGS_BASE: base.endsWith("/") ? base : `${base}/` };
// the project's own Next.js (never npx, which asks to download one when node_modules is not installed yet)
const nextBin = join(project, "node_modules", "next", "dist", "bin", "next");
if (!existsSync(nextBin)) { console.error(`Next.js is not installed in ${project}: run npm install there first`); process.exit(1); }
const r = spawnSync(process.execPath, [nextBin, "build"], { cwd: project, stdio: "inherit", env });
if (r.status !== 0) process.exit(r.status ?? 1);
const out = join(project, "out");
if (!existsSync(join(out, "index.html"))) { console.error("next build wrote no out/index.html"); process.exit(1); }
if (outDir !== out) {
  rmSync(outDir, { recursive: true, force: true });
  cpSync(out, outDir, { recursive: true });
}
console.log(`built ${project} → ${outDir} (base ${env.AGS_BASE})`);

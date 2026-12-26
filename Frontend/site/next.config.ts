import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

// one .env for the whole repo (root), as the app reads it
loadEnvConfig(join(__dirname, "..", ".."));

// where the site is served: "/" (agrosyntra.org, the PC) or below a path ("/site/" beside the app on the cloud server,
// "/AgroSyntra/" on GitHub Pages)
const base = process.env.AGS_BASE && process.env.AGS_BASE !== "/" ? process.env.AGS_BASE.replace(/\/$/, "") : "";

/** Values the browser code reads, fixed at build time (public: never a secret here). */
const PUBLIC_ENV = ["VITE_API_URL", "VITE_APP_URL", "VITE_DEMO_URL", "VITE_PUBLIC_DEMO",
  "VITE_SOCIAL_X", "VITE_SOCIAL_FACEBOOK", "VITE_SOCIAL_GITHUB", "VITE_SOCIAL_WHATSAPP", "VITE_SOCIAL_LINKEDIN"];

export default function config(phase: string): NextConfig {
  const dev = phase === PHASE_DEVELOPMENT_SERVER;
  return {
    // every page is prerendered to its own HTML file: any host serves it, and search engines read the full page
    output: dev ? undefined : "export",
    basePath: base,
    trailingSlash: true, // /privacy/index.html: served by any host (Apache, GitHub Pages, the phone app) without rewrites
    images: { unoptimized: true },
    reactStrictMode: true,
    turbopack: { root: __dirname }, // the site has its own node_modules beside the app's
    devIndicators: false,
    // development is opened as 127.0.0.1, localhost or this computer's network address (a phone on the same Wi-Fi)
    allowedDevOrigins: ["127.0.0.1", "localhost", ...Object.values(networkInterfaces()).flat().filter((n) => n && n.family === "IPv4").map((n) => n!.address)],
    agentRules: false, // no generated AGENTS.md in the project
    experimental: { agentUpgrade: false },
    typescript: { ignoreBuildErrors: true }, // `npx tsc -b` checks types, once
    env: {
      ...Object.fromEntries(PUBLIC_ENV.map((k) => [k, process.env[k] ?? ""])),
      AGS_BASE_URL: `${base}/`,
      AGS_SITE_ORIGIN: process.env.AGS_SITE_ORIGIN ?? "",
    },
    // development: live pricing from the local API on :8000, as production does through /api
    ...(dev ? { rewrites: async () => [{ source: "/api/:path*", destination: `${process.env.VITE_PROXY_TARGET ?? "http://127.0.0.1:8000"}/api/:path*` }] } : {}),
  };
}

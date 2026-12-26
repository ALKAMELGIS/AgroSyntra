import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const here = __dirname;
const repoRoot = join(here, "..");
// one .env for the whole repo (root), as before
loadEnvConfig(repoRoot);

// where the app is served: "/" (local, the PC, the server) or below a path ("/app/", "/AgroSyntra/app/")
const base = process.env.AGS_BASE && process.env.AGS_BASE !== "/" ? process.env.AGS_BASE.replace(/\/$/, "") : "";
const channelFile = join(repoRoot, "Mobile", "android", "channel.txt");
const rootsPhoto = ["webp", "jpg", "jpeg", "png"].map((x) => `roots-photo.${x}`).find((f) => existsSync(join(here, "public", f)));

/** Values the browser code reads, fixed at build time. The VITE_* names are kept so .env files and CI stay as they were. */
const PUBLIC_ENV = ["VITE_API_URL", "VITE_APP_URL", "VITE_SITE_URL", "VITE_BASEMAP_URL", "VITE_BASEMAP_ATTRIBUTION", "VITE_DEMO_URL",
  "VITE_OPEN_METEO_URL", "VITE_PUBLIC_DEMO", "VITE_RELEASE", "VITE_MAPBOX_ACCESS_TOKEN", "MAPBOX_ACCESS_TOKEN", "VITE_DEFAULT_BASEMAP"];

/** A build for a public host (GitHub Pages: AGS_PUBLIC_BUILD=1) carries no service keys, whatever the .env holds. */
const KEYS = ["VITE_MAPBOX_ACCESS_TOKEN", "MAPBOX_ACCESS_TOKEN"];
const publicValue = (k: string) => (process.env.AGS_PUBLIC_BUILD === "1" && KEYS.includes(k) ? "" : process.env[k] ?? "");

export default async function config(phase: string): Promise<NextConfig> {
  const dev = phase === PHASE_DEVELOPMENT_SERVER;
  if (dev) {
    // @ts-expect-error plain JS helper
    const { startApi } = await import("./scripts/api-autostart.mjs");
    await startApi(repoRoot);
  }
  return {
    // a static app: every page is a file, served by any host; the API is the FastAPI server
    output: dev ? undefined : "export",
    basePath: base,
    trailingSlash: false,
    images: { unoptimized: true },
    reactStrictMode: true,
    devIndicators: false,
    // development is opened as 127.0.0.1, localhost or this computer's network address (a phone on the same Wi-Fi)
    allowedDevOrigins: ["127.0.0.1", "localhost", ...Object.values(networkInterfaces()).flat().filter((n) => n && n.family === "IPv4").map((n) => n!.address)],
    agentRules: false, // no generated AGENTS.md in the project
    experimental: { agentUpgrade: false },
    typescript: { ignoreBuildErrors: true }, // `npm run typecheck` checks types (tsc -b), once
    env: {
      ...Object.fromEntries(PUBLIC_ENV.map((k) => [k, publicValue(k)])),
      AGS_BASE_URL: `${base}/`,
      AGS_CHANNEL: existsSync(channelFile) ? readFileSync(channelFile, "utf8").trim() : "",
      AGS_ROOTS_PHOTO: rootsPhoto ? `${base}/${rootsPhoto}` : "",
    },
    // development: the API on :8000 behind /api, and every other address is the app's one page (its router reads the
    // address), as the static hosts do with their fallback to index.html
    ...(dev ? { rewrites: async () => ({
      beforeFiles: [
        { source: "/api/:path*", destination: `${process.env.VITE_PROXY_TARGET ?? "http://127.0.0.1:8000"}/api/:path*` },
        // any address that is not a file (no extension), not Next.js's own and not the API
        { source: "/:path((?!api/|_next/)[^.]+)", destination: "/" },
      ],
      afterFiles: [],
      fallback: [],
    }) } : {}),
  };
}

import react from "@vitejs/plugin-react";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, type Plugin } from "vite";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

const portOpen = (port: number) =>
  new Promise<boolean>((done) => {
    const s = createConnection({ host: "127.0.0.1", port });
    s.once("connect", () => { s.destroy(); done(true); });
    s.once("error", () => done(false));
    s.setTimeout(800, () => { s.destroy(); done(false); });
  });

/** Starting the web app starts the API too (SQLite needs no database server), so `npm run dev` is the whole system.
 *  Skipped when the API already runs, when VITE_PROXY_TARGET points elsewhere, or with AGS_NO_API_AUTOSTART=1. */
function agrosyntraApi(): Plugin {
  let child: ChildProcess | null = null;
  return {
    name: "agrosyntra-api",
    apply: "serve",
    async configureServer(server) {
      if (process.env.AGS_NO_API_AUTOSTART || process.env.VITE_PROXY_TARGET) return;
      if (await portOpen(8000)) return;
      const backend = join(repoRoot, "Backend");
      const py = [join(backend, ".venv", "Scripts", "python.exe"), join(backend, ".venv", "bin", "python")].find((p) => existsSync(p));
      if (!py) {
        server.config.logger.warn("\n  AgroSyntra API: Backend/.venv is missing, so the API can't start.\n  Run: cd Backend; python -m venv .venv; .venv\\Scripts\\pip install -r requirements.txt\n");
        return;
      }
      const logs = join(repoRoot, ".local", "logs");
      mkdirSync(logs, { recursive: true });
      const out = openSync(join(logs, "api.log"), "a");
      // packages an update added: installed before the API imports them
      const deps = spawnSync(py, ["ensure_deps.py"], { cwd: backend, stdio: ["ignore", out, out], windowsHide: true });
      if (deps.status !== 0) server.config.logger.warn("  AgroSyntra API: some Python packages could not be installed; see .local/logs/api.log");
      child = spawn(py, ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"], {
        cwd: backend, stdio: ["ignore", out, out], windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: "1" },
      });
      child.on("exit", (code) => { if (code) server.config.logger.error(`  AgroSyntra API stopped (exit ${code}); see .local/logs/api.log`); child = null; });
      const stop = () => { try { child?.kill(); } catch { /* already gone */ } };
      server.httpServer?.once("close", stop);
      process.once("exit", stop);
      for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => { stop(); process.exit(0); });
      server.config.logger.info("  AgroSyntra API: starting on http://127.0.0.1:8000 (log: .local/logs/api.log)");
    },
  };
}

/** MapLibre's web worker served byte for byte. Through Vite's dev transform it gains an `import "/@vite/client"` line that
 *  some browsers refuse inside a worker, and then no GeoJSON layer (fields, the drawn AOI, notes, fleet) ever draws.
 *  The build copies the same file next to the app. */
function maplibreWorker(): Plugin {
  const file = join(fileURLToPath(new URL(".", import.meta.url)), "node_modules", "maplibre-gl", "dist", "maplibre-gl-worker.mjs");
  return {
    name: "maplibre-worker",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.split("?")[0].endsWith("/maplibre-gl-worker.js")) return next();
        res.setHeader("Content-Type", "text/javascript; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "maplibre-gl-worker.js", source: readFileSync(file) });
    },
  };
}

export default defineConfig({
  envDir: repoRoot,
  /** MAPBOX_ACCESS_TOKEN in root .env works alongside VITE_MAPBOX_ACCESS_TOKEN */
  envPrefix: ["VITE_", "MAPBOX_"],
  plugins: [react(), agrosyntraApi(), maplibreWorker()],
  // the app's announcement channel (Mobile/android/channel.txt): the GitHub Pages copy finds the server through it
  define: { __AGS_CHANNEL__: JSON.stringify(existsSync(join(repoRoot, "Mobile", "android", "channel.txt")) ? readFileSync(join(repoRoot, "Mobile", "android", "channel.txt"), "utf8").trim() : "") },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.VITE_PROXY_TARGET ?? "http://127.0.0.1:8000",
        changeOrigin: true,
        // API not reachable (still starting, or stopped): a clear answer instead of a bare "Internal Server Error"
        configure: (proxy) => {
          proxy.on("error", (_err, _req, res) => {
            const r = res as import("node:http").ServerResponse;
            if (!r || r.headersSent || typeof r.writeHead !== "function") return;
            r.writeHead(503, { "content-type": "application/json" });
            r.end(JSON.stringify({ detail: { code: "api_offline", message: "The AgroSyntra server is starting or not running. Wait a few seconds and try again (details: .local/logs/api.log)." } }));
          });
        },
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // React has its own chunk: when it sat in "charts" (recharts depends on it), every first page — sign in included —
        // downloaded the whole chart library (≈ 575 KB) before anything showed.
        manualChunks(id: string) {
          if (!id.includes("node_modules")) return undefined;
          if (/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|@remix-run)\//.test(id)) return "react";
          if (id.includes("node_modules/maplibre-gl/")) return "maplibre";
          if (/node_modules\/(recharts|d3-[^/]+|victory-vendor|internmap|decimal\.js-light|eventemitter3|recharts-scale)\//.test(id)) return "charts";
          return undefined;
        },
      },
    },
  },
});

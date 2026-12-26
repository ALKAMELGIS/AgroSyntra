// `npm run dev` is the whole system: starting the web app starts the API too (SQLite needs no database server).
// Skipped when the API already runs, when VITE_PROXY_TARGET points elsewhere, or with AGS_NO_API_AUTOSTART=1.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";

const portOpen = (port) => new Promise((done) => {
  const s = createConnection({ host: "127.0.0.1", port });
  s.once("connect", () => { s.destroy(); done(true); });
  s.once("error", () => done(false));
  s.setTimeout(800, () => { s.destroy(); done(false); });
});

let started = false;
export async function startApi(repoRoot) {
  if (started || process.env.AGS_NO_API_AUTOSTART || process.env.VITE_PROXY_TARGET) return;
  started = true;
  if (await portOpen(8000)) return;
  const backend = join(repoRoot, "Backend");
  const py = [join(backend, ".venv", "Scripts", "python.exe"), join(backend, ".venv", "bin", "python")].find((p) => existsSync(p));
  if (!py) {
    console.warn("\n  AgroSyntra API: Backend/.venv is missing, so the API can't start.\n  Run: cd Backend; python -m venv .venv; .venv\\Scripts\\pip install -r requirements.txt\n");
    return;
  }
  const logs = join(repoRoot, ".local", "logs");
  mkdirSync(logs, { recursive: true });
  const out = openSync(join(logs, "api.log"), "a");
  // packages an update added: installed before the API imports them
  const deps = spawnSync(py, ["ensure_deps.py"], { cwd: backend, stdio: ["ignore", out, out], windowsHide: true });
  if (deps.status !== 0) console.warn("  AgroSyntra API: some Python packages could not be installed; see .local/logs/api.log");
  const child = spawn(py, ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"], {
    cwd: backend, stdio: ["ignore", out, out], windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: "1" },
  });
  child.on("exit", (code) => { if (code) console.error(`  AgroSyntra API stopped (exit ${code}); see .local/logs/api.log`); });
  const stop = () => { try { child.kill(); } catch { /* already gone */ } };
  process.once("exit", stop);
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => { stop(); process.exit(0); });
  console.info("  AgroSyntra API: starting on http://127.0.0.1:8000 (log: .local/logs/api.log)");
}

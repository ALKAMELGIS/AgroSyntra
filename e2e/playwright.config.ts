import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end checks for the web app and the public site, across desktop, tablet and phone.
 * Start the stack first (API :8000, web :5173, site :5174), then:  npm test
 * DEMO_EMAIL / DEMO_PASSWORD: an account in the running database (defaults match the local demo seed).
 */
export default defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  retries: 0,
  workers: 2, // each page may hold a WebGL map; more parallel browsers starve the GPU-less CI box
  reporter: [["list"], ["html", { open: "never" }]],
  use: { reducedMotion: "reduce", trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "tablet", use: { ...devices["Desktop Chrome"], viewport: { width: 834, height: 1112 }, hasTouch: true } },
    { name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } },
  ],
});

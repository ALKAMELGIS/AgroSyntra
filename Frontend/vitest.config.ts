import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

// unit tests only (the app itself is built by Next.js)
export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { env: { AGS_BASE_URL: "/", AGS_CHANNEL: "", AGS_ROOTS_PHOTO: "" } },
});

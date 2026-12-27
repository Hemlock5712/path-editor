import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { advantageScopeAssets } from "./advantagescope-dev.ts";
import { serviceWorker } from "./sw-plugin.ts";

// The path maths lives in ../core and is imported by relative path, so Vite may serve files from it.
export default defineConfig({
  // the service worker for the installable app (see sw-plugin.ts)
  plugins: [react(), serviceWorker("public"), advantageScopeAssets()],
  server: { fs: { allow: [".", "../core", "../../bench/fields"] }, port: 5712, strictPort: false },
  preview: { port: 5713 },
  worker: { format: "es" },
  test: { include: ["test/**/*.test.ts"], environment: "node", setupFiles: ["../core/src/rustInNode.ts"] },
});

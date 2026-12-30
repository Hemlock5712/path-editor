import { defineConfig } from "vitest/config";

// the longest plan takes 20 s on a quick computer, and over 40 on a busy or slow one
export default defineConfig({ test: { include: ["test/**/*.test.ts"], testTimeout: 120_000 } });

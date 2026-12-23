#!/usr/bin/env node
// Builds rust/ for the browser and puts it where editor/core/src/rust.ts looks: editor/core/wasm/myelin_core.wasm
// (not in git). Cargo does nothing when the Rust hasn't changed. Needs `rustup target add wasm32-unknown-unknown`.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = "wasm32-unknown-unknown";
const r = spawnSync("cargo", ["build", "--release", "--lib", "--target", target], { cwd: join(root, "rust"), stdio: "inherit" });
if (r.status !== 0) {
  console.error(`build-wasm: cargo failed${r.error ? ` (${r.error.message})` : ""}. It needs Rust and \`rustup target add ${target}\`.`);
  process.exit(1);
}
mkdirSync(join(root, "editor/core/wasm"), { recursive: true });
copyFileSync(join(root, "rust/target", target, "release/myelin_core.wasm"), join(root, "editor/core/wasm/myelin_core.wasm"));

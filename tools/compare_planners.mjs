#!/usr/bin/env node
// Plans the same 5,000 drives in the native Rust library and in the browser's build of it, and compares every number of
// every path, bit for bit: `node tools/compare_planners.mjs`. Exit code 1 when any differs.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

if (!process.features?.typescript) {
  const args = ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", ...process.argv.slice(1)];
  process.exit(spawnSync(process.execPath, args, { stdio: "inherit" }).status ?? 1);
}
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
execFileSync(process.execPath, [join(root, "tools/build-wasm.mjs")], { stdio: "inherit" });
const file = join(root, "rust/target/tmp/link_plans.bin");
mkdirSync(dirname(file), { recursive: true });
execFileSync("cargo", ["run", "--release", "--example", "link_plans", "--", file], { cwd: join(root, "rust"), stdio: "inherit" });

const { RustLibrary, RustPosePlanner } = await import(pathToFileURL(join(root, "editor/core/src/rust.ts")).href);
const library = new RustLibrary(new WebAssembly.Module(readFileSync(join(root, "editor/core/wasm/myelin_core.wasm"))));
const bytes = readFileSync(file);
const all = new Float64Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
let at = 0;
const next = () => all.subarray(at + 1, (at += 1 + all[at]));
const none = new Float64Array(0);
let plans = 0, clear = 0, numbers = 0, different = 0, furthest = 0;
const millis = [], setups = [];
while (at < all.length) {
  let t = performance.now();
  const planner = new RustPosePlanner(library, [...next()]);
  setups.push(performance.now() - t);
  for (let left = next()[0]; left > 0; left--) {
    const q = next();
    const native = next();
    t = performance.now();
    let mine = none;
    try {
      const p = planner.plan({ start: [q[0], q[1], q[2]], velocity: [q[3], q[4]], goal: [q[5], q[6], q[7]], endSpeed: q[8], endTangent: q[9] });
      mine = p.numbers;
      if (p.clear) clear++;
    } catch (e) {
      if (e.name === "RustPanic" || native.length > 0) console.error(e.message);
    }
    millis.push(performance.now() - t);
    plans++;
    numbers += native.length;
    let same = mine.length === native.length;
    for (let i = 0; same && i < native.length; i++) if (!Object.is(mine[i], native[i])) same = false;
    if (!same) {
      different++;
      for (let i = 0; i < native.length; i++) furthest = Math.max(furthest, Math.abs((mine[i] ?? Infinity) - native[i]));
    }
  }
  planner.close();
}
millis.sort((a, b) => a - b);
console.log(`${plans} plans (${clear} clear), ${numbers} numbers: ${different} plans differ${different ? `, by up to ${furthest}` : ""}`);
console.log(`in WebAssembly: median ${millis[plans >> 1].toFixed(2)} ms, 99th percentile ${millis[Math.floor(plans * 0.99)].toFixed(2)}, worst ${millis.at(-1).toFixed(1)}; set-up ${Math.min(...setups).toFixed(0)} to ${Math.max(...setups).toFixed(0)} ms`);
process.exit(different ? 1 : 0);

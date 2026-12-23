// The robot's planner for tests, one kept per robot, outline and field (as compute/routeWorker.ts does).
import { readFileSync } from "node:fs";
import { RustLibrary, RustPosePlanner } from "../../core/src/index.ts";

const library = new RustLibrary(new WebAssembly.Module(readFileSync(new URL("../../core/wasm/myelin_core.wasm", import.meta.url))));
const kept = new Map<string, RustPosePlanner>();

export function plannerFor(numbers: number[]): RustPosePlanner {
  const key = numbers.join();
  const planner = kept.get(key) ?? new RustPosePlanner(library, numbers);
  kept.set(key, planner);
  return planner;
}

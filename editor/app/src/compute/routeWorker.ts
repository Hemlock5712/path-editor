// Route around's worker: loads the Rust library and keeps its planner until the field, the robot or the outline changes
// (building one takes a tenth of a second or more; a plan takes milliseconds).

import wasmUrl from "../../../core/wasm/myelin_core.wasm?url";
import { RustLibrary, RustPanic, RustPosePlanner } from "../../../core/src/index.ts";
import type { EditorPath } from "../model/project.ts";
import type { Analysis } from "./analysis.ts";
import { routeAround, type RouteOutcome, type RouteSetup } from "./route.ts";

export interface RouteRequest {
  readonly id: number;
  readonly path: EditorPath;
  readonly analysis: Analysis;
  readonly setup: RouteSetup;
}

export interface RouteResponse {
  readonly id: number;
  readonly outcome: RouteOutcome;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<RouteRequest>) => void) | null;
  postMessage(message: RouteResponse): void;
};

let module: Promise<WebAssembly.Module> | null = null;
let library: RustLibrary | null = null;
let kept: { readonly key: string; readonly planner: RustPosePlanner } | null = null;

const load = async () => WebAssembly.compile(await (await fetch(wasmUrl)).arrayBuffer());

function plannerFor(numbers: number[]): RustPosePlanner {
  const key = numbers.join();
  if (kept?.key !== key) {
    kept?.planner.close();
    kept = null;
    kept = { key, planner: new RustPosePlanner(library!, numbers) };
  }
  return kept.planner;
}

scope.onmessage = async (event) => {
  const { id, path, analysis, setup } = event.data;
  let outcome: RouteOutcome;
  try {
    library ??= new RustLibrary(await (module ??= load()));
    outcome = routeAround(path, analysis, setup, plannerFor);
  } catch (e) {
    if (e instanceof RustPanic) library = kept = null; // that copy is finished: the next route starts another
    else if (!library) module = null; // it didn't load: the next route downloads it again
    outcome = { ok: false, reason: `The planner failed: ${(e as Error).message}` };
  }
  scope.postMessage({ id, outcome });
};

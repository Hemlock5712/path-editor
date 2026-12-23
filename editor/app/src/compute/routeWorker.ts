// Route around's worker: loads the Rust library and keeps its planner until the field, the robot or the outline changes
// (building one takes a tenth of a second or more; a plan takes milliseconds).

import { rust, RustPosePlanner, type RustLibrary } from "../../../core/src/index.ts";
import type { EditorPath } from "../model/project.ts";
import type { Analysis } from "./analysis.ts";
import { loadRust } from "./loadRust.ts";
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

let kept: { readonly key: string; readonly library: RustLibrary; readonly planner: RustPosePlanner } | null = null;

function plannerFor(numbers: number[]): RustPosePlanner {
  const key = numbers.join();
  const library = rust();
  if (kept?.library !== library) kept = null; // the old one panicked, and its planner went with it
  if (kept?.key !== key) {
    kept?.planner.close();
    kept = null;
    kept = { key, library, planner: new RustPosePlanner(library, numbers) };
  }
  return kept.planner;
}

scope.onmessage = async (event) => {
  const { id, path, analysis, setup } = event.data;
  let outcome: RouteOutcome;
  try {
    await loadRust();
    outcome = routeAround(path, analysis, setup, plannerFor);
  } catch (e) {
    outcome = { ok: false, reason: `The planner failed: ${(e as Error).message}` };
  }
  scope.postMessage({ id, outcome });
};

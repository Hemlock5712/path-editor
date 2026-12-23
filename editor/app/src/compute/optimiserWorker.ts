// The optimiser's worker: runs findPath a chunk at a time so a cancel message gets through, and reports
// the best so far after each chunk (the field previews it).

import { rust, RustPosePlanner } from "../../../core/src/index.ts";
import { findPath, type FindRequest, type Found, type Progress } from "./findPath.ts";
import { loadRust } from "./loadRust.ts";

export type OptimiserRequest =
  | { readonly type: "start"; readonly id: number; readonly request: FindRequest }
  | { readonly type: "cancel"; readonly id: number };

export type OptimiserResponse =
  | ({ readonly type: "progress"; readonly id: number } & Progress)
  | { readonly type: "done"; readonly id: number; readonly found: Found }
  | { readonly type: "error"; readonly id: number; readonly message: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<OptimiserRequest>) => void) | null;
  postMessage(message: OptimiserResponse): void;
};

let cancelled = -1;

/** One planner per outline (building one takes a tenth of a second); they go with the worker, which lasts one run. */
const planners = new Map<string, RustPosePlanner>();
function plannerFor(numbers: number[]): RustPosePlanner {
  const key = numbers.join();
  const planner = planners.get(key) ?? new RustPosePlanner(rust(), numbers);
  planners.set(key, planner);
  return planner;
}

scope.onmessage = async (event) => {
  const msg = event.data;
  if (msg.type === "cancel") {
    cancelled = msg.id;
    return;
  }
  const { id } = msg;
  const failed = (e: unknown) => scope.postMessage({ type: "error", id, message: (e as Error).message });
  try {
    await loadRust();
    const run = findPath(msg.request, plannerFor, () => cancelled === id);
    const step = () => {
      try {
        const next = run.next();
        if (next.done) {
          scope.postMessage({ type: "done", id, found: next.value });
        } else {
          scope.postMessage({ type: "progress", id, ...next.value });
          setTimeout(step, 0);
        }
      } catch (e) {
        failed(e);
      }
    };
    step();
  } catch (e) {
    failed(e);
  }
};

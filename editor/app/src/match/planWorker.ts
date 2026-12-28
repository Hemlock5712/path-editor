// Finds the quickest drives between the places a robot went, and makes the example match, off the page's thread.

import { loadRust } from "../compute/loadRust.ts";
import type { Setup } from "../plan/cycles.ts";
import { exampleLog } from "./example.ts";
import type { Leg, Quickest } from "./lost.ts";
import { Planning, quickestDrive } from "./quickest.ts";

export type PlanAsk = { readonly ask: "drive"; readonly setup: Setup; readonly leg: Leg } | { readonly ask: "example"; readonly setup: Setup };

export interface PlanAnswers {
  readonly drive: Quickest | null;
  readonly example: Uint8Array<ArrayBuffer>;
}

/** The planner is kept while the robot and field stay the same: building one takes about 0.2 s. */
let kept: { key: string; plan: Planning } | null = null;

function planFor(setup: Setup): Planning {
  const key = JSON.stringify(setup);
  if (kept?.key !== key) {
    kept?.plan.close();
    kept = { key, plan: new Planning(setup) };
  }
  return kept.plan;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<{ readonly id: number; readonly input: PlanAsk }>) => void) | null;
  postMessage(message: { readonly id: number; readonly result?: unknown; readonly error?: string }): void;
};

scope.onmessage = async ({ data: { id, input } }) => {
  try {
    await loadRust();
    const plan = planFor(input.setup);
    const place = (s: { name: string; x: number; y: number; heading: number }) => ({ ...s, kind: "start" as const });
    scope.postMessage({ id, result: input.ask === "drive" ? quickestDrive(plan, input.leg) : exampleLog((from, to) => quickestDrive(plan, { from: place(from), to: place(to) })) });
  } catch (e) {
    kept = null;
    scope.postMessage({ id, error: (e as Error).message });
  }
};

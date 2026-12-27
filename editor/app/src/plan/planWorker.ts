// Plans for the Plan page off the main thread: a whole field takes seconds. One question a worker; the page ends it to cancel.

import { loadRust } from "../compute/loadRust.ts";
import type { NamedPoint } from "../model/project.ts";
import type { Question } from "./board.ts";
import { bestPerPickup, findAuto, findCycles, type Leg, type Setup } from "./cycles.ts";
import { cycleItem, pointsOf, routeItem } from "./items.ts";
import type { Spot } from "./spots.ts";
import type { ViewItem } from "./wire.ts";

export interface PlanRequest {
  readonly question: Question;
  readonly score: readonly Spot[];
  readonly pickup: readonly Spot[];
  readonly pickupSeconds: number;
  readonly scoreSeconds: number;
  readonly limitSeconds: number;
  readonly once: boolean;
  readonly setup: Setup;
}

export type PlanAnswer =
  | { readonly ok: true; readonly items: readonly ViewItem[]; readonly points: readonly NamedPoint[]; readonly failed: readonly string[]; readonly notes: readonly string[] }
  | { readonly ok: false; readonly error: string };

const MOST_SHOWN = 5;
const scope = self as unknown as { onmessage: ((e: MessageEvent<PlanRequest>) => void) | null; postMessage(a: PlanAnswer): void };

/** What the times rest on that the user should know. */
const notes = (legs: readonly Leg[], q: PlanRequest) => [
  ...(q.setup.heightMeters === undefined && legs.some((l) => l.crosses === "trench") ? ["Some of these go through the trench, which needs a robot under 22.25 in tall. Set your height to be sure."] : []),
  ...(legs.some((l) => l.crosses === "bump") ? ["Some go over the bump. How much a robot bounces there is a guess."] : []),
];

function plan(q: PlanRequest): PlanAnswer {
  const seconds = { pickup: q.pickupSeconds, score: q.scoreSeconds };
  if (q.question === "auto") {
    const { routes, failed } = findAuto(q.score, q.pickup, seconds, q.limitSeconds, q.setup, q.once);
    const best = routes.slice(0, MOST_SHOWN);
    return { ok: true, items: best.map((r, i) => routeItem(`route-${i}`, r)), points: pointsOf(best.flatMap((r) => r.stops.map((s) => s.spot))), failed, notes: notes(best.flatMap((r) => r.legs), q) };
  }
  const { cycles, failed } = findCycles(q.score, q.pickup, q.setup);
  const best = bestPerPickup(cycles).slice(0, MOST_SHOWN);
  const total = seconds.pickup + seconds.score;
  return { ok: true, items: best.map((c, i) => cycleItem(`cycle-${i}`, c, seconds, `${(c.driveSeconds + total).toFixed(2)} s`)), points: pointsOf(best.flatMap((c) => [c.score, c.pickup])), failed, notes: notes(best.flatMap((c) => [c.out, c.back]), q) };
}

scope.onmessage = async ({ data }) => {
  try {
    await loadRust();
    scope.postMessage(plan(data));
  } catch (e) {
    scope.postMessage({ ok: false, error: (e as Error).message });
  }
};

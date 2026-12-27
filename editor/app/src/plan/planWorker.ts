// Plans for the Plan page off the main thread: a whole field takes seconds. One question a worker; the page ends it to cancel.

import { loadRust } from "../compute/loadRust.ts";
import type { NamedPoint } from "../model/project.ts";
import type { Question } from "./board.ts";
import { casesOf, compare, type Comparison } from "./compare.ts";
import { bestPerPickup, findAuto, findCycles, type Leg, type Setup } from "./cycles.ts";
import { findGearing, type GearOn } from "./gearing.ts";
import { cycleItem, gearItem, pointsOf, routeItem, whatIfItems } from "./items.ts";
import type { Gear } from "./modules.ts";
import type { Spot } from "./spots.ts";
import type { WhatIf } from "./whatIf.ts";
import type { ViewItem } from "./wire.ts";

export interface PlanRequest {
  readonly question: Question;
  readonly score: readonly Spot[];
  readonly pickup: readonly Spot[];
  readonly pickupSeconds: number;
  readonly scoreSeconds: number;
  readonly limitSeconds: number;
  readonly once: boolean;
  /** Compared when the question is gearing, on this. */
  readonly gears: readonly Gear[];
  readonly gearOn: GearOn;
  /** Compared when the question is what-ifs, on this. `spots` is every spot, ticked or not: what-ifs name them. */
  readonly whatIfs: readonly WhatIf[];
  readonly withCurrent: boolean;
  readonly compareOn: GearOn;
  readonly spots: readonly Spot[];
  readonly setup: Setup;
}

export type PlanAnswer =
  | { readonly ok: true; readonly items: readonly ViewItem[]; readonly comparison?: Comparison; readonly points: readonly NamedPoint[]; readonly failed: readonly string[]; readonly notes: readonly string[] }
  | { readonly ok: false; readonly error: string };

const MOST_SHOWN = 5;
const scope = self as unknown as { onmessage: ((e: MessageEvent<PlanRequest>) => void) | null; postMessage(a: PlanAnswer): void };

/** What the times rest on that the user should know. */
const notes = (legs: readonly Leg[], q: PlanRequest) => [
  ...(q.setup.heightMeters === undefined && legs.some((l) => l.crosses === "trench") ? ["Some of these go through the trench, which needs a robot under 22.25 in tall. Set your height to be sure."] : []),
];

function plan(q: PlanRequest): PlanAnswer {
  const seconds = { pickup: q.pickupSeconds, score: q.scoreSeconds };
  if (q.question === "whatif") {
    const made = compare(casesOf(q.whatIfs, q.withCurrent, q.setup, { all: q.spots, score: q.score, pickup: q.pickup }, seconds), q.compareOn === "auto" ? { kind: "auto", limit: q.limitSeconds, once: q.once } : { kind: "pickups" });
    const routes = made.played.map((p) => p.route);
    return { ok: true, items: whatIfItems(made), comparison: made.comparison, points: pointsOf(routes.flatMap((r) => r.stops.map((s) => s.spot))), failed: made.failed, notes: notes(routes.flatMap((r) => r.legs), q) };
  }
  if (q.question === "gearing") {
    const { gears, failed } = findGearing({ gears: q.gears, on: q.gearOn, score: q.score, pickup: q.pickup, seconds, limit: q.limitSeconds, once: q.once }, q.setup);
    return { ok: true, items: gears.map((g, i) => gearItem(`gear-${i}`, g, q.gearOn)), points: pointsOf(gears.flatMap((g) => g.route.stops.map((s) => s.spot))), failed, notes: notes(gears.flatMap((g) => g.route.legs), q) };
  }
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

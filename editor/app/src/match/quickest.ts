// The quickest drive between two places the robot went, from the same planner and simulated robot as the Plan page.

import { Planning, type Legs } from "../plan/cycles.ts";
import type { Spot } from "../plan/spots.ts";
import type { Leg, Quickest } from "./lost.ts";
import { THERE_METERS, type Place } from "./cycles.ts";

export { Planning };

/** A real robot touches walls the planner keeps clear of: the nearest pose it has room at, up to this far off, metres. */
const NUDGES = [0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4];

function withRoom(plan: Legs, { name, x, y, heading }: Place): Spot | null {
  for (const d of NUDGES) {
    for (let k = 0; k < (d === 0 ? 1 : 8); k++) {
      const spot: Spot = { name, kind: "point", x: x + d * Math.cos((k * Math.PI) / 4), y: y + d * Math.sin((k * Math.PI) / 4), heading };
      if (plan.fits(spot)) return spot;
    }
  }
  return null;
}

/** Null when no clear way was found. */
export function quickestDrive(plan: Legs, { from, to }: Pick<Leg, "from" | "to">): Quickest | null {
  const [a, b] = [withRoom(plan, from), withRoom(plan, to)];
  const run = a && b && Math.hypot(a.x - b.x, a.y - b.y) > 0.3 ? plan.leg(a, b)?.run : null;
  if (!run) return null;
  const n = Math.max(2, run.t.findIndex((t) => t >= run.arriveSeconds) + 1);
  let [meters, topSpeed] = [0, 0];
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(run.x[i]! - run.x[i - 1]!, run.y[i]! - run.y[i - 1]!);
    meters += d;
    topSpeed = Math.max(topSpeed, d / (run.t[i]! - run.t[i - 1]!));
  }
  const near = (i: number, of: number) => Math.hypot(run.x[i]! - run.x[of]!, run.y[i]! - run.y[of]!) < THERE_METERS;
  let [leaves, arrives] = [0, n - 1];
  while (leaves < arrives && near(leaves + 1, 0)) leaves++;
  while (arrives > leaves && near(arrives - 1, n - 1)) arrives--;
  const cut = (v: readonly number[]) => Float64Array.from(v.slice(0, n));
  return { seconds: run.arriveSeconds, movingSeconds: run.t[arrives]! - run.t[leaves]!, meters, topSpeed, t: cut(run.t), x: cut(run.x), y: cut(run.y), heading: cut(run.heading) };
}

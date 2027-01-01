// How much fuel an auto picks up. Our depot and outpost hold 24 each (the 2026 manual, 6.3), and are empty after that. The
// middle has enough to fill the hopper every time. What partners and opponents take isn't known.

import { FAR_SPOTS, FIELD_SPOTS } from "../model/fieldPoints.ts";
import type { Route } from "./cycles.ts";
import type { Spot } from "./spots.ts";

/** What a hopper is taken to hold when nobody said: between the 40 and 80 most do. */
export const USUAL_HOPPER = 60;
/** What a depot or an outpost starts with. */
const STAGED = 24;
/** A spot this close to one of those picks up from it, metres. */
const NEAR = 1;

const STORES = [...FIELD_SPOTS, ...FAR_SPOTS].filter((s) => /(depot|outpost)$/.test(s.name));

/** What has been picked up, and how much of it from each place that runs out. */
export interface Loads {
  readonly fuel: number;
  readonly taken: Readonly<Record<string, number>>;
  /** The same for the same loads. */
  readonly key: string;
}

export const NO_LOADS: Loads = { fuel: 0, taken: {}, key: "" };

/** With one more load from this spot; the same object when there is nothing left there. */
export function loadAt(so: Loads, spot: Spot, hopper: number): Loads {
  const store = STORES.find((s) => Math.hypot(s.x - spot.x, s.y - spot.y) < NEAR)?.name;
  const before = store === undefined ? 0 : (so.taken[store] ?? 0);
  const gets = store === undefined ? hopper : Math.min(hopper, STAGED - before);
  if (gets <= 0) return so;
  const taken = store === undefined ? so.taken : { ...so.taken, [store]: before + gets };
  const fuel = so.fuel + gets;
  return { fuel, taken, key: `${fuel} ${Object.keys(taken).sort().map((k) => `${k} ${taken[k]}`).join(" ")}` };
}

/** What each pickup of a route gets, in order. What it starts with isn't counted. */
export function loadsOf(route: Route, hopper: number): number[] {
  let so = NO_LOADS;
  return route.stops.slice(1).filter((s) => s.spot.kind === "pickup").map(({ spot }) => {
    const [before, next] = [so.fuel, loadAt(so, spot, hopper)];
    so = next;
    return next.fuel - before;
  });
}

export const fuelOf = (route: Route, hopper: number) => loadsOf(route, hopper).reduce((a, b) => a + b, 0);

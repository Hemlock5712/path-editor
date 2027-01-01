// How much fuel an auto scores, from the 2026 manual, 6.3.4: 24 in each depot and each outpost, 360 or more in the middle, and
// at most 8 in a robot at the start. Every place runs out, and other robots on the field take from them too. What a robot
// takes is worked out from where it was tracked, so it is rough, and taken to be gone for us from the start: what a partner
// would have picked up is no gain for the alliance when we get there first.

import { FAR_SPOTS, FIELD_SPOTS } from "../model/fieldPoints.ts";
import { inMiddle, type Route } from "./cycles.ts";
import { partnerAt, type Burst, type Partner } from "./partners.ts";
import type { Spot } from "./spots.ts";

/** What a robot is taken to hold when nobody said: between the 40 and 80 most do. */
export const USUAL_HOPPER = 60;
/** The most a robot may start with, and what it is taken to when nobody said. */
export const MOST_PRELOAD = 8;
/** Fuel a second a robot picks up when nobody said: 5712's own, about 30 in 3 s. */
export const PICKUP_PER_SECOND = 10;
/** And shoots: 5712's usual burst at Mason was 32 in 7 s. It may have been collecting for some of that, so it may be quicker. */
export const SCORE_PER_SECOND = 32 / 7;
/** What a depot or an outpost starts with. */
const STAGED = 24;
/** The least there is in the middle, in three parts across the field. Even parts are a guess. */
const MIDDLE_PART = 360 / 3;
/** The middle one of the three reaches this far from the centre, metres: halfway to the spots either side. */
const MIDDLE_EDGE = 1.25;
/** A robot this close to a depot's or an outpost's spot picks up there, metres, when it is there this long, seconds. */
const NEAR = 1;
const STAYS = 0.5;
/** The times looked at are this far apart, seconds. */
const LOOK = 0.1;

const STORES = [...FIELD_SPOTS, ...FAR_SPOTS].filter((s) => /(depot|outpost)$/.test(s.name));

interface Place {
  readonly name: string;
  readonly holds: number;
}

/** Where the fuel at a point comes from; undefined for a spot of the user's that is somewhere else, which never runs out. */
function placeAt(at: { readonly x: number; readonly y: number }): Place | undefined {
  const store = STORES.find((s) => Math.hypot(s.x - at.x, s.y - at.y) < NEAR);
  if (store) return { name: store.name, holds: STAGED };
  if (inMiddle([at]).length === 0) return undefined;
  return { name: at.y > MIDDLE_EDGE ? "upper middle" : at.y < -MIDDLE_EDGE ? "lower middle" : "middle", holds: MIDDLE_PART };
}

/** What has been picked up, and how much is gone from each place. */
export interface Loads {
  readonly fuel: number;
  readonly taken: Readonly<Record<string, number>>;
  /** In the robot now, with what it started with. */
  readonly aboard: number;
  /** The same for the same loads. */
  readonly key: string;
}

const loads = (fuel: number, taken: Loads["taken"], aboard = 0): Loads => ({ fuel, taken, aboard, key: `${fuel} ${aboard} ${Object.keys(taken).sort().map((k) => `${k} ${taken[k]}`).join(" ")}` });

export const NO_LOADS: Loads = loads(0, {});

/** With this much in the robot; `emptied`, once it has scored it. */
export const holding = (so: Loads, aboard: number): Loads => loads(so.fuel, so.taken, aboard);
export const emptied = (so: Loads): Loads => holding(so, 0);

/** With one more load from this spot, `most` at most; the same object when there is nothing left there, or no room. */
export function loadAt(so: Loads, spot: Spot, hopper: number, most = Infinity): Loads {
  const place = placeAt(spot);
  const before = place ? (so.taken[place.name] ?? 0) : 0;
  const gets = Math.min(hopper - so.aboard, most, place ? place.holds - before : Infinity);
  if (gets <= 0) return so;
  return loads(so.fuel + gets, place ? { ...so.taken, [place.name]: before + gets } : so.taken, so.aboard + gets);
}

/** How long a robot that takes this long for a full load is at it for `fuel`. */
export const secondsFor = (fuel: number, fullLoadSeconds: number, hopper: number) => (fullLoadSeconds * fuel) / hopper;

/** What each pickup of a route gets, in order, up to the last time it scores. What it starts with isn't one, but takes up room. */
export function loadsOf(route: Route, hopper: number, gone: Loads = NO_LOADS, preload = 0): number[] {
  let so = holding(gone, preload);
  const last = route.stops.map((s) => s.spot.kind).lastIndexOf("score");
  const out: number[] = [];
  route.stops.slice(0, last + 1).forEach(({ spot, most }, i) => {
    if (spot.kind === "score") so = emptied(so);
    if (spot.kind !== "pickup" || i === 0) return;
    const before = so.fuel;
    so = loadAt(so, spot, hopper, most);
    out.push(so.fuel - before);
  });
  return out;
}

export const fuelOf = (route: Route, hopper: number, gone: Loads = NO_LOADS, preload = 0) => loadsOf(route, hopper, gone, preload).reduce((a, b) => a + b, 0);

/** What a route takes from each place, up to the last time it scores. From a spot that never runs out it is under that spot's name. */
export function takenOn(route: Route, hopper: number, gone: Loads = NO_LOADS, preload = 0): Record<string, number> {
  const loaded = loadsOf(route, hopper, gone, preload);
  const out: Record<string, number> = {};
  route.stops.slice(1).filter((s) => s.spot.kind === "pickup").slice(0, loaded.length).forEach(({ spot }, i) => {
    const name = placeAt(spot)?.name ?? `spot ${spot.name}`;
    out[name] = (out[name] ?? 0) + loaded[i]!;
  });
  return out;
}

/** Fuel a second it shoots, by its tracked bursts; null where they say nothing. */
export function shootsPerSecond(bursts: readonly Pick<Burst, "from" | "to" | "scored">[]): number | null {
  const [fuel, seconds] = [sum(bursts.map((b) => b.scored)), sum(bursts.map((b) => b.to - b.from))];
  return fuel > 0 && seconds > 0 ? fuel / seconds : null;
}

/** What one tracked robot takes, by place, and the depots and outposts it may have been at with nobody looking. */
export interface Takes {
  readonly from: Readonly<Record<string, number>>;
  readonly unsure: readonly string[];
}

const sum = (of: readonly number[]) => of.reduce((a, b) => a + b, 0);

/** What it scores in all, by its bursts; null when its shots weren't tracked. */
export const scoredBy = (p: Pick<Partner, "fuel">) =>
  p.fuel.length === 0 ? null : { scored: sum(p.fuel.map((b) => b.scored)), low: sum(p.fuel.map((b) => b.low)), high: sum(p.fuel.map((b) => b.high)) };

export function takesOf(p: Pick<Partner, "path" | "fuel" | "takes">): Takes {
  if (p.takes) return { from: p.takes, unsure: [] };
  const stay = new Map<string, number>();
  const unsure = new Set<string>();
  let [visits, since] = [0, 0];
  const end = p.path.at(-1)!.t;
  for (let i = 0; i * LOOK <= end + 1e-9; i++) {
    const at = partnerAt(p, i * LOOK);
    if (!at.seen) for (const s of STORES) if (Math.hypot(s.x - at.x, s.y - at.y) < NEAR + at.off) unsure.add(s.name);
    const place = placeAt(at);
    if (place && (at.seen || place.holds !== STAGED)) stay.set(place.name, (stay.get(place.name) ?? 0) + LOOK);
    // each time it goes to the middle
    since = place?.holds === MIDDLE_PART ? since + LOOK : 0;
    if (since >= STAYS && since < STAYS + LOOK) visits++;
  }
  const from: Record<string, number> = {};
  const isStore = (name: string) => STORES.some((s) => s.name === name);
  for (const [name, seconds] of stay) if (isStore(name) && seconds >= STAYS - 1e-9) from[name] = STAGED;
  const scored = scoredBy(p);
  // all it scores that it didn't start with or get elsewhere; not tracked: a usual load each time
  const swept = visits === 0 ? 0 : scored ? Math.max(0, scored.scored - MOST_PRELOAD - sum(Object.values(from))) : visits * USUAL_HOPPER;
  const parts = [...stay].filter(([name]) => !isStore(name));
  const seconds = sum(parts.map(([, s]) => s));
  for (const [name, s] of parts) {
    const gets = Math.min(MIDDLE_PART, Math.round((swept * s) / seconds));
    if (gets > 0) from[name] = gets;
  }
  return { from, unsure: [...unsure].filter((name) => !(name in from)) };
}

/** What is gone when these robots have taken theirs. */
export function goneTo(robots: readonly Pick<Partner, "path" | "fuel" | "takes">[]): Loads {
  const taken: Record<string, number> = {};
  for (const { from } of robots.map(takesOf)) for (const [name, n] of Object.entries(from)) if (!name.startsWith("spot ")) taken[name] = Math.min(name.includes("middle") ? MIDDLE_PART : STAGED, (taken[name] ?? 0) + n);
  return loads(0, taken);
}

/** What is left at a place, of what it had. */
export const leftAt = (gone: Loads, name: string) => (name.includes("middle") ? MIDDLE_PART : STAGED) - (gone.taken[name] ?? 0);

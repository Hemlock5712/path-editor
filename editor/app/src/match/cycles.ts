// Splits a match into cycles, the same way for every game: the robot drives, picks up, drives and scores. Where it picked up
// and scored comes from what the robot code said it was doing, or else from the project's own spots.

import type { Spot } from "../plan/spots.ts";
import { indexAt, type Match, type Period, type Track } from "./readMatch.ts";

export type StepKind = "drive" | "pickup" | "score";

/** Somewhere the robot stopped to do something, or started from. */
export interface Place {
  readonly name: string;
  readonly kind: "pickup" | "score" | "start";
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}

export interface Step {
  readonly kind: StepKind;
  readonly from: number;
  readonly to: number;
  /** Where it was, or where a drive was going. */
  readonly place: Place;
  /** Where a drive set off from; null for a stop. */
  readonly origin: Place | null;
  /** Who drove: the one who did for longest. */
  readonly by: "myelin" | "driver";
}

export interface Cycle {
  /** "Auto 1", or "1" from teleop's first. */
  readonly name: string;
  readonly mode: Period["mode"];
  readonly from: number;
  readonly to: number;
  readonly steps: readonly Step[];
}

/** How near a spot counts as being at it, metres. */
export const NEAR_METERS = 0.9;
/** Slower than this is stopping there, m/s. Faster past a pickup counts only right over it, as robots pick up on the move. */
export const STOPPING = 0.6;
const OVER_METERS = 0.35;
/** Slower than this is standing still, m/s, and it has arrived when it is this near where it stands, metres. */
const STILL = 0.12;
export const THERE_METERS = 0.03;
/** Back at the same place within this long is still the same stop, seconds. */
const SAME_STOP_SECONDS = 1;
/** Stops this near each other are the same place, when there is no spot there, metres. */
const SAME_PLACE_METERS = 1.2;

interface Stop {
  readonly kind: "pickup" | "score";
  readonly spot: Spot | null;
  from: number;
  to: number;
}

/** The speed at each pose, m/s, over about a tenth of a second so that a noisy pose doesn't look like driving. */
export function speeds({ t, x, y }: Track): Float64Array {
  const out = new Float64Array(t.length);
  let a = 0;
  let b = 0;
  for (let i = 0; i < t.length; i++) {
    while (a < i && t[i]! - t[a + 1]! >= 0.05) a++;
    while (b < t.length - 1 && t[b]! - t[i]! < 0.05) b++;
    const dt = t[b]! - t[a]!;
    // a gap or a jump in the pose is a reset or a camera's correction
    const v = dt > 0 ? Math.hypot(x[b]! - x[a]!, y[b]! - y[a]!) / dt : 0;
    out[i] = v < 8 ? v : 0;
  }
  return out;
}

/** What a step the robot code names is. */
function kindSaid(what: string): Stop["kind"] | null {
  if (/score|shoot|shot|fire|place|deposit/i.test(what)) return "score";
  return /pick|intak|collect|load|grab|feed/i.test(what) ? "pickup" : null;
}

function stopsSaid(match: Match, period: Period, spots: readonly Spot[]): Stop[] {
  const { track } = match;
  return match.said!.flatMap((s): Stop[] => {
    const kind = kindSaid(s.what);
    const [from, to] = [Math.max(s.from, period.from), Math.min(s.to, period.to)];
    if (!kind || to - from < 0.05) return [];
    const i = indexAt(track.t, (from + to) / 2);
    const near = spots
      .filter((q) => q.kind === kind)
      .map((q) => ({ q, d: Math.hypot(q.x - track.x[i]!, q.y - track.y[i]!) }))
      .sort((a, b) => a.d - b.d)[0];
    return [{ kind, spot: near && near.d < NEAR_METERS ? near.q : null, from, to }];
  });
}

/** Of a slow part, from when the robot is where it comes to stand until it leaves there; all of it if it never stands. */
function standing({ x, y }: Track, speed: Float64Array, from: number, to: number): [number, number] {
  let [first, last] = [from, to];
  while (first < to && speed[first]! >= STILL) first++;
  if (first === to) return [from, to];
  while (speed[last]! >= STILL) last--;
  const near = (i: number, of: number) => Math.hypot(x[i]! - x[of]!, y[i]! - y[of]!) < THERE_METERS;
  let [a, b] = [first, last];
  while (a > from && near(a - 1, first)) a--;
  while (b < to && near(b + 1, last)) b++;
  return [a, b];
}

function stopsAtSpots({ track }: Match, speed: Float64Array, period: Period, spots: readonly Spot[]): Stop[] {
  const out: Stop[] = [];
  const at = spots.filter((s) => s.kind !== "point");
  let visit: { spot: Spot; first: number; last: number; slowFrom: number; slowTo: number; nearest: number; nearestAt: number } | null = null;
  const leave = () => {
    if (!visit) return;
    const { spot, slowFrom, slowTo, nearest, nearestAt } = visit;
    const over = spot.kind === "pickup" && nearest < OVER_METERS;
    if (slowFrom >= 0) {
      const [from, to] = standing(track, speed, slowFrom, slowTo);
      out.push({ kind: spot.kind as Stop["kind"], spot, from: track.t[from]!, to: track.t[to]! });
    } else if (over) out.push({ kind: "pickup", spot, from: track.t[nearestAt]!, to: track.t[nearestAt]! });
    visit = null;
  };
  for (let i = indexAt(track.t, period.from); i < track.t.length && track.t[i]! <= period.to; i++) {
    let spot: Spot | null = null;
    let d = NEAR_METERS;
    for (const s of at) {
      const far = Math.hypot(s.x - track.x[i]!, s.y - track.y[i]!);
      if (far < d) [spot, d] = [s, far];
    }
    if (visit && visit.spot !== spot) leave();
    if (!spot) continue;
    visit ??= { spot, first: i, last: i, slowFrom: -1, slowTo: -1, nearest: Infinity, nearestAt: i };
    if (d < visit.nearest) [visit.nearest, visit.nearestAt] = [d, i];
    if (speed[i]! < STOPPING) {
      if (visit.slowFrom < 0) visit.slowFrom = i;
      visit.slowTo = i;
    }
  }
  leave();
  return out;
}

/** A robot left standing at its last stop until the end was done long before: that one takes as long as the rest do. */
function lastStop(stops: Stop[], all: readonly Stop[], end: number): Stop[] {
  const last = stops.at(-1);
  if (!last || end - last.to > 0.5) return stops;
  const rest = all.filter((s) => s.kind === last.kind && s !== last).map((s) => s.to - s.from);
  if (rest.length > 0) last.to = Math.min(last.to, last.from + middle(rest));
  return stops;
}

/** Stops at one place with next to nothing between are one stop. */
function joined(stops: readonly Stop[]): Stop[] {
  const out: Stop[] = [];
  for (const s of stops) {
    const last = out.at(-1);
    if (last && last.kind === s.kind && last.spot === s.spot && s.from - last.to < SAME_STOP_SECONDS) last.to = s.to;
    else out.push({ ...s });
  }
  return out;
}

const middle = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;

/** Where the stops really were: the middle one of all those at a spot, or of those near each other. */
function placesOf(stops: readonly Stop[], track: Track): Map<Stop, Place> {
  const groups: { stops: Stop[]; x: number[]; y: number[]; heading: number[] }[] = [];
  for (const s of stops) {
    // half-way through: it has arrived, and not yet turned to go
    const i = indexAt(track.t, (s.from + s.to) / 2);
    const [x, y] = [track.x[i]!, track.y[i]!];
    let g = groups.find((q) => {
      const [first] = q.stops as [Stop];
      return first.kind === s.kind && first.spot === s.spot && (s.spot || Math.hypot(q.x[0]! - x, q.y[0]! - y) < SAME_PLACE_METERS);
    });
    if (!g) groups.push((g = { stops: [], x: [], y: [], heading: [] }));
    g.stops.push(s);
    g.x.push(x);
    g.y.push(y);
    g.heading.push(track.heading[i]!);
  }
  const out = new Map<Stop, Place>();
  const unnamed = { pickup: 0, score: 0 };
  for (const g of groups) {
    const { kind, spot } = g.stops[0]!;
    const place = {
      name: spot ? spot.name.charAt(0).toUpperCase() + spot.name.slice(1) : `${kind === "pickup" ? "Pickup" : "Scoring"} place ${++unnamed[kind]}`,
      kind,
      x: middle([...g.x]),
      y: middle([...g.y]),
      heading: g.heading[g.heading.length >> 1]!,
    };
    for (const s of g.stops) out.set(s, place);
  }
  return out;
}

/** The match's cycles in order: each from the end of the last one's scoring to the end of its own. */
export function cyclesOf(match: Match, spots: readonly Spot[]): Cycle[] {
  const speed = speeds(match.track);
  const found = match.periods.map((period) => ({ period, stops: joined(match.said ? stopsSaid(match, period, spots) : stopsAtSpots(match, speed, period, spots)) }));
  if (!match.said) for (const f of found) lastStop(f.stops, found.flatMap((q) => q.stops), f.period.to);
  const places = placesOf(found.flatMap((f) => f.stops), match.track);
  const driver = (from: number, to: number): Step["by"] => {
    const by = match.myelin.reduce((n, m) => n + Math.max(0, Math.min(m.to, to) - Math.max(m.from, from)), 0);
    return by > (to - from) / 2 ? "myelin" : "driver";
  };
  const cycles: Cycle[] = [];
  const count = { auto: 0, teleop: 0 };
  for (const { period, stops } of found) {
    let from = period.from;
    const start = indexAt(match.track.t, period.from);
    let origin: Place = { name: "Start", kind: "start", x: match.track.x[start]!, y: match.track.y[start]!, heading: match.track.heading[start]! };
    let steps: Step[] = [];
    stops.forEach((s, i) => {
      const place = places.get(s)!;
      const left = steps.at(-1)?.to ?? from;
      if (s.from > left) steps.push({ kind: "drive", from: left, to: s.from, place, origin, by: driver(left, s.from) });
      steps.push({ kind: s.kind, from: s.from, to: s.to, place, origin: null, by: driver(s.from, s.to) });
      origin = place;
      // a cycle ends with its last score before the next pickup
      if (s.kind !== "score" || stops[i + 1]?.kind === "score") return;
      if (steps.some((q) => q.kind === "pickup")) {
        const n = ++count[period.mode];
        cycles.push({ name: period.mode === "auto" ? `Auto ${n}` : String(n), mode: period.mode, from, to: s.to, steps });
      }
      from = s.to;
      steps = [];
    });
  }
  return cycles;
}

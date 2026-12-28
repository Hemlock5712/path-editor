// Where a match's time went. Each drive is compared with the quickest one Myelin finds between the two places the robot really
// went, whoever was driving; each stop with the team's own quicker ones, as only they know how long theirs take.

import { speeds, type Cycle, type Place, type Step } from "./cycles.ts";
import { indexAt, type Match } from "./readMatch.ts";

/** Waiting: it stood still. Slow: the right way, not as fast. Longer: a wider way round. */
export type Cause = "wait" | "slow" | "longer";

/** The quickest drive between two places, sampled in time. */
export interface Quickest {
  readonly seconds: number;
  /** Without creeping off and in: from leaving where it stood to being where it will stand, as stops seen from the pose are. */
  readonly movingSeconds: number;
  readonly meters: number;
  readonly topSpeed: number;
  readonly t: Float64Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly heading: Float64Array;
}

export interface Leg {
  readonly key: string;
  readonly from: Place;
  readonly to: Place;
}

export interface TimedStep extends Step {
  readonly seconds: number;
  /** What it could have taken; null when there is nothing to compare with. */
  readonly quickest: number | null;
  /** The quickest drive, where one was found. */
  readonly drive: Quickest | null;
  readonly lost: number;
  readonly cause: Cause | null;
  readonly meters: number;
  readonly topSpeed: number;
  /** The furthest from the quickest way, metres. */
  readonly wideMeters: number;
}

export interface TimedCycle extends Omit<Cycle, "steps"> {
  readonly steps: readonly TimedStep[];
  readonly seconds: number;
  readonly quickest: number;
  readonly lost: number;
}

/** The same loss, at the same place, across the match. */
export interface Loss {
  readonly key: string;
  readonly cause: Cause;
  readonly kind: Step["kind"];
  readonly place: Place;
  readonly lost: number;
  readonly steps: readonly { readonly cycle: number; readonly step: TimedStep }[];
}

export interface Review {
  readonly cycles: readonly TimedCycle[];
  readonly lost: number;
  /** The biggest first. */
  readonly losses: readonly Loss[];
  /** Seconds a cycle takes when nothing is lost, and how many more of them the lost time would fit. */
  readonly quickest: number;
  readonly more: number;
  /** The quickest cycle really driven. */
  readonly best: number;
}

/** Less than this isn't worth a word, seconds. */
const LEAST = 0.2;
/** Slower than this is standing still, m/s. */
const STILL = 0.12;

const placeKey = (p: Place) => `${p.kind} ${p.name}`;
export const legKey = (from: Place, to: Place) => `${placeKey(from)} > ${placeKey(to)}`;

/** Every different drive in the match, the most driven first. */
export function legsOf(cycles: readonly Cycle[]): Leg[] {
  const legs = new Map<string, { leg: Leg; n: number }>();
  for (const s of cycles.flatMap((c) => c.steps)) {
    if (!s.origin) continue;
    // two starts are two places
    const from = s.origin.kind === "start" ? { ...s.origin, name: `Start ${s.origin.x.toFixed(1)}, ${s.origin.y.toFixed(1)}` } : s.origin;
    const key = legKey(from, s.place);
    const had = legs.get(key);
    if (had) had.n++;
    else legs.set(key, { leg: { key, from, to: s.place }, n: 1 });
  }
  return [...legs.values()].sort((a, b) => b.n - a.n).map((l) => l.leg);
}

const keyOf = (s: Step) => legsOf([{ name: "", mode: "auto", from: 0, to: 0, steps: [s] }])[0]?.key ?? "";

/** What the team does at its quicker: a quarter of the way up from the quickest, so one lucky one doesn't set it. */
function quicker(seconds: readonly number[]): number {
  const s = [...seconds].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 4)]!;
}

/** The nearest a point comes to a drive, metres. */
function offRoute(d: Quickest, x: number, y: number): number {
  let best = Infinity;
  for (let i = 1; i < d.x.length; i++) {
    const [ax, ay] = [d.x[i - 1]!, d.y[i - 1]!];
    const [vx, vy] = [d.x[i]! - ax, d.y[i]! - ay];
    const f = Math.min(1, Math.max(0, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1)));
    best = Math.min(best, Math.hypot(x - ax - f * vx, y - ay - f * vy));
  }
  return best;
}

export function reviewOf(match: Match, cycles: readonly Cycle[], drives: ReadonlyMap<string, Quickest | null>): Review {
  const { t, x, y } = match.track;
  const speed = speeds(match.track);
  const all = cycles.flatMap((c) => c.steps);
  const stops = (of: (s: Step) => boolean) => all.filter((s) => s.kind !== "drive" && of(s)).map((s) => s.to - s.from);
  const byLeg = new Map<string, number[]>();
  for (const s of all) if (s.kind === "drive") byLeg.set(keyOf(s), [...(byLeg.get(keyOf(s)) ?? []), s.to - s.from]);

  const time = (s: Step): TimedStep => {
    const seconds = s.to - s.from;
    let [meters, topSpeed, still, wideMeters] = [0, 0, 0, 0];
    const drive = s.kind === "drive" ? (drives.get(keyOf(s)) ?? null) : null;
    const [a, b] = [indexAt(t, s.from), indexAt(t, s.to)];
    for (let i = a + 1; i <= b; i++) {
      const step = Math.hypot(x[i]! - x[i - 1]!, y[i]! - y[i - 1]!);
      if (step < 0.5) meters += step;
      topSpeed = Math.max(topSpeed, speed[i]!);
      if (speed[i]! < STILL && t[i]! - s.from > 0.2 && s.to - t[i]! > 0.2) still += t[i]! - t[i - 1]!;
      if (drive && i % 3 === 0) wideMeters = Math.max(wideMeters, offRoute(drive, x[i]!, y[i]!));
    }
    let quickest: number | null;
    if (s.kind === "drive") {
      const same = byLeg.get(keyOf(s))!;
      quickest = drive ? (match.said ? drive.seconds : drive.movingSeconds) : same.length > 1 ? Math.min(...same) : null;
    } else {
      const here = stops((q) => q.kind === s.kind && q.place === s.place);
      const those = here.length >= 3 ? here : stops((q) => q.kind === s.kind);
      quickest = those.length > 1 ? quicker(those) : null;
    }
    const over = quickest === null ? 0 : seconds - quickest;
    const lost = over < LEAST ? 0 : over;
    let cause: Cause | null = null;
    if (lost > 0) {
      const wider = drive ? Math.max(0, meters / drive.meters - 1) * drive.seconds : 0;
      cause = s.kind !== "drive" || still > lost / 2 ? "wait" : wider > lost / 2 ? "longer" : "slow";
    }
    return { ...s, seconds, quickest, drive, lost, cause, meters, topSpeed, wideMeters };
  };

  const timed = cycles.map((c): TimedCycle => {
    const steps = c.steps.map(time);
    return { ...c, steps, seconds: c.to - c.from, quickest: steps.reduce((n, s) => n + s.seconds - s.lost, 0), lost: steps.reduce((n, s) => n + s.lost, 0) };
  });
  const losses = new Map<string, { -readonly [K in keyof Loss]: Loss[K] extends readonly (infer E)[] ? E[] : Loss[K] }>();
  timed.forEach((c, cycle) => {
    for (const step of c.steps) {
      if (!step.cause) continue;
      const key = `${step.cause} ${step.kind} ${placeKey(step.place)}`;
      const l = losses.get(key) ?? { key, cause: step.cause, kind: step.kind, place: step.place, lost: 0, steps: [] };
      l.lost += step.lost;
      l.steps.push({ cycle, step });
      losses.set(key, l);
    }
  });
  const lost = timed.reduce((n, c) => n + c.lost, 0);
  const quickest = timed.length > 0 ? timed.reduce((n, c) => n + c.quickest, 0) / timed.length : 0;
  return {
    cycles: timed,
    lost,
    losses: [...losses.values()].sort((a, b) => b.lost - a.lost),
    quickest,
    more: quickest > 0 ? Math.floor(lost / quickest) : 0,
    best: Math.min(...timed.map((c) => c.seconds)),
  };
}

const KIND = { drive: "Drive to", pickup: "Pick up at", score: "Score at" };
export const stepName = (s: Pick<Step, "kind" | "place">) => `${KIND[s.kind]} ${s.place.name}`;

export function lossName({ cause, kind, place }: Pick<Loss, "cause" | "kind" | "place">): string {
  if (cause === "wait") return kind === "drive" ? `Stopped on the way to ${place.name}` : `Waiting at ${place.name}`;
  return `${cause === "slow" ? "Slow drive" : "Longer way"} to ${place.name}`;
}

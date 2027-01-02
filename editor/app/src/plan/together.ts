// Autos teams already have, run together: which sets keep out of each other's way, and which of those score the most.
//
// Two robots collide when they are nearer than their bumpers allow whichever way they face, both where they were seen. Of
// pairs that really played together at two 2026 events 3 to 4% do by this, and of any two autos 28 to 38%. Whether they "could" touch
// (conflicts.ts) says little here: it is true of 63 to 78% of pairs that really played.

import { mirrorPartner, partnerAt, type Partner } from "./partners.ts";
import { takesOf } from "./fuel.ts";
import { FIELD_SPOTS } from "../model/fieldPoints.ts";
import { SEASON } from "../season/current.ts";
import type { Meeting, Touch } from "./conflicts.ts";
import { AUTO_SECONDS } from "./teamMap.ts";

/** Places are looked at this far apart, seconds, until autos are over. */
const LOOK = 0.05;
const LOOKS = Math.round(AUTO_SECONDS / LOOK) + 1;
/** How late or early one may be for a near miss, looks: half a second. */
const LATE = 10;
/** Waits tried to get out of the way, seconds. */
const WAITS = [0.5, 1, 1.5, 2, 3, 4, 5];
/** The sets that collide for which a fix is looked for, the most fuel first. */
const MOST_FIXED = 60;

export interface Scored {
  readonly mid: number;
  readonly low: number;
  readonly high: number;
}

/** An auto one robot could run. */
export interface RunAuto {
  readonly id: string;
  readonly team: string;
  readonly robot: Partner;
  /** In how many matches it was run; 0 for one given as a path. */
  readonly runs: number;
  /** Null when its shots weren't tracked. */
  readonly scored: Scored | null;
  /** It waits this long before it starts, seconds. */
  readonly wait: number;
}

/** How two robots get on. */
export interface Pair {
  /** Seconds they are in the same place. */
  readonly collides: number;
  /** When that begins. */
  readonly from: number;
  /** Between their centres at the closest, metres, and when. */
  readonly closest: number;
  readonly t: number;
}

export type Verdict = "collides" | "close" | "clear";

export interface Together {
  readonly autos: readonly RunAuto[];
  readonly pairs: readonly (Pair & { readonly of: readonly [number, number]; readonly verdict: Verdict })[];
  readonly verdict: Verdict;
  /** What they score, less what two of them would pick up at the same place. Robots whose shots weren't tracked aren't in it. */
  readonly fuel: number;
  readonly low: number;
  readonly shared: number;
  /** Between the two nearest, metres. */
  readonly room: number;
}

export type RankBy = "fuel" | "low" | "room" | "runs" | "least";

export interface Asked {
  /** The autos each robot of the alliance may run: one team's, several teams', or everybody's. */
  readonly robots: readonly (readonly RunAuto[])[];
  readonly rankBy: RankBy;
  /** The most trouble a set may have. */
  readonly allow: Verdict;
  /** Only the best set for each group of teams. */
  readonly oneEach: boolean;
  readonly most: number;
}

/** A set that collides, and the least that gets one of them out of the way. */
export interface Fix {
  readonly before: Together;
  readonly after: Together;
  /** Which robot changes. */
  readonly who: number;
  readonly wait: number;
  readonly mirrored: boolean;
}

export interface Answer {
  readonly sets: readonly Together[];
  readonly fixes: readonly Fix[];
  /** Sets looked at, and how many of them collide, come close and are clear. */
  readonly counts: Readonly<Record<Verdict, number>>;
}

/** The same auto, started later. What it would shoot after the end isn't scored. */
export function later(a: RunAuto, wait: number): RunAuto {
  const first = a.robot.path[0]!;
  const path = [{ ...first, t: 0 }, ...a.robot.path.map((p) => ({ ...p, t: p.t + wait }))];
  const kept = (b: Partner["fuel"][number]) => (b.to + wait <= AUTO_SECONDS ? 1 : b.to > b.from ? Math.max(0, (AUTO_SECONDS - b.from - wait) / (b.to - b.from)) : 0);
  const fuel = a.robot.fuel.map((b) => ({ ...b, from: b.from + wait, to: b.to + wait, scored: b.scored * kept(b) }));
  const sum = (of: Partner["fuel"]) => of.reduce((n, b) => n + b.scored, 0);
  const part = sum(a.robot.fuel) > 0 ? sum(fuel) / sum(a.robot.fuel) : 1;
  return { ...a, wait: a.wait + wait, robot: { ...a.robot, path, fuel }, scored: a.scored && { mid: a.scored.mid * part, low: a.scored.low * part, high: a.scored.high * part } };
}

/** The same from the other side, which it is taken to score as much from. */
export const otherSide = (a: RunAuto): RunAuto => ({ ...a, robot: mirrorPartner(a.robot) });

/** A path somebody gave, not one that was tracked: it is known between its points too. */
export function filledIn(path: readonly (readonly number[])[]): number[][] {
  return path.flatMap((p, i) => {
    const next = path[i + 1];
    const parts = next ? Math.max(1, Math.ceil(next[0]! - p[0]!)) : 1;
    return Array.from({ length: parts }, (_, k) => p.map((v, j) => (next ? v + (k / parts) * (next[j]! - v) : v)));
  });
}

interface Sampled {
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly seen: Uint8Array;
}
const samples = new WeakMap<Partner, Sampled>();
function sampled(p: Partner): Sampled {
  let s = samples.get(p);
  if (!s) {
    const at = Array.from({ length: LOOKS }, (_, i) => partnerAt(p, i * LOOK));
    const [x, y] = [Float64Array.from(at, (q) => q.x), Float64Array.from(at, (q) => q.y)];
    samples.set(p, (s = { x, y, seen: Uint8Array.from(at, (q) => Number(q.seen)) }));
  }
  return s;
}

/** Nearer than this their bumpers overlap whichever way they face; within `corners`, only with their corners to each other. */
const reach = (a: Partner, b: Partner) => ({
  sides: (Math.min(a.lengthMeters, a.widthMeters) + Math.min(b.lengthMeters, b.widthMeters)) / 2,
  corners: (Math.hypot(a.lengthMeters, a.widthMeters) + Math.hypot(b.lengthMeters, b.widthMeters)) / 2,
});

/** How two autos get on, `late` looks of b's after a's. */
export function pairOf(a: Partner, b: Partner, late = 0): Pair {
  const [p, q] = [sampled(a), sampled(b)];
  const sides = reach(a, b).sides ** 2;
  let [closest, t, collides, from] = [Infinity, 0, 0, 0];
  for (let i = 0; i < LOOKS; i++) {
    const j = Math.max(0, Math.min(LOOKS - 1, i - late));
    const d = (p.x[i]! - q.x[j]!) ** 2 + (p.y[i]! - q.y[j]!) ** 2;
    if (d < closest) [closest, t] = [d, i];
    if (d < sides && p.seen[i]! && q.seen[j]! && collides++ === 0) from = i;
  }
  return { collides: collides * LOOK, from: from * LOOK, closest: Math.sqrt(closest), t: t * LOOK };
}

const verdictOf = (p: Pair, a: Partner, b: Partner): Verdict => (p.collides > 0 ? "collides" : p.closest < reach(a, b).corners ? "close" : "clear");
const ORDER: readonly Verdict[] = ["clear", "close", "collides"];
const worst = (of: readonly Verdict[]) => of.reduce((a, b) => (ORDER.indexOf(b) > ORDER.indexOf(a) ? b : a), "clear");

const takes = new WeakMap<Partner, Readonly<Record<string, number>>>();
function takesFrom(p: Partner): Readonly<Record<string, number>> {
  let t = takes.get(p);
  if (!t) takes.set(p, (t = takesOf(p).from));
  return t;
}
const holds = (name: string) => SEASON.pieces.stores[name] ?? SEASON.pieces.middle?.parts.find((p) => p.name === name)?.holds ?? Infinity;

/** What they would pick up between them that isn't there. */
function overTaken(robots: readonly Partner[]): number {
  const all: Record<string, number> = {};
  for (const r of robots) for (const [name, n] of Object.entries(takesFrom(r))) all[name] = (all[name] ?? 0) + n;
  return Object.entries(all).reduce((over, [name, n]) => over + Math.max(0, n - holds(name)), 0);
}

const pairsKept = new WeakMap<Partner, WeakMap<Partner, Pair>>();
function pair(a: Partner, b: Partner): Pair {
  let of = pairsKept.get(a);
  if (!of) pairsKept.set(a, (of = new WeakMap()));
  let p = of.get(b);
  if (!p) of.set(b, (p = pairOf(a, b)));
  return p;
}

export function together(autos: readonly RunAuto[]): Together {
  const pairs = autos.flatMap((a, i) => autos.slice(i + 1).map((b, k) => {
    const p = pair(a.robot, b.robot);
    return { ...p, of: [i, i + 1 + k] as const, verdict: verdictOf(p, a.robot, b.robot) };
  }));
  const shared = overTaken(autos.map((a) => a.robot));
  const sum = (k: keyof Scored) => Math.max(0, autos.reduce((n, a) => n + (a.scored?.[k] ?? 0), 0) - shared);
  return { autos, pairs, verdict: worst(pairs.map((p) => p.verdict)), fuel: sum("mid"), low: sum("low"), shared, room: Math.min(...pairs.map((p) => p.closest)) };
}

const RANKS: Record<RankBy, (t: Together) => number> = {
  fuel: (t) => t.fuel,
  low: (t) => t.low,
  room: (t) => t.room,
  // the least time in each other's way
  least: (t) => -t.pairs.reduce((n, p) => n + p.collides, 0),
  runs: (t) => Math.min(...t.autos.map((a) => a.runs)),
};
const changes = (t: Together) => t.autos.filter((a) => a.robot.mirrored).length;

/** Every set with one auto for each robot and no team twice, the best first. */
export function runTogether({ robots, rankBy, allow, oneEach, most }: Asked): Answer {
  const rank = RANKS[rankBy];
  // near ties go to the one with fewer autos turned round, then to the one with more room
  const better = (a: Together, b: Together) => rank(b) - rank(a) || b.fuel - a.fuel || changes(a) - changes(b) || b.room - a.room;
  const counts: Record<Verdict, number> = { clear: 0, close: 0, collides: 0 };
  const best = new Map<string, Together>();
  let clashing: Together[] = [];
  const trim = (list: Together[], n: number) => list.sort((a, b) => b.fuel - a.fuel).slice(0, n);
  const seen = new Set<string>();
  const name = (autos: readonly RunAuto[], of: (a: RunAuto) => string) => autos.map(of).sort().join(" ");
  const look = (so: readonly RunAuto[]) => {
    if (so.length < robots.length) {
      for (const a of robots[so.length]!) if (!so.some((b) => b.team === a.team)) look([...so, a]);
      return;
    }
    // two open places find each set twice
    if (robots.length > 1 && open > 1) {
      const key = name(so, (a) => `${a.id}${a.robot.mirrored ? "m" : ""}`);
      if (seen.has(key)) return;
      seen.add(key);
    }
    const t = together(so);
    counts[t.verdict]++;
    if (ORDER.indexOf(t.verdict) > ORDER.indexOf(allow)) {
      if (t.verdict === "collides") clashing.push(t);
      if (clashing.length > 20 * MOST_FIXED) clashing = trim(clashing, MOST_FIXED);
      return;
    }
    const key = oneEach ? name(so, (a) => a.team) : name(so, (a) => `${a.id}${a.robot.mirrored ? "m" : ""}`);
    const had = best.get(key);
    if (!had || better(t, had) < 0) best.set(key, t);
    if (best.size > MOST_KEPT) for (const [k] of [...best].sort((a, b) => better(a[1], b[1])).slice(MOST_KEPT / 2)) best.delete(k);
  };
  const open = robots.filter((r) => new Set(r.map((a) => a.team)).size > 1).length;
  look([]);
  const sets = [...best.values()].sort(better).slice(0, most);
  return { sets, fixes: fixesFor(trim(clashing, MOST_FIXED), sets[0]?.fuel ?? -1, allow), counts };
}
const MOST_KEPT = 5000;

/** For sets that collide and would beat the best: the one change, to one robot, that costs the least and gets them clear. */
function fixesFor(clashing: readonly Together[], beat: number, allow: Verdict): Fix[] {
  const out: Fix[] = [];
  for (const before of clashing) {
    if (before.fuel <= beat) break;
    let least: Fix | null = null;
    before.autos.forEach((a, who) => {
      const tries = [...WAITS.map((wait) => ({ wait, mirrored: false, to: later(a, wait) })), { wait: 0, mirrored: true, to: otherSide(a) }];
      for (const { to, wait, mirrored } of tries) {
        const after = together(before.autos.map((b, i) => (i === who ? to : b)));
        if (ORDER.indexOf(after.verdict) > ORDER.indexOf(allow) || after.fuel <= beat) continue;
        // a wait is easier to put in than an auto never run from that side
        if (!least || after.fuel > least.after.fuel + 0.5 || (after.fuel > least.after.fuel - 0.5 && (Number(mirrored) < Number(least.mirrored) || (mirrored === least.mirrored && wait < least.wait)))) least = { before, after, who, wait, mirrored };
      }
    });
    if (least) out.push(least);
  }
  return out.sort((a, b) => b.after.fuel - a.after.fuel);
}

/** Which spot of the field is nearest, in words. */
function near(x: number, y: number): string {
  const s = FIELD_SPOTS.reduce((a, b) => (Math.hypot(b.x - x, b.y - y) < Math.hypot(a.x - x, a.y - y) ? b : a));
  return Math.hypot(s.x - x, s.y - y) < 1.5 ? `near the ${s.name}` : `at ${x.toFixed(1)}, ${y.toFixed(1)}`;
}

/** Each pair of a set in a line: when and where they collide or come close, and whether half a second would change that. */
export function troubleIn(t: Together): string[] {
  return t.pairs.map((p) => {
    const [a, b] = p.of.map((i) => t.autos[i]!) as [RunAuto, RunAuto];
    const when = p.verdict === "collides" ? p.from : p.t;
    const at = partnerAt(a.robot, when);
    const where = `at ${when.toFixed(1)} s, ${near(at.x, at.y)}`;
    const who = `${a.team} and ${b.team}`;
    if (p.verdict === "collides") return `${who} collide ${where}: in each other's way for ${p.collides.toFixed(1)} s.`;
    const off = [LATE, -LATE].flatMap((late) => (pairOf(a.robot, b.robot, late).collides > 0 ? [late > 0 ? b.team : a.team] : []));
    return `${who}: ${p.verdict === "close" ? `corners could touch, ${p.closest.toFixed(1)} m between centres` : `clear, ${p.closest.toFixed(1)} m between centres at the closest`} ${where}${off.length > 0 ? `; they collide if ${off.join(" or ")} is half a second late` : ""}.`;
  });
}

/** Places two of them pick up at that haven't enough for both. */
export function sharedIn(t: Together): string[] {
  const names = new Set(t.autos.flatMap((a) => Object.keys(takesFrom(a.robot))));
  return [...names].flatMap((name) => {
    const by = t.autos.filter((a) => (takesFrom(a.robot)[name] ?? 0) > 0);
    const over = by.reduce((n, a) => n + takesFrom(a.robot)[name]!, 0) - holds(name);
    return by.length > 1 && over > 0 ? [`${by.map((a) => a.team).join(" and ")} both pick up at the ${name}, which has ${holds(name)}: ${Math.round(over)} fewer counted.`] : [];
  });
}

/** When each pair touches, for the player. */
export function meetingsIn(t: Together): Meeting[] {
  return t.pairs.map(({ of, closest, t: when }) => {
    const [a, b] = of.map((i) => t.autos[i]!) as [RunAuto, RunAuto];
    const [p, q] = [sampled(a.robot), sampled(b.robot)];
    const { sides, corners } = reach(a.robot, b.robot);
    const touches: Touch[] = [];
    for (let i = 0; i < LOOKS; i++) {
      const d = Math.hypot(p.x[i]! - q.x[i]!, p.y[i]! - q.y[i]!);
      if (d >= corners) continue;
      const sure = d < sides && p.seen[i]! + q.seen[i]! === 2;
      const last = touches.at(-1);
      if (last && last.sure === sure && i * LOOK - last.to < 0.15) touches[touches.length - 1] = { ...last, to: i * LOOK };
      else touches.push({ from: i * LOOK, to: i * LOOK, sure, why: "place" });
    }
    return { with: `${a.team} and ${b.team}`, of, closest: { meters: closest, t: when }, touches };
  });
}

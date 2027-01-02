// A team's autos from its runs in match video (visionScout.ts): which runs are one auto, where it goes, and what it scores.

import type { FieldDoc, RobotSettings } from "../model/project.ts";
import { partnerAt, readPartners, UNSEEN_SECONDS, type Burst, type PartnerPoint } from "./partners.ts";
import { startLineOf } from "./startLine.ts";
import { AUTO_SECONDS } from "./teamMap.ts";
import type { RunAuto } from "./together.ts";
import { STEP, type EventRuns, type Run } from "./visionScout.ts";

/** Two runs this near each other on average, metres, where both were seen, are the same auto, from either side. At 1, 254's from its two sides at
 *  Curie were two autos, 77 and 103 fuel. */
const SAME = 1.3;

/** One auto a team ran, in one match or more. */
export interface ScoutedAuto {
  readonly id: string;
  readonly team: string;
  readonly matches: readonly string[];
  /** How many of them were run from the other side. */
  readonly mirrored: number;
  readonly path: number[][];
  readonly fuel: Burst[];
  /** What it scored: the average of its runs from either side, with the least and the most; of one run, their own range. Null when no shots were tracked. */
  readonly scored: { readonly mid: number; readonly low: number; readonly high: number } | null;
  readonly getsThrough: Record<"trench" | "bump", { seen: "yes" | "rarely" | "unsure"; times: number; inMatches: number }>;
}

const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const points = (r: Run, flip = 1): PartnerPoint[] => r.path.map(([t, x, y, off]) => ({ t, x, y: flip * y, off }));
/** Where a run was at a time, or null when nobody saw. */
function seenIn(path: readonly PartnerPoint[], t: number): PartnerPoint | null {
  const p = partnerAt({ path }, t);
  return p.seen && t <= path.at(-1)!.t + STEP ? p : null;
}
/** How far apart two runs are, on average while both were seen, metres; over all of auto where that is less than half of it. */
function apart(a: readonly PartnerPoint[], b: readonly PartnerPoint[]): number {
  const both: number[] = [];
  const all: number[] = [];
  for (let t = 0; t <= AUTO_SECONDS; t += STEP) {
    const [p, q] = [partnerAt({ path: a }, t), partnerAt({ path: b }, t)];
    all.push(Math.hypot(p.x - q.x, p.y - q.y));
    if (seenIn(a, t) && seenIn(b, t)) both.push(all.at(-1)!);
  }
  const of = both.length >= all.length / 2 ? both : all;
  return of.reduce((sum, d) => sum + d, 0) / of.length;
}

/** A run with the stretches nobody saw, such as behind the hub, as another run of the same auto went, moved to meet it at both ends. */
function filled(path: readonly PartnerPoint[], others: readonly (readonly PartnerPoint[])[]): PartnerPoint[] {
  return path.flatMap((a, i) => {
    const b = path[i + 1];
    const to = b?.t ?? AUTO_SECONDS + STEP;
    if (to - a.t <= UNSEEN_SECONDS) return [a];
    const ways = others.map((o) => {
      const [from, until] = [seenIn(o, a.t), b ? seenIn(o, b.t) : null];
      if (!from || (b && !until)) return [];
      return o.filter((p) => p.t > a.t + STEP / 2 && p.t < to - STEP / 2).map((p): PartnerPoint => {
        const k = b ? (p.t - a.t) / (b.t - a.t) : 0;
        const by = (of: "x" | "y") => (1 - k) * (a[of] - from[of]) + k * (b ? b[of] - until![of] : 0);
        return { t: p.t, x: r2(p.x + by("x")), y: r2(p.y + by("y")), off: p.off };
      });
    });
    return [a, ...ways.reduce((most, w) => (w.length > most.length ? w : most), [])];
  });
}

/** What a team ran, the most often first: each as the run most like the others of it, as sure of as they agree. */
export function autosOf(event: EventRuns, team: string): ScoutedAuto[] {
  const runs = event.runs.filter((r) => r.team === team).sort((a, b) => a.at - b.at);
  const sides = runs.map((r) => [points(r), points(r, -1)] as const);
  const gap = runs.map((_, i) => runs.map((__, j) => {
    const [same, flipped] = [apart(sides[i]![0], sides[j]![0]), apart(sides[i]![0], sides[j]![1])];
    return flipped < same ? { m: flipped, flipped: true } : { m: same, flipped: false };
  }));
  const ways = (n: number, k: "trench" | "bump") => (n === 0 ? "unsure" : n >= 3 && runs.filter((r) => r[k] > 0).length >= 2 ? "yes" : "rarely");
  const through = (k: "trench" | "bump") => {
    const times = runs.reduce((n, r) => n + r[k], 0);
    return { seen: ways(times, k), times, inMatches: runs.filter((r) => r[k] > 0).length } as const;
  };
  const getsThrough = { trench: through("trench"), bump: through("bump") };
  const left = new Set(runs.keys());
  const out: ScoutedAuto[] = [];
  while (left.size > 0) {
    const like = (i: number) => [...left].filter((j) => gap[i]![j]!.m <= SAME);
    const spread = (i: number) => like(i).reduce((s, j) => s + gap[i]![j]!.m, 0) / like(i).length;
    const middle = [...left].sort((a, b) => like(b).length - like(a).length || spread(a) - spread(b) || b - a)[0]!;
    const group = like(middle);
    for (const j of group) left.delete(j);
    const others = group.map((j) => sides[j]![gap[middle]![j]!.flipped ? 1 : 0]);
    const path = filled(sides[middle]![0], others).map(({ t, x, y, off }) => {
      const gaps = others.flatMap((o) => seenIn(o, t) ?? []).map((o) => Math.hypot(o.x - x, o.y - y)).sort((a, b) => a - b);
      return [t, x, y, r2(Math.max(off, gaps[(gaps.length - 1) >> 1] ?? 0))];
    });
    const fuel = (runs[middle]!.fuel ?? []).map(([from, to, scored, low, high]): Burst => ({ from, to, scored, low, high, runs: 1 }));
    const tracked = group.flatMap((j) => runs[j]!.fuel ? [runs[j]!.fuel!] : []);
    const totals = (k: 2 | 3 | 4) => tracked.map((bursts) => bursts.reduce((n, b) => n + b[k], 0));
    const all = totals(2);
    const scored = all.length === 0 ? null : all.length === 1 ? { mid: all[0]!, low: totals(3)[0]!, high: totals(4)[0]! } : { mid: all.reduce((n, v) => n + v, 0) / all.length, low: Math.min(...all), high: Math.max(...all) };
    out.push({ id: `${event.event}/${team}/${runs[middle]!.match}`, team, matches: group.map((j) => runs[j]!.match), mirrored: group.filter((j) => gap[middle]![j]!.flipped).length, path, fuel, scored, getsThrough });
  }
  return out;
}

/** One to run with others (together.ts), on a robot of our size: nobody says how big theirs is. */
export function asRun(x: ScoutedAuto, own: Pick<RobotSettings, "bumperLengthMeters" | "bumperWidthMeters">, field: FieldDoc): RunAuto {
  const line = startLineOf(field);
  const [robot] = readPartners([{ name: x.team, path: x.path, fuel: x.fuel }], own, field, line && (line.from + line.to) / 2);
  return { id: x.id, team: x.team, robot: robot!, runs: x.matches.length, flipped: x.mirrored, scored: x.scored, wait: 0 };
}

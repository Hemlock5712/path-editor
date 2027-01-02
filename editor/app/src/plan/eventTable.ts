// Every team at an event in one table, from all that was tracked of it: for any question about how teams compare.

import type { FieldDoc } from "../model/project.ts";
import { drivesWhen, playedDefense, type Drive } from "./teamMap.ts";
import type { Result } from "./visionScout.ts";

/** Averages over some matches, and how many those were; null with none. */
export interface Average {
  readonly value: number;
  readonly matches: number;
}
/** One match, and the fuel in it. */
export interface One {
  readonly value: number;
  readonly match: string;
}
export interface TeamRow {
  readonly team: string;
  readonly matches: number;
  /** Fuel a match. `total` is over the matches with both, and so are `least`, `most` and the half of them in the middle, `usually`. */
  readonly auto: Average | null;
  readonly teleop: Average | null;
  readonly total: (Average & { readonly least: One; readonly most: One; readonly usually: readonly [number, number] }) | null;
  readonly passes: Average | null;
  /** The matches it likely played defense in. */
  readonly defended: readonly string[];
  /** Teleop fuel where an opponent likely played defense, and where neither side did. */
  readonly facing: Average | null;
  readonly without: Average | null;
}
export interface EventTable {
  /** The most fuel a match first. */
  readonly rows: readonly TeamRow[];
  /** The playoff alliances, from who played together; each robot with its playoff matches, the most first. */
  readonly alliances: readonly (readonly { readonly team: string; readonly matches: number }[])[];
  /** How teleop fuel changed for teams seen both facing likely defense and not, 0.1 for a tenth more; null with none. */
  readonly defense: { readonly change: number; readonly teams: number; readonly less: number; readonly matches: number } | null;
}

/** Robots on a playoff alliance, captains included: 24, and 32 at a division of the world championship, where each has four. */
export const onAlliances = (event: string) => (/^\d{4}(arc|cur|dal|gal|hop|joh|mil|new)$/i.test(event.trim()) ? 32 : 24);

const average = (of: readonly number[]): Average | null => (of.length === 0 ? null : { value: of.reduce((a, b) => a + b, 0) / of.length, matches: of.length });
function byTeam(drives: readonly Drive[]): Map<string, Drive[]> {
  const out = new Map<string, Drive[]>();
  for (const d of drives) out.set(d.team, [...(out.get(d.team) ?? []), d]);
  return out;
}
/** Robots that were ever on one side together in the playoffs are one alliance. */
function alliancesIn(results: readonly Result[]): EventTable["alliances"] {
  let all: Map<string, number>[] = [];
  for (const r of results) {
    if (r.match.startsWith("qm")) continue;
    const joined = new Map(r.teams.map((t) => [t, 1]));
    for (const a of all) if (r.teams.some((t) => a.has(t))) for (const [t, n] of a) joined.set(t, (joined.get(t) ?? 0) + n);
    all = [...all.filter((a) => !r.teams.some((t) => a.has(t))), joined];
  }
  return all.map((a) => [...a].map(([team, matches]) => ({ team, matches })).sort((a, b) => b.matches - a.matches));
}

export function eventTable(drives: readonly Drive[], results: readonly Result[], field: FieldDoc): EventTable {
  const by = byTeam(drives);
  const faced = byTeam(drivesWhen(drives, "faced", field));
  const neither = byTeam(drivesWhen(drives, "neither", field));
  const fuel = (of: readonly Drive[] | undefined, part: "auto" | "teleop") => average((of ?? []).flatMap((d) => (d.fuel[part] ? [d.fuel[part][0]] : [])));
  const rows = [...by].map(([team, own]): TeamRow => {
    const both = own.flatMap((d) => (d.fuel.auto && d.fuel.teleop ? [{ value: d.fuel.auto[0] + d.fuel.teleop[0], match: d.match }] : [])).sort((a, b) => a.value - b.value);
    const part = (share: number) => both[Math.round(share * (both.length - 1))]!.value;
    const total = average(both.map((b) => b.value));
    return {
      team,
      matches: own.length,
      auto: fuel(own, "auto"),
      teleop: fuel(own, "teleop"),
      total: total && { ...total, least: both[0]!, most: both.at(-1)!, usually: [part(0.25), part(0.75)] },
      passes: average(own.flatMap((d) => (d.shots ? [d.shots.reduce((n, s) => n + s[2], 0)] : []))),
      defended: own.filter((d) => playedDefense(d, field)).map((d) => d.match),
      facing: fuel(faced.get(team), "teleop"),
      without: fuel(neither.get(team), "teleop"),
    };
  });
  // each team against itself, so that good teams meeting more of it doesn't show as its doing
  const pairs = rows.flatMap((r) => (r.facing && r.without ? [{ n: r.facing.matches, got: r.facing.value, usual: r.without.value }] : []));
  const sum = (f: (p: (typeof pairs)[number]) => number) => pairs.reduce((n, p) => n + f(p), 0);
  const usual = sum((p) => p.n * p.usual);
  return {
    rows: rows.sort((a, b) => (b.total?.value ?? -1) - (a.total?.value ?? -1)),
    alliances: alliancesIn(results),
    defense: usual > 0 ? { change: sum((p) => p.n * p.got) / usual - 1, teams: pairs.length, less: pairs.filter((p) => p.got < p.usual).length, matches: sum((p) => p.n) } : null,
  };
}

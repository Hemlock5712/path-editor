// Runs several what-ifs together and says what changed and why. The first is what the rest are measured against.
//
// They share paths: each drives the best the others found as well as its own, where that is clear for it. Planned each on its
// own, a slower robot can win by finding a luckier path.

import { PathGeometry } from "../../../core/src/index.ts";
import { analyse, CHECKS } from "../compute/analysis.ts";
import type { Obstacle } from "../model/project.ts";
import { runSpeeds } from "../run3d/run.ts";
import { asItFinds, autoThrough, inputFor, inTime, legShapes, Planners, poseOf, countsAs, quickestOf, roomFor, routesThrough, squareBetween, type Leg, type Legs, type Route, type RouteStop, type Setup, type Shape } from "./cycles.ts";
import { gapsOf, goesThrough, type Gap } from "./field.ts";
import { acceleration, SAME_SECONDS } from "./gearing.ts";
import { centred } from "./intake.ts";
import type { Spot } from "./spots.ts";
import { fuelOf, MOST_PRELOAD, NO_LOADS, USUAL_HOPPER } from "./fuel.ts";
import { lineStop } from "./startLine.ts";
import { NOTHING_CHANGED, PARKED, setupOf, type WhatIf } from "./whatIf.ts";

/** What each what-if does: the quickest trip to every pickup, the best auto, or the stops given. */
export type Job = { readonly kind: "pickups" } | { readonly kind: "auto"; readonly limit: number; readonly once: boolean; readonly anyFirst?: boolean } | { readonly kind: "stops"; readonly stops: readonly RouteStop[]; readonly once: boolean };

/** A what-if ready to plan. */
export interface Case {
  readonly whatIf: WhatIf;
  readonly setup: Setup;
  readonly score: readonly Spot[];
  readonly pickup: readonly Spot[];
  readonly seconds: { readonly score: number; readonly pickup: number };
  /** Fuel it holds. */
  readonly hopper: number;
}

/** The what-ifs, ready: the user's robot as it is first, unless it is left out. Throws when one names somewhere that isn't there. */
export function casesOf(
  whatIfs: readonly WhatIf[],
  withCurrent: boolean,
  base: Setup,
  spots: { readonly all: readonly Spot[]; readonly score: readonly Spot[]; readonly pickup: readonly Spot[] },
  seconds: Case["seconds"],
  /** All of them on a battery that sags. */
  tired = false,
  hopper = USUAL_HOPPER,
): Case[] {
  const named = (names: readonly string[] | undefined, otherwise: readonly Spot[]) =>
    names?.map((n) => {
      const spot = spots.all.find((s) => s.name.toLowerCase() === n.trim().toLowerCase());
      if (!spot) throw new Error(`There is no point called "${n}". There are: ${spots.all.map((s) => `"${s.name}"`).join(", ")}`);
      return spot;
    }) ?? otherwise;
  return [...(withCurrent ? [NOTHING_CHANGED] : []), ...whatIfs].map((whatIf) => ({
    whatIf,
    setup: setupOf(tired ? { ...whatIf, tired } : whatIf, base, spots.all),
    score: named(whatIf.score, spots.score),
    pickup: named(whatIf.pickup, spots.pickup),
    // as quick for each fuel, so a bigger hopper takes longer to fill
    seconds: { score: whatIf.scoreSeconds ?? (seconds.score * (whatIf.hopper ?? hopper)) / hopper, pickup: whatIf.pickupSeconds ?? (seconds.pickup * (whatIf.hopper ?? hopper)) / hopper },
    hopper: whatIf.hopper ?? hopper,
  }));
}

export interface Column {
  readonly name: string;
  /** What it was given, in words. */
  readonly changes: readonly string[];
  /** Over every row, seconds; null when there is one it can't or doesn't do. */
  readonly total: number | null;
  /** How much slower than the first, over the rows both do, seconds, and how many those are. */
  readonly gap: number;
  readonly shared: number;
  /** Rows of its own it has no way to do. */
  readonly cutOff: number;
  /** The most it plans to, m/s, and the speed it still has its full acceleration at. */
  readonly allowed: number;
  readonly acceleration: ReturnType<typeof acceleration>;
}

export interface Cell {
  /** Driving and stopped; null when there is no way. */
  readonly seconds: number | null;
  readonly driveSeconds: number;
  readonly pickups: number;
  /** What they get (fuel.ts); 0 for an auto that isn't done in the time. */
  readonly fuel: number;
  /** An auto that isn't done in the time. */
  readonly late?: true;
  /** What to play for it. */
  readonly item: string;
  /** How it differs from the first what-if's. */
  readonly why: readonly string[];
}

export interface Comparison {
  readonly job: Job["kind"];
  readonly columns: readonly Column[];
  /** `cells` go with the columns; null where a what-if doesn't have that row. */
  readonly rows: readonly { readonly label: string; readonly cells: readonly (Cell | null)[] }[];
  /** Which is quickest, with those too close to call; null when none can do it all. */
  readonly best: string | null;
  /** What it comes to, a line for each what-if after the first. */
  readonly findings: readonly string[];
}

/** One cell's route, to play: with the robot and the field it was for. */
export interface Played {
  readonly id: string;
  readonly title: string;
  readonly row: number;
  readonly column: number;
  readonly route: Route;
  readonly setup: Setup;
  readonly parked: readonly Obstacle[];
}

export interface Compared {
  readonly comparison: Comparison;
  readonly played: readonly Played[];
  readonly failed: readonly string[];
}

type Best = { readonly shape: Shape; readonly leg: Leg } | null;

/** The legs of every what-if, planned as they are asked for. */
class Shared {
  private readonly planners = new Planners();
  private readonly setups: readonly Setup[];
  private readonly own = new Map<string, Best>();
  private readonly last = new Map<string, Leg | null>();
  /** For each, the first that is the same but for having less in its way: a path of that one's that is still clear can't be beaten. */
  private readonly easier: readonly number[];
  /** Those that find their own paths. Of robots that differ only in what drives them, the slowest, middle and fastest do it for all. */
  private readonly scouts: readonly boolean[];
  readonly legs: readonly Legs[];

  constructor(setups: readonly Setup[]) {
    this.setups = setups.map(asItFinds);
    const rest = ({ field: _, fitsTrench: __, ...s }: Setup) => JSON.stringify(s);
    const things = (s: Setup) => new Set(s.field.obstacles.map((o) => JSON.stringify(o)));
    const shape = (s: Setup) => JSON.stringify({ ...s, robot: [s.robot.bumperLengthMeters, s.robot.bumperWidthMeters, s.robot.bump, s.robot.intakeOut] });
    this.scouts = this.setups.map((s, i) => {
      const alike = this.setups.flatMap((e, j) => (shape(e) === shape(s) ? [j] : [])).sort((a, b) => this.setups[a]!.robot.config.maxWheelMetersPerSecond - this.setups[b]!.robot.config.maxWheelMetersPerSecond);
      return [alike[0], alike[alike.length >> 1], alike.at(-1)].includes(i);
    });
    this.easier = this.setups.map((s, i) => this.setups.findIndex((e, j) => j !== i && this.scouts[j] && rest(e) === rest(s) && things(e).size < things(s).size && [...things(e)].every((o) => things(s).has(o))));
    this.legs = this.setups.map((s, i): Legs => {
      const failed: string[] = [];
      const { fits, stand } = roomFor(s, this.planners, failed);
      return { failed, fits, leg: (from, to) => this.leg(i, stand(from), stand(to)) };
    });
  }

  close(): void {
    this.planners.close();
  }

  /** Another's path as this one would drive it, held to its own speed; null where it is in the way of something. */
  private clear(shape: Pick<Shape, "spec">, i: number): Shape | null {
    const setup = this.setups[i]!;
    const { maxMetersPerSecond, maxMetersPerSecondSquared } = setup.defaults;
    const spec = { ...shape.spec, maxMetersPerSecond, maxMetersPerSecondSquared };
    const analysis = analyse(inputFor(spec, setup));
    return analysis.ok && analysis.minClearanceMeters >= CHECKS.bumperMarginMeters - 1e-6 ? { spec, analysis } : null;
  }

  /** The best it finds by itself. */
  private alone(i: number, from: Spot, to: Spot): Best {
    if (!this.scouts[i]) return null;
    const key = `${i} ${poseOf(from)} ${poseOf(to)}`;
    const known = this.own.get(key);
    if (known !== undefined) return known;
    const setup = this.setups[i]!;
    const make = (): Best => {
      const e = this.easier[i]!;
      let ways: Spot[] | undefined;
      if (e >= 0) {
        const open = this.alone(e, from, to);
        if (!open || this.clear(open.shape, i)) return open;
        // something is in its way now: also try the other gaps beside the one it took
        const gaps = gapsOf(this.setups[e]!.field, WIDE);
        const took = gaps.find((g) => goesThrough(open.leg.analysis.stations, g));
        ways = gaps.filter((g) => took && Math.abs(g.x - took.x) < 1).map((g) => centred({ name: g.name, kind: "point" as const, x: g.x, y: g.y, heading: squareBetween(from.heading, to.heading) }, setup.robot));
      }
      const best = quickestOf(legShapes(from, to, setup, this.planners, ways), setup);
      return best && { shape: best.shape, leg: { from, to, ...best.driven } };
    };
    const made = make();
    this.own.set(key, made);
    return made;
  }

  private leg(i: number, from: Spot, to: Spot): Leg | null {
    const key = `${i} ${poseOf(from)} ${poseOf(to)}`;
    const known = this.last.get(key);
    if (known !== undefined) return known;
    let best = this.alone(i, from, to)?.leg ?? null;
    const tried = new Set([this.alone(i, from, to)?.shape.spec]);
    for (let k = 0; k < this.setups.length; k++) {
      const other = k === i ? null : this.alone(k, from, to);
      if (!other || tried.has(other.shape.spec)) continue;
      tried.add(other.shape.spec);
      const shape = this.clear(other.shape, i);
      const driven = shape && quickestOf([shape], this.setups[i]!)?.driven;
      if (driven && (!best || countsAs(driven, this.setups[i]!) < countsAs(best, this.setups[i]!))) best = { from, to, ...driven };
    }
    this.last.set(key, best);
    return best;
  }
}

/** Gaps up to this wide are named, metres: past it, it is just the open floor. */
const WIDE = 2.5;

export function compare(cases: readonly Case[], job: Job): Compared {
  // near a stop is there: the follower's own 2 cm is about how far a robot overshoots, so by that a millimetre can be 0.13 s
  const setups = cases.map((c) => ({ ...c.setup, arriveWithinMeters: CHECKS.bumperMarginMeters }));
  const shared = new Shared(setups);
  try {
    const labels = job.kind === "pickups" ? [...new Set(cases.flatMap((c) => c.pickup.map((p) => p.name)))] : [job.kind === "auto" ? "Best auto" : "The stops"];
    /** By row, then by what-if; undefined where it has no such row. */
    const routes = labels.map((label) =>
      cases.map((c, i): Route | null | undefined => {
        const legs = shared.legs[i]!;
        if (job.kind === "stops") return routesThrough(legs, job.stops, job.once)[0] ?? null;
        if (job.kind === "auto") return autoThrough(legs, c.score, c.pickup, c.seconds, job.limit, job.once, lineStop(c.setup.robot, c.setup.field), job.anyFirst, c.hopper, MOST_PRELOAD).routes[0] ?? null;
        const p = c.pickup.find((q) => q.name === label);
        return p && trip(legs, c, p);
      }),
    );
    const field = cases[0]!.setup.field;
    const gaps = gapsOf(field, WIDE);
    const played: Played[] = [];
    const rows = labels.map((label, r) => ({
      label,
      cells: routes[r]!.map((route, i): Cell | null => {
        if (route === undefined) return null;
        const item = `whatif-${r}-${i}`;
        const { whatIf, setup } = cases[i]!;
        if (route) played.push({ id: item, title: job.kind === "pickups" ? `${whatIf.name}, ${label}` : whatIf.name, row: r, column: i, route, setup, parked: setup.field.obstacles.filter((o) => o.name.startsWith(PARKED)) });
        const first = routes[r]![0];
        const late = job.kind === "auto" && route !== null && !inTime(route, job.limit);
        return {
          seconds: route?.seconds ?? null,
          driveSeconds: route?.driveSeconds ?? 0,
          pickups: route ? pickupsIn(route) : 0,
          fuel: route && !late ? fuelOf(route, cases[i]!.hopper, NO_LOADS, MOST_PRELOAD) : 0,
          ...(late && { late }),
          item,
          why: i === 0 || !route || !first ? [] : [...(late ? ["takes longer than there is"] : []), ...whyDifferent(first, route, gaps)],
        };
      }),
    }));
    const columns = cases.map(({ whatIf, setup }, i): Column => ({
      name: whatIf.name,
      changes: changesIn(whatIf),
      total: rows.every((r) => r.cells[i]?.seconds != null) ? rows.reduce((sum, r) => sum + r.cells[i]!.seconds!, 0) : null,
      ...againstFirst(rows, i),
      cutOff: rows.filter((r) => r.cells[i]?.seconds === null).length,
      allowed: Math.min(setup.robot.config.maxWheelMetersPerSecond, setup.defaults.maxMetersPerSecond),
      acceleration: acceleration(setup.robot.config),
    }));
    const failed = [...new Set(shared.legs.flatMap((l, i) => l.failed.map((f) => (cases.length > 1 ? `${cases[i]!.whatIf.name}, ${f}` : f))))];
    const comparison = { job: job.kind, columns, rows };
    return { comparison: { ...comparison, best: bestOf(comparison), findings: findingsOf(comparison) }, played, failed };
  } finally {
    shared.close();
  }
}

function againstFirst(rows: Comparison["rows"], i: number): Pick<Column, "gap" | "shared"> {
  const gaps = rows.flatMap((r) => (r.cells[i]?.seconds != null && r.cells[0]?.seconds != null ? [r.cells[i]!.seconds! - r.cells[0]!.seconds!] : []));
  return { gap: gaps.reduce((sum, g) => sum + g, 0), shared: gaps.length };
}

/** The quickest trip to a pickup and back to the same place to score. */
function trip(legs: Legs, { score, seconds }: Case, p: Spot): Route | null {
  if (!legs.fits(p)) return null;
  let best: Route | null = null;
  for (const s of score) {
    if (!legs.fits(s)) continue;
    const out = legs.leg(s, p);
    const back = out && legs.leg(p, s);
    if (!out || !back) continue;
    const driveSeconds = out.run.arriveSeconds + back.run.arriveSeconds;
    if (best && best.driveSeconds <= driveSeconds) continue;
    best = { stops: [{ spot: s, seconds: 0 }, { spot: p, seconds: seconds.pickup }, { spot: s, seconds: seconds.score }], legs: [out, back], driveSeconds, seconds: driveSeconds + seconds.pickup + seconds.score };
  }
  return best;
}

// ---------------------------------------------------------------- in words

const list = (some: readonly string[]) => (some.length < 3 ? some.join(" and ") : `${some.slice(0, -1).join(", ")} and ${some.at(-1)}`);
const slower = (n: number) => `${Math.abs(n).toFixed(2)} s ${n < 0 ? "quicker" : "slower"}`;

/** What a what-if changes, in words; empty when nothing. */
export function changesIn(w: WhatIf): string[] {
  const r = w.robot;
  const spot = (b: WhatIf["blocked"][number]) => (typeof b === "string" ? b : `${b.x.toFixed(1)}, ${b.y.toFixed(1)}`);
  return [
    ...(r.lengthInches !== undefined || r.widthInches !== undefined ? [`${[r.lengthInches ?? "same", r.widthInches ?? r.lengthInches].join(" x ")} in with bumpers`] : []),
    ...(r.fitsTrench === undefined ? [] : [r.fitsTrench ? "fits the trench" : "too tall for the trench"]),
    ...(r.intakeOutInches === undefined ? [] : [`${r.intakeOutInches} in longer with the intake out`]),
    ...(r.weightPounds === undefined ? [] : [`${r.weightPounds} lb`]),
    ...(r.driveGearRatio === undefined ? [] : [`${r.driveGearRatio}:1 gearing`]),
    ...(r.wheelDiameterInches === undefined ? [] : [`${r.wheelDiameterInches} in wheels`]),
    ...(r.statorCurrentAmps === undefined ? [] : [`${r.statorCurrentAmps} A stator limit`]),
    ...(r.motor === undefined ? [] : [`${r.motor} motors`]),
    ...(w.tired ? ["tired battery"] : []),
    ...(w.blocked.length > 0 ? [`a robot parked at ${list(w.blocked.map(spot))}`] : []),
    ...(w.score ? [`scores from ${list(w.score)}`] : []),
    ...(w.pickup ? [`picks up at ${list(w.pickup)}`] : []),
    ...(w.scoreSeconds === undefined ? [] : [`${w.scoreSeconds} s to score`]),
    ...(w.pickupSeconds === undefined ? [] : [`${w.pickupSeconds} s to pick up`]),
    ...(w.hopper === undefined ? [] : [`holds ${w.hopper} fuel`]),
    ...(w.maxMetersPerSecond === undefined ? [] : [`at most ${w.maxMetersPerSecond} m/s`]),
    ...(w.maxMetersPerSecondSquared === undefined ? [] : [`at most ${w.maxMetersPerSecondSquared} m/s²`]),
  ];
}

/** Where it starts isn't one. */
const pickupsIn = (r: Route) => r.stops.slice(1).filter((s) => s.spot.kind !== "score").length;

/** What stands out about a route: where it goes, how fast, how far. */
function about(route: Route, gaps: readonly Gap[]) {
  const ways = [...new Set(route.legs.flatMap((l) => gaps.filter((g) => goesThrough(l.analysis.stations, g)).map((g) => g.name)))];
  const held = route.legs.flatMap((l) => l.bumpLimit ?? []);
  return {
    ways,
    stops: route.stops.map((s) => s.spot.name),
    scores: [...new Set(route.stops.filter((s) => s.spot.kind === "score").map((s) => s.spot.name))],
    heldTo: held.length > 0 ? Math.min(...held) : null,
    top: Math.max(...route.legs.flatMap((l) => runSpeeds(l.run).filter((_, i) => l.run.t[i]! <= l.run.arriveSeconds))),
    meters: route.legs.reduce((sum, l) => sum + PathGeometry.build(l.spec.waypoints).lengthMeters, 0),
    stopped: route.seconds - route.driveSeconds,
    pickups: pickupsIn(route),
  };
}

/** What is different about `route`, biggest first. Empty when it drives the same. */
export function whyDifferent(first: Route, route: Route, gaps: readonly Gap[]): string[] {
  const [a, b] = [about(first, gaps), about(route, gaps)];
  const same = (p: readonly string[], q: readonly string[]) => p.length === q.length && p.every((x) => q.includes(x));
  const [gone, come] = [a.ways.filter((w) => !b.ways.includes(w)), b.ways.filter((w) => !a.ways.includes(w))];
  const out: string[] = [];
  if (a.pickups !== b.pickups) out.push(`picks up ${b.pickups} times, not ${a.pickups}`);
  if (come.length > 0) out.push(`goes by the ${list(come)}${gone.length > 0 ? `, not the ${list(gone)}` : ""}`);
  else if (gone.length > 0) out.push(`doesn't go by the ${list(gone)}`);
  if (!same(a.scores, b.scores)) out.push(`scores from ${list(b.scores)}, not ${list(a.scores)}`);
  if (Math.abs(b.meters - a.meters) >= 0.2) out.push(`drives ${Math.abs(b.meters - a.meters).toFixed(1)} m ${b.meters > a.meters ? "further" : "less"}`);
  if (Math.abs(b.top - a.top) >= 0.15) out.push(`reaches ${b.top.toFixed(1)} m/s, not ${a.top.toFixed(1)}`);
  if (a.heldTo !== b.heldTo && [...a.ways, ...b.ways].some((w) => w.includes("bump")) && come.length + gone.length === 0) {
    out.push(b.heldTo === null ? "takes the bump at full speed" : `is held to ${b.heldTo} m/s over the bump, not ${a.heldTo === null ? "full speed" : a.heldTo}`);
  }
  if (Math.abs(b.stopped - a.stopped) >= 0.01) out.push(`is stopped ${Math.abs(b.stopped - a.stopped).toFixed(1)} s ${b.stopped > a.stopped ? "longer" : "less"}`);
  if (out.length === 0 && Math.abs(route.seconds - first.seconds) > SAME_SECONDS) out.push(`goes the same way, ${route.seconds > first.seconds ? "slower" : "quicker"} to speed up and turn`);
  return out;
}

/** The quickest of those that can do every row. */
function bestOf({ job, columns, rows }: Omit<Comparison, "best" | "findings">): string | null {
  const able = columns.flatMap((c, i) => (c.total === null ? [] : [{ name: c.name, total: c.total, fuel: job === "auto" ? rows[0]!.cells[i]!.fuel : 0, late: rows[0]!.cells[i]!.late === true }]));
  if (columns.length < 2 || able.length === 0) return null;
  const none = able.every((c) => c.late) ? "No auto is done in the time. " : "";
  const [first, ...rest] = able.sort((a, b) => b.fuel - a.fuel || a.total - b.total);
  const near = rest.filter((c) => c.fuel === first!.fuel && c.total - first!.total <= SAME_SECONDS * rows.length + 1e-9);
  if (near.length === columns.length - 1) return `${none}Too close to call.`;
  return `${none}${able.some((c) => c.fuel !== first!.fuel) ? "Most fuel" : "Quickest"}: ${first!.name}.${near.length > 0 ? ` ${near.length > 2 ? `${near.length} more are` : `${near.map((c) => c.name).join(" and ")} ${near.length === 1 ? "is" : "are"}`} too close to call.` : ""}`;
}

/** A line for each what-if after the first: what it can't do, how much slower it is, and where and why most of that is. */
function findingsOf({ job, columns, rows }: Omit<Comparison, "best" | "findings">): string[] {
  const { name: first } = columns[0]!;
  return columns.slice(1).map(({ name, gap, shared }, k) => {
    const i = k + 1;
    const lost = rows.filter((r) => r.cells[i]?.seconds === null).map((r) => r.label);
    const cut = lost.length === 0 ? "" : job === "pickups" ? ` can't get to ${list(lost)}.` : " has no way to do it.";
    if (shared === 0) return `${name}:${cut || ` "${first}" has no way to do it.`}`;
    const over = job === "pickups" ? shared === 1 ? ` over ${cut ? "the other" : "1"} trip` : ` over ${cut ? "the other " : ""}${shared} trips` : "";
    const more = rows[0]!.cells[i]!.fuel - rows[0]!.cells[0]!.fuel;
    const close = Math.abs(gap) <= SAME_SECONDS * shared + 1e-9;
    const result =
      job === "auto" && more !== 0 ? `${Math.abs(more)} ${more > 0 ? "more" : "less"} fuel than "${first}"` : close ? `about the same as "${first}"${over}` : `${slower(gap)} than "${first}"${over}`;
    const by = rows
      .flatMap((r) => (r.cells[i]?.seconds != null && r.cells[0]?.seconds != null ? [{ label: r.label, cell: r.cells[i]!, gap: r.cells[i]!.seconds! - r.cells[0]!.seconds! }] : []))
      .filter((r) => r.cell.why.length > 0 && Math.abs(r.gap) > SAME_SECONDS * (close ? shared : 1))
      .sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))[0];
    const why = by ? ` ${job === "pickups" ? `Most at ${by.label} (${slower(by.gap)}): it` : "It"} ${list(by.cell.why)}.` : "";
    return `${name}:${cut} ${cut ? result[0]!.toUpperCase() + result.slice(1) : result}.${why}`;
  });
}

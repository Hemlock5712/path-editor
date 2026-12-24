// The path optimiser: shortens a path's planned time by reshaping its curve. By default ("curves and
// speeds") only the tangents change, direction and scale, at every waypoint including the ends; the
// waypoints and their headings stay exactly where they are, and the speed plan follows the new curve
// (it slows where the curve is tighter). Opt in with moveWaypoints and the unlocked interior waypoints
// may also move, each within a corridor around where it was, keeping their headings. Every plan comes
// from the core. It has no editor state, so it runs in the browser's worker and headless under Node
// (tools/optimise.mjs).
//
// The search runs in Rust (rust/src/optimiser.rs, which says how); this says which waypoints it may change, hands it the path and
// reads the answer. A run is deterministic for a seed and an evaluation budget. A budget in seconds is turned into evaluations
// (EVALUATIONS_PER_SECOND), so the same budget gives the same path on any machine; the wall clock is only a cap, for a slow
// machine.
//
// What stays put:
//   - every heading, and every waypoint unless moveWaypoints is on;
//   - with it on, still the first and last waypoints (the start and end poses), any locked, any linked
//     to a named point, any outside the segment being optimised, and any that a zone starts or ends on
//     or between (zone anchors). A waypoint with a set heading may move; its heading goes with it;
//   - tangents outside the segment (its two ends are in it);
//   - events, rotation targets and zones by waypoint position keep that position (the same fraction of
//     their stretch); those by metres keep the same fraction of the path's length.
// If no clear path is found, the result says what blocks it and where, suggests a waypoint that would help, and changes nothing.
// It never adds waypoints, and only moves them when asked to.

import {
  eventChangesFootprint,
  robotFootprints,
  robotNumbers,
  rust,
  specNumbers,
  type PathSpec,
  type RustLibrary,
} from "../../../core/src/index.ts";
import { CHECKS, type AnalysisInput } from "./analysis.ts";
import { hullsOf } from "./polygons.ts";

export interface OptimiseOptions {
  /** Also move the unlocked interior waypoints (off: only the curve's tangents change). */
  readonly moveWaypoints: boolean;
  /** How far each waypoint may move, metres (with moveWaypoints). */
  readonly corridorMeters: number;
  /** Per waypoint: true = never move it (locked, or linked to a named point). */
  readonly locked: readonly boolean[];
  /** Per waypoint: true = keep its tangent (its handle was set by hand). */
  readonly shaped: readonly boolean[];
  /** Only change the path between these two waypoints (null = the whole path). */
  readonly segment: readonly [number, number] | null;
  /** Also change the tangent scales (within half to double), not just their directions. */
  readonly optimiseScales: boolean;
  readonly seed: number;
  /** The deterministic budget. */
  readonly maxEvaluations: number;
  /** Wall-clock cut, milliseconds (Infinity in tests). */
  readonly timeBudgetMs: number;
}

/**
 * Evaluations per second of budget: far more time than one takes (0.05 to 0.4 ms), so the wall-clock cap rarely cuts a run short.
 */
export const EVALUATIONS_PER_SECOND = 500;

export const DEFAULT_BUDGET_SECONDS = 3;

/** The deterministic evaluation budget for a budget in seconds. */
export function evaluationsFor(budgetSeconds: number): number {
  return Math.max(1, Math.round(budgetSeconds * EVALUATIONS_PER_SECOND));
}

export const DEFAULT_OPTIONS: OptimiseOptions = {
  moveWaypoints: false,
  corridorMeters: 0.5,
  locked: [],
  shaped: [],
  segment: null,
  optimiseScales: true,
  seed: 1,
  maxEvaluations: evaluationsFor(DEFAULT_BUDGET_SECONDS),
  timeBudgetMs: Infinity,
};

export interface OptimiseResult {
  readonly spec: PathSpec;
  readonly beforeSeconds: number;
  readonly afterSeconds: number;
  readonly evaluations: number;
  readonly stoppedBy: "evaluations" | "time" | "converged" | "cancelled";
  /** Indices of the waypoints it was allowed to move. */
  readonly free: readonly number[];
  /** Indices of the waypoints whose tangents it was allowed to change. */
  readonly turned: readonly number[];
  /** The spec is a new one (faster, or pushed clear of the obstacles it hit). */
  readonly changed: boolean;
  /** The result clears every obstacle and the wall by the margin (false: nothing found; spec unchanged). */
  readonly clear: boolean;
  /** What the path couldn't be pushed clear of, when not clear. */
  readonly blockedBy: string | null;
  /** Where, when not clear: the closest-to-clear try's worst point, and a waypoint that would help. */
  readonly blockedAt: BlockedAt | null;
  /** The result's least clearance from obstacles and the wall, m (negative: overlapping). */
  readonly clearanceMeters: number;
}

export interface BlockedAt {
  /** The worst point: metres along the path and where it is. */
  readonly s: number;
  readonly x: number;
  readonly y: number;
  /** It lies between this waypoint and the next. */
  readonly fromWaypoint: number;
  /** A waypoint there, pushed away from what it hits by the clearance it lacks. */
  readonly suggestX: number;
  readonly suggestY: number;
}

export interface Shortfall {
  /** The clearance short of the margin, integrated along the path, m·m (0: clear everywhere). */
  readonly total: number;
  /** The least clearance anywhere, m (negative: overlapping; exact below the margin, a lower bound above it). */
  readonly least: number;
  /** What the least clearance is from. */
  readonly worst: string;
  /** Where: metres along the path, and the robot's centre. */
  readonly s: number;
  readonly x: number;
  readonly y: number;
}

/** The path, the robot and what's around it, in the order read_problem (browser_link.rs) takes them. */
function problemNumbers(input: AnalysisInput): number[] {
  const { spec } = input;
  const outlines = robotFootprints(input.bumperLengthMeters, input.bumperWidthMeters, input.footprints ?? []);
  const outline = (name: string) => outlines.findIndex((f) => f.name === name);
  // an event for a footprint the robot doesn't have changes nothing (the checks say so)
  const switchesTo = (e: PathSpec["events"][number]) => (eventChangesFootprint(e) && outline(e.footprint) >= 0 ? outline(e.footprint) : Number.NaN);
  const hulls = hullsOf(input.obstacles);
  return [
    ...robotNumbers(input.robot),
    ...specNumbers(spec),
    spec.events.length, ...spec.events.flatMap((e) => [e.waypoint, e.meters, switchesTo(e)]),
    outlines.length, ...outlines.flatMap((f) => [f.frontMeters, f.backMeters, f.leftMeters, f.rightMeters, f.retractSeconds]),
    Math.max(0, outline(spec.startFootprint)),
    input.fieldLengthMeters, input.fieldWidthMeters,
    hulls.length, ...hulls.flatMap((o) => [o.hull.length, ...o.hull.flat()]),
    CHECKS.bumperMarginMeters,
  ];
}

/** What Rust's number for a thing in the way stands for. */
const nameOf = (input: AnalysisInput, what: number) => (what < 0 ? "the field wall" : hullsOf(input.obstacles)[what]!.name);

/** How far the swept bumpers (or footprint, where an event has a mechanism out) fall short of the margin from each obstacle and the field wall. */
export function shortfall(input: AnalysisInput): Shortfall {
  const [total, least, worst, s, x, y] = rust().run(Float64Array.from(problemNumbers(input)), (r) => r.myelin_shortfall());
  return { total: total!, least: least!, worst: nameOf(input, worst!), s: s!, x: x!, y: y! };
}

/** Why each waypoint stays put when moving waypoints is on (null = the optimiser may move it). */
export function whyFixed(
  spec: PathSpec,
  locked: readonly boolean[],
  segment: readonly [number, number] | null = null,
): (string | null)[] {
  const n = spec.waypoints.length;
  const why: (string | null)[] = spec.waypoints.map((_, i) =>
    i === 0 || i === n - 1
      ? "the start and end poses stay put"
      : locked[i] === true
        ? "locked"
        : segment && (i <= Math.min(...segment) || i >= Math.max(...segment))
          ? "outside the segment"
          : null,
  );
  const anchor = (p: number) => {
    for (const i of [Math.floor(p), Math.ceil(p)]) if (i >= 0 && i < n) why[i] ??= "a zone starts or ends here";
  };
  for (const z of [...spec.facePointZones, ...spec.constraintZones]) {
    anchor(z.fromWaypoint);
    anchor(z.toWaypoint);
  }
  return why;
}

/** The waypoints that must stay put when moving waypoints is on (see whyFixed). */
export function fixedWaypoints(spec: PathSpec, locked: readonly boolean[], segment: readonly [number, number] | null = null): boolean[] {
  return whyFixed(spec, locked, segment).map((w) => w !== null);
}

/** The waypoints whose tangents may change: all of them, or the segment's (its ends included), less those shaped by hand. */
export function turnableWaypoints(spec: PathSpec, segment: readonly [number, number] | null = null, shaped: readonly boolean[] = []): number[] {
  const n = spec.waypoints.length;
  if (n < 2) return [];
  const [a, b] = segment ? [Math.max(0, Math.min(...segment)), Math.min(n - 1, Math.max(...segment))] : [0, n - 1];
  return spec.waypoints.map((_, i) => i).filter((i) => i >= a && i <= b && shaped[i] !== true);
}

/** Says what the optimiser will change, for the button's tooltip. */
export function whatMoves(spec: PathSpec, options: Pick<OptimiseOptions, "moveWaypoints" | "locked" | "shaped" | "segment" | "corridorMeters">): string {
  const t = turnableWaypoints(spec, options.segment, options.shaped).length;
  const kept = turnableWaypoints(spec, options.segment).length - t;
  const hand = kept > 0 ? `, keeping the ${kept} you shaped by hand` : "";
  const curves = `Reshape the curve at ${t} waypoint${t === 1 ? "" : "s"} (tangent directions and scales; the speeds follow)${hand}`;
  if (!options.moveWaypoints) return `${curves}. Waypoints and headings stay where they are.`;
  const m = fixedWaypoints(spec, options.locked, options.segment).filter((f) => !f).length;
  return `${curves}, and move ${m} unlocked waypoint${m === 1 ? "" : "s"} within ${options.corridorMeters} m, keeping their headings.`;
}

/** An obstacle's name in a sentence: "the red hub", "the wall". */
export function named(what: string): string {
  if (/^(the )?field wall$/.test(what)) return "the wall";
  return /^(the |obstacle )/.test(what) ? what : `the ${what}`;
}

/** The plain-words reason a result isn't clear, and what to do about it. */
export function blockedMessage(
  r: Pick<OptimiseResult, "blockedBy" | "blockedAt">,
  options: Pick<OptimiseOptions, "moveWaypoints" | "corridorMeters"> & Partial<Pick<OptimiseOptions, "shaped">>,
): string {
  const what = named(r.blockedBy ?? "the obstacles");
  const where = r.blockedAt ? ` between waypoints ${r.blockedAt.fromWaypoint} and ${r.blockedAt.fromWaypoint + 1}` : "";
  // a handle held by hand may be what bends it into the way
  const k = r.blockedAt?.fromWaypoint;
  const held = k === undefined ? undefined : [k, k + 1].find((i) => options.shaped?.[i] === true);
  const reset = held === undefined ? "" : `, or reset waypoint ${held}'s curve to auto`;
  return options.moveWaypoints
    ? `Can't clear ${what}${where} within ${options.corridorMeters} m: widen the corridor or move a waypoint${reset}.`
    : `Can't clear ${what}${where}: move a waypoint${reset}.`;
}

/** How the search stands, as myelin_optimiser_run writes it. */
interface Standing {
  readonly evaluations: number;
  readonly converged: boolean;
  readonly beforeSeconds: number;
  readonly bestSeconds: number;
  readonly bestClearance: number;
  readonly improved: boolean;
  readonly blockedBy: string | null;
  readonly blockedAt: BlockedAt | null;
  /** The best path's numbers. */
  readonly best: Float64Array;
}

/** Evaluations between looks at the clock. */
const LOOK = 25;

export class Optimiser {
  private readonly input: AnalysisInput;
  private readonly options: OptimiseOptions;
  private readonly free: readonly number[];
  private readonly turned: readonly number[];
  private readonly library: RustLibrary;
  private readonly at: number;
  private now: Standing;

  /** Throws when the path can't be planned, with why. */
  constructor(input: AnalysisInput, options: OptimiseOptions) {
    this.input = input;
    this.options = options;
    const { spec } = input;
    const fixed = fixedWaypoints(spec, options.locked, options.segment);
    this.free = options.moveWaypoints ? fixed.flatMap((f, i) => (f ? [] : [i])) : [];
    this.turned = turnableWaypoints(spec, options.segment, options.shaped);
    this.library = rust();
    const numbers = Float64Array.from([
      ...problemNumbers(input),
      options.corridorMeters, options.optimiseScales ? 1 : 0, options.seed >>> 0,
      this.free.length, ...this.free,
      this.turned.length, ...this.turned,
    ]);
    try {
      this.at = this.library.run(numbers, (r) => r.myelin_optimiser_new())[0]!;
    } catch (e) {
      throw new Error(`the path can't be planned: ${(e as Error).message}`);
    }
    this.now = this.go(0);
  }

  /** Searches until it has tried `limit` paths in all. */
  private go(limit: number): Standing {
    const n = this.library.run(new Float64Array(0), (r) => r.myelin_optimiser_run(this.at, limit));
    const [evaluations, converged, beforeSeconds, bestSeconds, bestClearance, improved, blocked, s, x, y, fromWaypoint, suggestX, suggestY] = n;
    return {
      evaluations: evaluations!,
      converged: converged === 1,
      beforeSeconds: beforeSeconds!,
      bestSeconds: bestSeconds!,
      bestClearance: bestClearance!,
      improved: improved === 1,
      blockedBy: blocked === -3 ? null : blocked === -2 ? "the reversal" : nameOf(this.input, blocked!),
      blockedAt: Number.isNaN(s!) ? null : { s: s!, x: x!, y: y!, fromWaypoint: fromWaypoint!, suggestX: suggestX!, suggestY: suggestY! },
      best: n.subarray(13),
    };
  }

  get evaluationCount(): number {
    return this.now.evaluations;
  }

  get beforeSeconds(): number {
    return this.now.beforeSeconds;
  }

  get bestSeconds(): number {
    return this.now.bestSeconds;
  }

  /** The best path so far: the one it was given while nothing beats it. */
  get best(): PathSpec {
    const { spec } = this.input;
    if (!this.now.improved) return spec;
    const n = this.now.best;
    const meters = n.subarray(4 * spec.waypoints.length);
    const placed = <T extends { readonly meters: number }>(items: readonly T[], from: number) =>
      items.map((item, i): T => (Number.isNaN(item.meters) ? item : { ...item, meters: meters[from + i]! }));
    return {
      ...spec,
      waypoints: spec.waypoints.map((w, i) => ({
        ...w,
        xMeters: n[4 * i]!,
        yMeters: n[4 * i + 1]!,
        tangentRadians: n[4 * i + 2]!,
        tangentScale: n[4 * i + 3]!,
      })),
      rotationTargets: placed(spec.rotationTargets, 0),
      events: placed(spec.events, spec.rotationTargets.length),
    };
  }

  /** Searches until a budget runs out or shouldStop() says so; returns why it stopped. */
  run(evaluationLimit: number, deadline: number, shouldStop: () => boolean = () => false): OptimiseResult["stoppedBy"] | null {
    while (!this.now.converged) {
      if (this.now.evaluations >= this.options.maxEvaluations) return "evaluations";
      if (performance.now() >= deadline) return "time";
      if (shouldStop()) return "cancelled";
      if (this.now.evaluations >= evaluationLimit) return null;
      this.now = this.go(Math.min(this.now.evaluations + LOOK, evaluationLimit, this.options.maxEvaluations));
    }
    return "converged";
  }

  result(stoppedBy: OptimiseResult["stoppedBy"]): OptimiseResult {
    const { beforeSeconds, bestSeconds, evaluations, improved, blockedBy, blockedAt, bestClearance } = this.now;
    return {
      spec: this.best,
      beforeSeconds,
      afterSeconds: improved ? bestSeconds : beforeSeconds,
      evaluations,
      stoppedBy,
      free: this.free,
      turned: this.turned,
      changed: improved,
      clear: blockedBy === null,
      blockedBy,
      blockedAt,
      clearanceMeters: bestClearance,
    };
  }

  /** Gives its memory back. */
  close(): void {
    this.library.call((r) => r.myelin_optimiser_free(this.at));
  }
}

/** Runs to completion in one go (tests, and the worker's chunks use the class directly). */
export function optimise(input: AnalysisInput, options: Partial<OptimiseOptions> = {}): OptimiseResult {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const o = new Optimiser(input, opts);
  const deadline = performance.now() + opts.timeBudgetMs;
  const result = o.result(o.run(Infinity, deadline) ?? "evaluations");
  o.close();
  return result;
}

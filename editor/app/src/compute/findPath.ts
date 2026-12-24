// What Optimise path runs: the quickest curve through the drawn points that keeps the bumpers clear, found with as little
// change to the drawing as will do. In order:
//   1. a point where the robot itself is too close to something moves the shortest way clear (NUDGE_METERS at most;
//      never a locked one or one on a named point);
//   2. the curve is reshaped (optimiser.ts);
//   3. if no curve through the points is clear, the robot's planner (route.ts) routes round what they hit, one stretch
//      at a time, and that curve is shaped instead.
// Limited to a segment, only the curve changes. It is a generator so that its worker can hear a cancel between chunks.

import { robotGaps, type RustPosePlanner } from "../../../core/src/index.ts";
import { moveWaypoint } from "../model/edits.ts";
import type { EditorPath, FieldDoc } from "../model/project.ts";
import { analyse, CHECKS, type Analysis, type AnalysisInput } from "./analysis.ts";
import { outlineAtS } from "./footprints.ts";
import { Optimiser, shortfall, type OptimiseOptions, type OptimiseResult } from "./optimiser.ts";
import { hullsOf } from "./polygons.ts";
import { firstCollision, headingAt, routeAround } from "./route.ts";

/** The furthest a point moves to get clear: past this it was drawn there on purpose, or is lost inside something. */
export const NUDGE_METERS = 0.5;

/** Room past the margin a moved point gets, so the curve can leave it. */
const SPARE_METERS = 0.01;
const RING_METERS = 0.005;
const DIRECTIONS = 72;
/** Stretches it routes round before it gives up. */
const MOST_ROUTES = 6;
const CHUNK = 25;

/** The path to look at; its robot and field are in `input` (whose spec is the path's). */
export interface FindRequest {
  readonly path: EditorPath;
  readonly input: AnalysisInput;
  readonly field: FieldDoc;
  readonly options: OptimiseOptions;
}

export interface Moved {
  readonly waypoint: number;
  readonly meters: number;
  /** What it was too close to. */
  readonly from: string;
}

/** A point it may not move, or can't move far enough, that is too close to something. */
export interface Stuck {
  readonly waypoint: number;
  readonly what: string;
  readonly clearanceMeters: number;
  readonly why: "locked" | "named" | "far";
}

export interface Found {
  /** The path with the result in: its points moved or added where that was needed. */
  readonly path: EditorPath;
  /** The shaping run's result; its times are against the path as drawn. */
  readonly result: OptimiseResult;
  readonly moved: readonly Moved[];
  readonly stuck: readonly Stuck[];
  /** What the planner put in, when it was needed: its headings are the path's last rotation targets. */
  readonly routed: { readonly added: number; readonly removed: number; readonly headings: number } | null;
  /** Where the result is under the margin, when it isn't clear. */
  readonly tight: { readonly what: string; readonly clearanceMeters: number; readonly hits: boolean; readonly x: number; readonly y: number } | null;
}

export interface Progress {
  readonly evaluations: number;
  readonly beforeSeconds: number;
  readonly bestSeconds: number;
  readonly best: EditorPath["spec"];
}

/** Moves each point whose robot is under the margin the shortest way clear of everything. */
export function moveClear(path: EditorPath, a: Analysis, input: AnalysisInput): { path: EditorPath; moved: Moved[]; stuck: Stuck[] } {
  const solid = hullsOf(input.obstacles);
  const moved: Moved[] = [];
  const stuck: Stuck[] = [];
  let out = path;
  path.spec.waypoints.forEach((w, i) => {
    const s = a.waypointS[i]!;
    const outline = outlineAtS(a.outlines, s).footprint;
    const heading = Number.isNaN(w.headingRadians) ? headingAt(a, s) : w.headingRadians;
    const gapsAt = (x: number[], y: number[]) =>
      robotGaps({ x, y, heading: x.map(() => heading), outline: () => outline }, solid.map((o) => o.hull), input.fieldLengthMeters, input.fieldWidthMeters);
    const here = gapsAt([w.xMeters], [w.yMeters]);
    let clearance = here.wall[0]!;
    let what = "field wall";
    here.obstacles.forEach((g, k) => {
      if (g[0]! < clearance) [clearance, what] = [g[0]!, solid[k]!.name];
    });
    if (clearance >= CHECKS.bumperMarginMeters - 1e-9) return;
    if (path.pinned[i] === true || path.links[i] !== null) {
      stuck.push({ waypoint: i, what, clearanceMeters: clearance, why: path.pinned[i] === true ? "locked" : "named" });
      return;
    }
    const x: number[] = [];
    const y: number[] = [];
    for (let r = 1; r * RING_METERS <= NUDGE_METERS + 1e-9; r++) {
      for (let d = 0; d < DIRECTIONS; d++) {
        const angle = (2 * Math.PI * d) / DIRECTIONS;
        x.push(round(w.xMeters + r * RING_METERS * Math.cos(angle)));
        y.push(round(w.yMeters + r * RING_METERS * Math.sin(angle)));
      }
    }
    const gaps = gapsAt(x, y);
    const room = (k: number) => gaps.obstacles.reduce((least, g) => Math.min(least, g[k]!), gaps.wall[k]!);
    // the nearest ring with room on it, and the direction with the most
    let best = -1;
    for (let k = 0; k < x.length && (best < 0 || k % DIRECTIONS !== 0); k++) {
      if (room(k) >= CHECKS.bumperMarginMeters + SPARE_METERS && (best < 0 || room(k) > room(best))) best = k;
    }
    if (best < 0) {
      stuck.push({ waypoint: i, what, clearanceMeters: clearance, why: "far" });
      return;
    }
    out = moveWaypoint(out, i, x[best]!, y[best]!);
    moved.push({ waypoint: i, meters: Math.hypot(x[best]! - w.xMeters, y[best]! - w.yMeters), from: what });
  });
  return { path: out, moved, stuck };
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/** Runs the whole search, a chunk of plans at a time. Throws when the path can't be planned, with why. */
export function* findPath(
  { path, input, field, options }: FindRequest,
  plannerFor: (numbers: number[]) => RustPosePlanner,
  cancelled: () => boolean = () => false,
): Generator<Progress, Found, void> {
  const drawn = analyse(input);
  if (!drawn.ok) throw new Error(`the path can't be planned: ${drawn.error}`);
  const beforeSeconds = drawn.totalTimeSeconds;
  const deadline = performance.now() + options.timeBudgetMs;

  function* shape(p: EditorPath, o: OptimiseOptions): Generator<Progress, OptimiseResult, void> {
    const search = new Optimiser({ ...input, spec: p.spec }, { ...o, shaped: p.shaped });
    try {
      for (;;) {
        const stopped = search.run(search.evaluationCount + CHUNK, deadline, cancelled);
        yield { evaluations: search.evaluationCount, beforeSeconds, bestSeconds: search.bestSeconds, best: search.best };
        if (stopped) return { ...search.result(stopped), beforeSeconds };
      }
    } finally {
      search.close();
    }
  }
  const found = (p: EditorPath, result: OptimiseResult, rest: Pick<Found, "moved" | "stuck" | "routed">): Found => {
    const c = result.clear ? null : shortfall({ ...input, spec: result.spec });
    const tight = c && c.least < CHECKS.bumperMarginMeters - 1e-9 ? { what: c.worst.replace(/^the /, ""), clearanceMeters: c.least, hits: c.least <= 0, x: c.x, y: c.y } : null;
    return { path: { ...p, spec: result.spec }, result, tight, ...rest };
  };

  if (options.segment) return found(path, yield* shape(path, options), { moved: [], stuck: [], routed: null });

  const { path: start, moved, stuck } = moveClear(path, drawn, input);
  const first = yield* shape(start, options);
  if (first.clear || cancelled()) return found(start, first, { moved, stuck, routed: null });

  // no curve through the points is clear: route round what they hit
  let way = start;
  const routed = { added: 0, removed: 0, headings: 0 };
  let short = Infinity;
  for (let k = 0; k < MOST_ROUTES && !cancelled(); k++) {
    const a = analyse({ ...input, spec: way.spec });
    if (!a.ok || !firstCollision(a)) break;
    const now = shortfall({ ...input, spec: way.spec }).total;
    if (k > 0 && now >= short) break; // no better for the last one
    short = now;
    const r = routeAround(way, a, { ...input, footprints: input.footprints ?? [], field }, plannerFor);
    if (!r.ok) break;
    way = r.path;
    routed.added += r.added;
    routed.removed += r.removed;
    routed.headings += r.headings;
  }
  if (way !== start) {
    // the route's points stay where the planner put them
    const second = yield* shape(way, { ...options, moveWaypoints: false, locked: way.spec.waypoints.map(() => true) });
    const f = found(way, second, { moved, stuck, routed });
    if (!f.tight?.hits) return f;
  }
  return found(start, first, { moved, stuck, routed: null });
}

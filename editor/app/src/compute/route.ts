// "Route around obstacles": the robot's own planner (PosePlanner, the Rust library built for the browser) plans a way
// round the first stretch where the swept bumpers hit something. Where the pieces of its curve join become unlocked
// pass-through waypoints with the curve's direction there, and where it turns the robot on the way becomes a heading along
// the path. The waypoints either side of the stretch stay where they are, and so does any waypoint between them that is
// locked, linked to a named point or has a heading (the route goes through it, one leg at a time); the plain pass-through
// points in between are what the route replaces. A leg that already has headings or point-towards zones on it keeps those
// and gets none of the planner's. It doesn't optimise: the caller runs the curves-only optimiser on the result. Where an
// event has a mechanism out over the stretch, the planner plans with that footprint (every one in force there, merged).

import {
  BUMPERS, makeRotationTarget, Path, plannerNumbers, robotGaps, RustPanic, type FootprintExtension, type PosePlan, type RobotConfig, type RustPosePlanner,
} from "../../../core/src/index.ts";
import { addRotationTarget, deleteWaypoint, insertWaypoint, removeRotationTarget, setTangent } from "../model/edits.ts";
import { round5, round5Radians } from "../model/positions.ts";
import type { EditorPath, FieldDoc } from "../model/project.ts";
import { CHECKS, type Analysis } from "./analysis.ts";
import { outlineAtS, outlineOver } from "./footprints.ts";
import { hullsOf, shortfall } from "./optimiser.ts";

export interface RouteSetup {
  readonly field: FieldDoc;
  readonly robot: RobotConfig;
  readonly bumperLengthMeters: number;
  readonly bumperWidthMeters: number;
  /** The robot's mechanisms, which the analysis' outlines come from. */
  readonly footprints: readonly FootprintExtension[];
}

export type RouteOutcome =
  | {
      readonly ok: true;
      /** The path with the route's points in (and the pass-through points they replace gone). */
      readonly path: EditorPath;
      readonly added: number;
      readonly removed: number;
      /** Headings along the path it added: the last ones in the path's list. */
      readonly headings: number;
      /** The waypoints either side of the stretch it routed round (indices in the original path). */
      readonly from: number;
      readonly to: number;
    }
  | { readonly ok: false; readonly reason: string };

/** The limits a path plans with when it sets none. */
const DEFAULT_SPEED = 4;
const DEFAULT_ACCEL = 6;

/** Points of the planned curve closer than this to the one before, or to the leg's end, are left out, metres. */
const CLOSE_METERS = 0.02;

/** The first stretch where the bumpers hit something (or, failing that, come under the margin). */
export function firstCollision(a: Analysis): { sFrom: number; sTo: number } | null {
  const bumper = a.checks.filter((c) => c.kind === "bumper");
  const hit = bumper.find((c) => c.severity === "error") ?? bumper[0];
  return hit ? { sFrom: hit.sFrom, sTo: hit.sTo } : null;
}

/** The plan's heading at s metres (0 before there is one). */
function headingAt(a: Analysis, s: number): number {
  const st = a.stations;
  let i = 0;
  while (i + 1 < st.s.length && st.s[i + 1]! <= s + 1e-9) i++;
  return st.heading[i] ?? 0;
}

/** Plans round the first collision on the path the analysis is for. `plannerFor` builds a planner, or finds a kept one. */
export function routeAround(
  path: EditorPath,
  a: Analysis,
  setup: RouteSetup,
  plannerFor: (numbers: number[]) => RustPosePlanner,
): RouteOutcome {
  const stretch = firstCollision(a);
  if (!stretch) return { ok: false, reason: "Nothing to route around: the path clears every obstacle." };
  const n = path.spec.waypoints.length;
  const s = a.waypointS;
  let from = 0;
  for (let i = 0; i < n; i++) if (s[i]! <= stretch.sFrom + 1e-9) from = i;
  let to = n - 1;
  for (let i = n - 1; i >= 0; i--) if (s[i]! >= stretch.sTo - 1e-9) to = i;
  if (to <= from) to = Math.min(n - 1, from + 1);
  const kept = (i: number) =>
    i === from || i === to || path.pinned[i] === true || path.links[i] !== null || !Number.isNaN(path.spec.waypoints[i]!.headingRadians);
  const legs: number[] = [];
  for (let i = from; i <= to; i++) if (kept(i)) legs.push(i);

  const spec = path.spec;
  // where the robot stands at a waypoint: its heading, or for a pass-through point the plan's there
  const pose = (i: number) => {
    const w = spec.waypoints[i]!;
    return [w.xMeters, w.yMeters, Number.isNaN(w.headingRadians) ? headingAt(a, s[i]!) : w.headingRadians] as const;
  };
  // a waypoint the robot can't stand on: say so (the route goes between waypoints and never moves them)
  const solid = hullsOf(setup.field.obstacles);
  for (const i of legs) {
    const here = outlineAtS(a.outlines, s[i]!).footprint;
    const [x, y, heading] = pose(i);
    const gaps = robotGaps(
      { x: [x], y: [y], heading: [heading], outline: () => here },
      solid.map((o) => o.hull),
      setup.field.lengthMeters,
      setup.field.widthMeters,
    );
    const hit = solid.find((_, k) => gaps.obstacles[k]![0]! <= 0);
    if (!hit) continue;
    return {
      ok: false,
      reason:
        `Waypoint ${i}'s ${here.name === BUMPERS ? "bumpers are" : `outline (with ${here.name}) is`} inside the ${hit.name}. ` +
        "Move it out first: Route around goes between your waypoints and doesn't move them.",
    };
  }

  const plans: PosePlan[] = [];
  for (let k = 0; k + 1 < legs.length; k++) {
    try {
      const planner = plannerFor(
        plannerNumbers({
          robot: setup.robot,
          bumperLengthMeters: setup.bumperLengthMeters,
          bumperWidthMeters: setup.bumperWidthMeters,
          marginMeters: CHECKS.bumperMarginMeters,
          maxMetersPerSecond: Number.isFinite(spec.maxMetersPerSecond) ? spec.maxMetersPerSecond : DEFAULT_SPEED,
          maxMetersPerSecondSquared: Number.isFinite(spec.maxMetersPerSecondSquared) ? spec.maxMetersPerSecondSquared : DEFAULT_ACCEL,
          footprint: outlineOver(a.outlines, s[from]!, s[to]!),
          fieldLengthMeters: setup.field.lengthMeters,
          fieldWidthMeters: setup.field.widthMeters,
          obstacles: setup.field.obstacles.map((o) => o.polygon),
        }),
      );
      plans.push(planner.plan({ start: pose(legs[k]!), velocity: [0, 0], goal: pose(legs[k + 1]!), endSpeed: 0, endTangent: Number.NaN }));
    } catch (e) {
      if (e instanceof RustPanic) throw e;
      return { ok: false, reason: `No route from waypoint ${legs[k]} to ${legs[k + 1]}: ${(e as Error).message}.` };
    }
  }

  // a leg with headings or point-towards zones on it keeps those
  const at = (p: { readonly waypoint: number; readonly meters: number }) => (Number.isNaN(p.waypoint) ? p.meters : waypointS(s, p.waypoint));
  const hasOwn = (i: number, j: number) =>
    spec.rotationTargets.some((t) => at(t) > s[i]! && at(t) < s[j]!) || spec.facePointZones.some((z) => z.toWaypoint > i && z.fromWaypoint < j);

  // drop the plain pass-through points between, back to front, then put each leg's points in after its start
  let out = path;
  let removed = 0;
  for (let i = to - 1; i > from; i--) {
    if (!kept(i)) {
      out = deleteWaypoint(out, i);
      removed++;
    }
  }
  // indices of the kept waypoints after the deletions
  let dropped = 0;
  const keptAfter: number[] = [];
  for (let i = from; i <= to; i++) {
    if (kept(i)) keptAfter.push(i - dropped);
    else dropped++;
  }
  // legs back to front (earlier indices stay put); within a leg front to back, each point splitting what is left of the
  // stretch where the planned curve does, so things placed by waypoint position keep their place
  let added = 0;
  const turns: { waypoint: number; radians: number }[] = [];
  for (let k = plans.length - 1; k >= 0; k--) {
    const { headings, lengthMeters } = plans[k]!;
    const joins: PosePlan["joins"][number][] = [];
    for (const j of plans[k]!.joins) {
      if (j.s - (joins.at(-1)?.s ?? 0) > CLOSE_METERS && lengthMeters - j.s > CLOSE_METERS) joins.push(j);
    }
    const first = keptAfter[k]!;
    joins.forEach((j, m) => {
      const before = m === 0 ? 0 : joins[m - 1]!.s;
      out = insertWaypoint(out, first + m, (j.s - before) / (lengthMeters - before), round5(j.x), round5(j.y));
      out = setTangent(out, first + m + 1, round5Radians(j.direction), 1);
    });
    added += joins.length;
    for (const t of turns) t.waypoint += joins.length;
    if (hasOwn(legs[k]!, legs[k + 1]!)) continue;
    const marks = [0, ...joins.map((j) => j.s), lengthMeters];
    for (const h of headings.slice(1, -1)) {
      const p = marks.filter((m) => m <= h.s).length - 1;
      turns.push({ waypoint: first + p + (h.s - marks[p]!) / (marks[p + 1]! - marks[p]!), radians: h.radians });
    }
  }
  turns.sort((p, q) => p.waypoint - q.waypoint);
  for (const t of turns) out = addRotationTarget(out, makeRotationTarget(round5(t.waypoint), Number.NaN, round5Radians(t.radians)));
  out = withoutSpareHeadings(out, spec.rotationTargets.length, setup);
  return { ok: true, path: out, added, removed, headings: out.spec.rotationTargets.length - spec.rotationTargets.length, from, to };
}

/** Drops each heading from the first-th on that the path keeps its clearance without: the planner can set dozens. */
function withoutSpareHeadings(path: EditorPath, first: number, setup: RouteSetup): EditorPath {
  if (path.spec.rotationTargets.length === first) return path;
  const input = { ...setup, spec: path.spec, fieldLengthMeters: setup.field.lengthMeters, fieldWidthMeters: setup.field.widthMeters, obstacles: setup.field.obstacles };
  const hulls = hullsOf(setup.field.obstacles);
  const short = (p: EditorPath) => shortfall(Path.build(p.spec, setup.robot), input, hulls, CHECKS.bumperMarginMeters).total;
  let out = path;
  const most = short(path);
  for (let i = path.spec.rotationTargets.length - 1; i >= first; i--) {
    const without = removeRotationTarget(out, i);
    if (short(without) <= most) out = without;
  }
  return out;
}

/** Metres along the path at a waypoint-relative position. */
function waypointS(s: readonly number[], p: number): number {
  const k = Math.min(s.length - 2, Math.max(0, Math.floor(p)));
  return s[k]! + (p - k) * (s[k + 1]! - s[k]!);
}

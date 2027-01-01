// What a partner team needs to make a planned auto in PathPlanner or Choreo by hand: where it is when, and waypoints to type.

import { PathGeometry } from "../../../core/src/index.ts";
import type { Leg, Route } from "./cycles.ts";

export interface Timed {
  readonly name: string;
  readonly does: "start" | "score" | "pickup" | "point";
  /** There from and until, seconds from the start of auto. */
  readonly from: number;
  readonly to: number;
  readonly x: number;
  readonly y: number;
  /** Radians. */
  readonly heading: number;
}

export function stopsOf(route: Route): Timed[] {
  let t = 0;
  return route.stops.map(({ spot, seconds, wait = 0 }, i) => {
    const from = t;
    const to = from + seconds + wait;
    t = to + (route.legs[i]?.run.arriveSeconds ?? 0);
    return { name: spot.name, does: i === 0 ? "start" : spot.kind, from, to, x: spot.x, y: spot.y, heading: spot.heading };
  });
}

export interface Typed {
  readonly x: number;
  readonly y: number;
  /** Which way it drives there, and which way it faces, radians. */
  readonly direction: number;
  readonly heading: number;
}

/** A drive's waypoints, each with its direction and heading, as its planned path has them. */
export function waypointsOf({ spec, analysis }: Pick<Leg, "spec" | "analysis">): Typed[] {
  const { x, y, heading } = analysis.stations;
  let from = 0;
  return spec.waypoints.map((w, k) => {
    // the nearest place along the path, each after the one before
    let at = from;
    if (k === spec.waypoints.length - 1) at = x.length - 1;
    else if (k > 0) for (let i = from; i < x.length; i++) if (Math.hypot(x[i]! - w.xMeters, y[i]! - w.yMeters) < Math.hypot(x[at]! - w.xMeters, y[at]! - w.yMeters)) at = i;
    from = at;
    const [a, b] = [Math.max(0, at - 1), Math.min(x.length - 1, at + 1)];
    return { x: w.xMeters, y: w.yMeters, direction: Math.atan2(y[b]! - y[a]!, x[b]! - x[a]!), heading: Number.isFinite(w.headingRadians) ? w.headingRadians : heading[at]! };
  });
}

/** Where a drive has to face some way between its waypoints, as over a bump (bumpRule.ts). */
export function turnsOf({ spec, analysis }: Pick<Leg, "spec" | "analysis">): Omit<Typed, "direction">[] {
  const { s, x, y } = analysis.stations;
  const curve = PathGeometry.build(spec.waypoints);
  return spec.rotationTargets.map((t) => {
    const at = Number.isNaN(t.waypoint) ? t.meters : curve.sAtWaypoint(t.waypoint);
    const i = Math.max(0, s.findIndex((v) => v >= at - 1e-6));
    return { x: x[i]!, y: y[i]!, heading: t.headingRadians };
  });
}

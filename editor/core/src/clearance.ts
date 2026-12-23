// How far the robot is from the obstacles and the wall along a path (rust/src/clearance.rs).

import type { Footprint } from "./footprint.ts";
import { rust } from "./rust.ts";

export interface RobotPoses {
  readonly x: ArrayLike<number>;
  readonly y: ArrayLike<number>;
  readonly heading: ArrayLike<number>;
  /** The robot's outline at each. */
  readonly outline: (i: number) => Footprint;
}

export interface Gaps {
  /** To the field wall at each pose, metres; minus how far the robot is past it. */
  readonly wall: Float64Array;
  /** To each obstacle at each pose, metres; minus the overlap where the robot hits. */
  readonly obstacles: readonly Float64Array[];
}

/**
 * The gaps at every pose, in one call. Obstacles are convex, with three corners or more (ConvexPolygon.of). A gap of `near` or
 * more may come back smaller than it is, but never under `near`: much quicker, when only close ones matter.
 */
export function robotGaps(
  poses: RobotPoses,
  obstacles: readonly (readonly (readonly [number, number])[])[],
  fieldLengthMeters: number,
  fieldWidthMeters: number,
  near = Infinity,
): Gaps {
  const n = poses.x.length;
  const input = new Float64Array(5 + 7 * n + obstacles.reduce((sum, o) => sum + 1 + 2 * o.length, 0));
  let at = 0;
  const put = (v: number) => (input[at++] = v);
  put(fieldLengthMeters);
  put(fieldWidthMeters);
  put(near);
  put(n);
  for (let i = 0; i < n; i++) {
    const f = poses.outline(i);
    put(poses.x[i]!);
    put(poses.y[i]!);
    put(poses.heading[i]!);
    put(f.frontMeters);
    put(f.backMeters);
    put(f.leftMeters);
    put(f.rightMeters);
  }
  put(obstacles.length);
  for (const o of obstacles) {
    put(o.length);
    for (const [x, y] of o) {
      put(x);
      put(y);
    }
  }
  const all = rust().run(input, (r) => r.myelin_gaps());
  const row = (k: number) => all.subarray(k * n, (k + 1) * n);
  return { wall: row(0), obstacles: obstacles.map((_, k) => row(k + 1)) };
}

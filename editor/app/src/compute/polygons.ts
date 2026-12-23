// Obstacles as the editor's checks take them.

import { convexHull } from "../../../core/src/index.ts";

export type Pt = readonly [number, number];

export interface Hull {
  readonly name: string;
  readonly hull: Pt[];
}

/** The obstacles as convex hulls (degenerate ones dropped). */
export function hullsOf(obstacles: readonly { readonly name: string; readonly polygon: readonly Pt[] }[]): Hull[] {
  return obstacles.flatMap((o) => {
    const hull = convexHull(o.polygon);
    return hull ? [{ name: o.name, hull }] : [];
  });
}

/** Whether the robot can load this obstacle (see convexHull). */
export const solidObstacle = (polygon: readonly Pt[]): boolean => convexHull(polygon) !== null;

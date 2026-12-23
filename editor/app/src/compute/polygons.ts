// Obstacles as the editor's checks take them.

import { convexHull } from "../../../core/src/index.ts";

export type Pt = readonly [number, number];

/** Whether the robot can load this obstacle (see convexHull). */
export const solidObstacle = (polygon: readonly Pt[]): boolean => convexHull(polygon) !== null;

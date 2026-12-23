// The field as the robot reads it: a port of lib's FieldMap, which refuses obstacles it can't make a convex hull of.

import { convexHull } from "./polygon.ts";

/** The static field: size and obstacles (each replaced by its convex hull), centre origin. */
export interface FieldMap {
  readonly lengthMeters: number;
  readonly widthMeters: number;
  readonly names: readonly string[];
  readonly obstacles: readonly (readonly (readonly [number, number])[])[];
}

/** field.json's tree (the editor's format: {field: {length_m, width_m}, obstacles: [{name, polygon}]}). */
export function fieldFromJson(root: {
  field: { length_m: number; width_m: number };
  obstacles?: readonly { name?: string; polygon: readonly (readonly number[])[] }[];
}): FieldMap {
  const names: string[] = [];
  const obstacles: (readonly (readonly [number, number])[])[] = [];
  for (const o of root.obstacles ?? []) {
    const hull = convexHull(o.polygon.map((p) => [p[0]!, p[1]!] as const));
    if (!hull) throw new RangeError("a polygon needs at least three distinct corners");
    obstacles.push(hull);
    names.push(o.name ?? `obstacle ${obstacles.length}`);
  }
  if (!(root.field.length_m > 0) || !(root.field.width_m > 0)) throw new RangeError("field size must be positive");
  return { lengthMeters: root.field.length_m, widthMeters: root.field.width_m, names, obstacles };
}

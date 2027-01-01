// The field's own places (editor/app/src/season/), as the named points a new project starts with. From there on they are
// points like any other: moved, renamed, linked and deleted.

import { SEASON } from "../season/current.ts";
import type { SeasonSpot } from "../season/season.ts";
import type { NamedPoint } from "./project.ts";

/** Red's: the alliance paths are drawn for. */
export const FIELD_SPOTS: readonly SeasonSpot[] = SEASON.spots;
/** The other alliance's: planned to only when asked for by name, and never on the field as points. */
export const FAR_SPOTS: readonly SeasonSpot[] = SEASON.farSpots;

/** Their ids are the same in every project, so one can be told from a point the user made. */
export const FIELD_POINTS: readonly NamedPoint[] = FIELD_SPOTS.map((s) => ({ id: `field-${s.name.replaceAll(" ", "-")}`, ...s }));

const lower = (p: { readonly name: string }) => p.name.toLowerCase();

/** Whether any of the field's are in the list, moved and renamed or not. */
export const hasFieldPoints = (points: readonly NamedPoint[]) => points.some((p) => FIELD_POINTS.some((f) => f.id === p.id));

/** The list with the field's points it hasn't got, but for names the user has a point of. */
export function withFieldPoints(points: readonly NamedPoint[]): readonly NamedPoint[] {
  const taken = new Set(points.flatMap((p) => [p.id, lower(p)]));
  return [...FIELD_POINTS.filter((f) => !taken.has(f.id) && !taken.has(lower(f))), ...points];
}

/** One of the field's, as it came. */
export function asItCame(p: NamedPoint): boolean {
  const f = FIELD_POINTS.find((q) => q.id === p.id);
  return f !== undefined && f.name === p.name && f.kind === p.kind && f.x === p.x && f.y === p.y && f.heading === p.heading;
}

/** A project's points with the ones kept on this computer over them. One of the field's as it came gives way to the project's. */
export function withKept(project: readonly NamedPoint[], kept: readonly NamedPoint[]): readonly NamedPoint[] {
  const theirs = new Set(project.map(lower));
  const over = kept.filter((p) => !asItCame(p) || !theirs.has(lower(p)));
  const taken = new Set(over.map(lower));
  return [...project.filter((p) => !taken.has(lower(p))), ...over];
}

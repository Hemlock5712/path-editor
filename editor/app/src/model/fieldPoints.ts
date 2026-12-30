// The 2026 field's own places (bench/fields/match_2026.json), as the named points a new project starts with. From there on
// they are points like any other: moved, renamed, linked and deleted.

import match2026 from "../../../../bench/fields/match_2026.json" with { type: "json" };
import type { NamedPoint } from "./project.ts";

/** The alliance paths are drawn for. */
const DRAWN_FOR = "red";
const DEGREES = Math.PI / 180;

export interface FieldPlace {
  readonly name: string;
  readonly kind: "score" | "pickup";
  readonly x: number;
  readonly y: number;
  /** Radians. */
  readonly heading: number;
}

/** The file's names say high and low; on screen it is upper and lower. The poses inside the trench aren't places to stop. */
function placeOf(name: string, pose: readonly number[], of: string): FieldPlace | null {
  const [side, ...words] = name.split(" ");
  const place = words.join(" ");
  if (side !== of || place.includes("trench") || place === "tower") return null;
  const kind = place.startsWith("shot") ? "score" : "pickup";
  // the file turns red's names round with the field; here upper is up the screen on both sides
  const label = place.replace(/high|low/, pose[1]! > 0 ? "upper" : "lower").replace(/^(shot|middle) (\w+)$/, "$2 $1");
  return { name: side === DRAWN_FOR ? label : `${side} ${label}`, kind, x: pose[0]!, y: pose[1]!, heading: pose[2]! * DEGREES };
}

const placesOf = (side: string) => match2026.spots.flatMap((s) => placeOf(s.name, s.pose, side) ?? []);

export const FIELD_SPOTS: readonly FieldPlace[] = placesOf(DRAWN_FOR);
/** The other alliance's: planned to only when asked for by name, and never on the field as points. */
export const FAR_SPOTS: readonly FieldPlace[] = placesOf("blue");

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

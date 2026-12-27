// The places a cycle runs between: the 2026 field's own (bench/fields/match_2026.json), a project's named points, and
// any the caller gives. Paths are saved for blue (the library turns them for red), so the usual spots are on blue's side; red's
// are there by name, for stealing.

import match2026 from "../../../../bench/fields/match_2026.json" with { type: "json" };
import { transformPoint } from "../model/mirror.ts";
import { normalAngle, round5Radians } from "../model/positions.ts";
import { newId, type NamedPoint } from "../model/project.ts";

/** The alliance paths are drawn for. Change it here when the library reads paths as red's (TODO.md). */
const DRAWN_FOR = "blue";

export type SpotKind = "score" | "pickup" | "point";

export interface Spot {
  readonly name: string;
  readonly kind: SpotKind;
  readonly x: number;
  readonly y: number;
  /** Radians. */
  readonly heading: number;
}

/** A pose the caller gives: metres and degrees, blue's side at x > 0. */
export interface GivenSpot {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly headingDegrees: number;
}

const DEGREES = Math.PI / 180;

/** The file's names say high and low; on screen it is upper and lower. The poses inside the trench aren't places to stop. */
function fieldSpot(name: string, pose: readonly number[], of: string): Spot | null {
  const [side, ...words] = name.split(" ");
  const place = words.join(" ");
  if (side !== of || place.includes("trench") || place === "tower") return null;
  const kind = place.startsWith("shot") ? "score" : "pickup";
  // the file turns red's names round with the field; here upper is up the screen on both sides
  const label = place.replace(/high|low/, pose[1]! > 0 ? "upper" : "lower").replace(/^(shot|middle) (\w+)$/, "$2 $1");
  return { name: side === DRAWN_FOR ? label : `${side} ${label}`, kind, x: pose[0]!, y: pose[1]!, heading: pose[2]! * DEGREES };
}

const spotsOf = (side: string) => match2026.spots.flatMap((s) => fieldSpot(s.name, s.pose, side) ?? []);

export const FIELD_SPOTS: readonly Spot[] = spotsOf(DRAWN_FOR);
/** The other alliance's: planned to only when asked for by name. */
export const FAR_SPOTS: readonly Spot[] = spotsOf(DRAWN_FOR === "blue" ? "red" : "blue");

/** The field's spots, then the project's named points that have a heading (a robot can't be planned to one without). */
export function allSpots(points: readonly NamedPoint[]): Spot[] {
  const own = points
    .filter((p) => p.heading !== undefined && !Number.isNaN(p.heading))
    .map((p): Spot => ({ name: p.name, kind: p.kind ?? "point", x: p.x, y: p.y, heading: p.heading! }));
  return [...fieldSpots(points.filter((p) => own.some((s) => s.name === p.name))), ...own];
}

/** The field's own spots, but for those the user has one of the same name for. */
export function fieldSpots(points: readonly NamedPoint[]): readonly Spot[] {
  const taken = new Set(points.map((p) => p.name.toLowerCase()));
  return FIELD_SPOTS.filter((s) => !taken.has(s.name.toLowerCase()));
}

/** Every spot there is a name for: the other alliance's too. */
export function everySpot(points: readonly NamedPoint[]): Spot[] {
  const near = allSpots(points);
  const taken = new Set(near.map((s) => s.name.toLowerCase()));
  return [...near, ...FAR_SPOTS.filter((s) => !taken.has(s.name.toLowerCase()))];
}

/** Turns names and given poses into spots. Throws on a name it doesn't know, with the ones it does. */
export function pickSpots(asked: readonly (string | GivenSpot)[], known: readonly Spot[]): Spot[] {
  return asked.map((a) => {
    if (typeof a !== "string") return { name: a.name, kind: "point", x: a.x, y: a.y, heading: a.headingDegrees * DEGREES };
    const found = known.find((s) => s.name.toLowerCase() === a.trim().toLowerCase());
    if (!found) throw new Error(`There is no spot called "${a}". There are: ${known.map((s) => `"${s.name}"`).join(", ")}.`);
    return found;
  });
}

/** A place or a facing: its number, or the name of a spot to take it from. */
export type Value = number | string;

/** One change to the user's own spots, by name. */
export interface SpotChange {
  readonly name: string;
  readonly remove?: boolean | undefined;
  readonly newName?: string | undefined;
  readonly kind?: "pickup" | "score" | undefined;
  readonly x?: Value | undefined;
  readonly y?: Value | undefined;
  readonly headingDegrees?: Value | undefined;
  /** Added after the above, metres and degrees. */
  readonly byX?: number | undefined;
  readonly byY?: number | undefined;
  readonly byDegrees?: number | undefined;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The user's own spots after some changes, in order; all of them or, by throwing, none. A name that isn't there is a new
 * spot. `others` are the places that aren't theirs to change: changing one makes their own of that name, used in its place.
 */
export function changeSpots(own: readonly NamedPoint[], changes: readonly SpotChange[], others: readonly Spot[], field: { readonly lengthMeters: number; readonly widthMeters: number }): NamedPoint[] {
  let list = [...own];
  for (const c of changes) {
    const name = c.name.trim();
    if (!name) throw new Error("A spot needs a name");
    const mine = list.find((p) => same(p.name, name));
    const other = others.find((s) => same(s.name, name));
    if (c.remove) {
      if (!mine) throw new Error(other ? `"${other.name}" is one of the field's or the project's, so it can't be removed: leave it out of the pickups instead` : `There is no spot called "${name}". Theirs are: ${list.map((p) => `"${p.name}"`).join(", ") || "none yet"}`);
      list = list.filter((p) => p !== mine).map((p) => (p.twin?.id === mine.id ? { ...p, twin: null } : p));
      continue;
    }
    const value = (v: Value | undefined, of: "x" | "y" | "heading"): number | undefined => {
      if (typeof v !== "string") return v === undefined ? undefined : of === "heading" ? v * DEGREES : v;
      const from = list.find((p) => same(p.name, v)) ?? others.find((s) => same(s.name, v));
      const got = from?.[of];
      if (got === undefined || Number.isNaN(got)) throw new Error(from ? `"${from.name}" has no heading to take` : `There is no spot called "${v}" to take ${of} from`);
      return got;
    };
    const was = mine ?? other;
    const x = value(c.x, "x") ?? was?.x;
    const y = value(c.y, "y") ?? was?.y;
    if (x === undefined || y === undefined) throw new Error(`"${name}" is new, so it needs x and y`);
    const heading = value(c.headingDegrees, "heading") ?? was?.heading ?? Math.PI;
    const kind = c.kind ?? (was && "kind" in was && was.kind !== "point" ? was.kind : undefined);
    const newName = c.newName?.trim() || (mine?.name ?? name);
    if (list.some((p) => p !== mine && same(p.name, newName))) throw new Error(`There is already a spot called "${newName}"`);
    const made: NamedPoint = {
      ...(mine ?? { id: newId("pt") }),
      name: newName,
      x: Math.round((x + (c.byX ?? 0)) * 1000) / 1000,
      y: Math.round((y + (c.byY ?? 0)) * 1000) / 1000,
      heading: Number.isNaN(heading) ? heading : normalAngle(round5Radians(heading + (c.byDegrees ?? 0) * DEGREES)),
      ...(kind ? { kind } : {}),
    };
    if (Math.abs(made.x) > field.lengthMeters / 2 || Math.abs(made.y) > field.widthMeters / 2) throw new Error(`"${newName}" would be off the field at ${made.x}, ${made.y}`);
    const twin = made.twin && transformPoint(made.twin.transform, made.x, made.y);
    list = mine ? list.map((p) => (p === mine ? made : twin && p.id === made.twin!.id ? { ...p, x: twin[0], y: twin[1] } : p)) : [...list, made];
  }
  return list;
}

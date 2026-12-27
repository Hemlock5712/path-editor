// The places a cycle runs between: the 2026 field's own (bench/fields/match_2026.json), a project's named points, and
// any the caller gives. Paths are saved for blue (the library turns them for red), so every spot is on blue's side.

import match2026 from "../../../bench/fields/match_2026.json" with { type: "json" };
import type { NamedPoint } from "../../app/src/model/project.ts";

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
function fieldSpot(name: string, pose: readonly number[]): Spot | null {
  const [side, ...words] = name.split(" ");
  const place = words.join(" ");
  if (side !== DRAWN_FOR || place.includes("trench") || place === "tower") return null;
  const kind = place.startsWith("shot") ? "score" : "pickup";
  const label = place.replace("high", "upper").replace("low", "lower").replace(/^(shot|middle) (\w+)$/, "$2 $1");
  return { name: label, kind, x: pose[0]!, y: pose[1]!, heading: pose[2]! * DEGREES };
}

export const FIELD_SPOTS: readonly Spot[] = match2026.spots.map((s) => fieldSpot(s.name, s.pose)).filter((s) => s !== null);

/** The field's spots, then the project's named points that have a heading (a robot can't be planned to one without). */
export function allSpots(points: readonly NamedPoint[]): Spot[] {
  const own = points
    .filter((p) => p.heading !== undefined && !Number.isNaN(p.heading))
    .map((p): Spot => ({ name: p.name, kind: "point", x: p.x, y: p.y, heading: p.heading! }));
  const taken = new Set(own.map((p) => p.name.toLowerCase()));
  return [...FIELD_SPOTS.filter((s) => !taken.has(s.name.toLowerCase())), ...own];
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

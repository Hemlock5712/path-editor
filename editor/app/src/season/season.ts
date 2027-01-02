// What the planner knows about one year's game: the field, where robots start, pick up and score, and how many pieces there
// are. The planner takes all of it from here, so a new game is one new file beside rebuilt2026.ts, and a line in current.ts.

import type { Obstacle } from "../model/project.ts";
import type { Roof } from "../plan/field.ts";
import type { Bump } from "../sim/bump.ts";

/** A place to drive to. Radians, metres from the field's centre with red's wall at -x. */
export interface SeasonSpot {
  readonly name: string;
  readonly kind: "score" | "pickup";
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}

/** The line across the field, at x and -x, that a robot crosses over a bump or through a trench to leave its own end. */
export interface Crossing {
  readonly x: number;
  /** This far from the centre line, and no further, is the bump: past it is the trench. */
  readonly bumpTo: number;
  /** The middle of a trench's lane, from the centre line, and how high its arm is. */
  readonly trenchLane: number;
  readonly trenchHeightMeters: number;
}

/** Red's starting line: x from and to, and where along it a robot may start. */
export interface StartLine {
  readonly from: number;
  readonly to: number;
  readonly places: readonly { readonly name: string; readonly y: number; /** It faces a bump, so it may have to start turned for it. */ readonly atBump: boolean }[];
}

/** The game pieces: where they are at the start, and how fast a robot handles them when nobody said. */
export interface Pieces {
  /** In each of these, by the name of its spot. Any spot not here or in the middle never runs out. */
  readonly stores: Readonly<Record<string, number>>;
  /** The middle of the field, |x| under `reach`: its parts from the top down, each from `above` (y) up to the one before. */
  readonly middle: { readonly reach: number; readonly parts: readonly { readonly name: string; readonly above: number; readonly holds: number }[] } | null;
  /** Where they are, for people. */
  readonly inWords: string;
  /** The most a robot may start with, and what it is taken to. */
  readonly mostPreload: number;
  /** What a robot holds, and does in a second, when nobody said. */
  readonly usualHopper: number;
  readonly pickupPerSecond: number;
  readonly scorePerSecond: number;
  /** What being in the middle first is worth, pieces. */
  readonly middleFirstWorth: number;
}

export interface Season {
  readonly year: number;
  readonly game: string;
  readonly lengthMeters: number;
  readonly widthMeters: number;
  readonly obstacles: readonly Obstacle[];
  /** Red's spots, and blue's with "blue" before their names. */
  readonly spots: readonly SeasonSpot[];
  readonly farSpots: readonly SeasonSpot[];
  readonly bumps: readonly Bump[];
  /** Arms only a low robot drives under. */
  readonly roofs: readonly Roof[];
  /** Null on a field with nothing to cross. */
  readonly crossing: Crossing | null;
  readonly startLine: StartLine | null;
  readonly pieces: Pieces;
}

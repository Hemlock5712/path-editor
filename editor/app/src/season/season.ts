// What the planner knows about one year's game: the field, where robots start, pick up and score, and how many pieces there
// are. All of it is in one file a year, such as 2026.json, with what is asked of each team's robot. So a new game is one new
// file, and a line in current.ts.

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
  /** What a robot picks up in a second when nobody said. */
  readonly pickupPerSecond: number;
  /** What being in the middle first is worth, pieces. */
  readonly middleFirstWorth: number;
}

/** What a team is asked of its robot for the game. Only what changes a plan, and a yes or no or one number each. */
export interface Sheet {
  readonly holds: number;
  readonly scoresPerSecond: number;
  readonly fitsTrench: boolean;
  /** How much longer it is with its intake out. */
  readonly intakeOutInches: number;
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
  /** Each question, and what a blank one counts as. */
  readonly robot: { readonly [K in keyof Sheet]: { readonly ask: string; readonly usual: Sheet[K] } };
}

type SpotInFile = Omit<SeasonSpot, "heading" | "kind"> & { readonly kind: string; readonly headingDegrees: number };
/** A season as its file has it: degrees for headings, and no `above` for the lowest part of the middle. */
export type SeasonFile = Omit<Season, "obstacles" | "spots" | "farSpots" | "pieces"> & {
  readonly obstacles: readonly { readonly name: string; readonly polygon: readonly (readonly number[])[] }[];
  readonly spots: readonly SpotInFile[];
  readonly farSpots: readonly SpotInFile[];
  readonly pieces: Omit<Pieces, "middle"> & {
    readonly middle: { readonly reach: number; readonly parts: readonly { readonly name: string; readonly above: number | null; readonly holds: number }[] } | null;
  };
};

export function readSeason(file: SeasonFile): Season {
  const spot = ({ headingDegrees, ...s }: SpotInFile) => ({ ...s, heading: (headingDegrees * Math.PI) / 180 }) as SeasonSpot;
  const { middle } = file.pieces;
  return {
    ...file,
    obstacles: file.obstacles as readonly Obstacle[],
    spots: file.spots.map(spot),
    farSpots: file.farSpots.map(spot),
    pieces: { ...file.pieces, middle: middle && { ...middle, parts: middle.parts.map((p) => ({ ...p, above: p.above ?? -Infinity })) } },
  };
}

// What the server sends the viewer, and how: JSON that keeps NaN, Infinity and arrays of numbers.

import type { Comparison } from "./compare.ts";
import type { Meeting } from "./conflicts.ts";
import type { Slot } from "./lineup.ts";
import type { Partner } from "./partners.ts";
import type { Analysis } from "../compute/analysis.ts";
import type { SimPreview } from "../sim/preview.ts";
import type { EditorPath, Obstacle, Project, RobotSettings } from "../model/project.ts";
import type { ViewState } from "../state/editor.ts";

export type ViewRun = Pick<SimPreview, "t" | "x" | "y" | "heading" | "s" | "bump">;

/** A stop: what the robot does there ("Picking up", and "Pick up" for short), and for how long. */
export interface Stop {
  readonly what: string;
  readonly short: string;
  readonly seconds: number;
  /** The things done there one after another, each marked by itself; `seconds` is their sum. Left out: it is one thing. */
  readonly parts?: readonly Stop[];
}

export interface ViewLeg {
  readonly path: EditorPath;
  /** The curve's numbers, as Rust gave them (core's PathGeometry reads them). */
  readonly curve: Float64Array;
  readonly analysis: Analysis;
  /** The simulated run, and how long it is played for: until it arrives. */
  readonly run: ViewRun;
  readonly seconds: number;
  /** What to know about the leg, such as how fast it takes the bump. */
  readonly note: string | null;
  /** What the robot does after it, and for how long. */
  readonly then: Stop | null;
  /** What the save form calls it, and the name it suggests; null when there is nothing to save. */
  readonly save: { readonly label: string; readonly name: string } | null;
  /** An auto's path, by name on the timeline. */
  readonly name?: string;
  /** The events it fires, and when, seconds into the leg. */
  readonly events?: readonly { readonly name: string; readonly t: number }[];
}

export interface ViewItem {
  /** What the save tools take. */
  readonly id: string;
  readonly title: string;
  readonly note: string;
  /** What a route does at its start, before the first leg; none for a cycle. */
  readonly before?: Stop;
  /** A route's stops by name, the start first. */
  readonly stops?: readonly string[];
  /** Its row and what-if in the comparison, and what it drives as, among which parked robots. */
  readonly whatIf?: { readonly row: number; readonly column: number; readonly robot: RobotSettings; readonly parked: readonly Obstacle[] };
  /** The robots that play beside it, on the same clock: a partner's auto as it was tracked. */
  readonly partners?: readonly Partner[];
  /** When it touches each of them, or could. */
  readonly meetings?: readonly Meeting[];
  /** The same, as the Plan page's Alliances view has them, to change by hand. */
  readonly lineup?: { readonly event: string; readonly slots: readonly Slot[] };
  /** None where only tracked robots play. */
  readonly legs: readonly ViewLeg[];
}

export interface ViewData {
  readonly heading: string;
  readonly items: readonly ViewItem[];
  /** What-ifs side by side: its cells name the items. */
  readonly comparison?: Comparison;
  /** The project to draw on: its field, robot and named points. */
  readonly project: Pick<Project, "field" | "robot" | "settings" | "namedPoints">;
  readonly view: ViewState;
  /** Our robot is the size this one is, so 3D can show it; otherwise a plain chassis of the right size. */
  readonly ourRobot: boolean;
  /** The open project folder's name and its paths' names; null with none open. */
  readonly folder: { readonly name: string; readonly paths: readonly string[] } | null;
  /** The project Claude has open, as its files have it, for a Plan page with none. */
  readonly lent?: Lent;
  /** Planned with the Plan page's spots and times. */
  readonly withPage?: boolean;
}

export type Lent = Pick<Project, "field" | "robot" | "settings" | "namedPoints"> & { readonly label: string };

/** What a save came to: `saved`, or `taken` with nothing written. */
export interface SaveAnswer {
  readonly saved?: readonly string[];
  readonly also?: readonly string[];
  readonly note?: string;
  /** What viewer_undo takes. */
  readonly undo?: string;
  /** Files that are there already: nothing was written. `seen` goes back with the user's yes. */
  readonly taken?: readonly Taken[];
  readonly seen?: string;
}

export interface Taken {
  readonly name: string;
  readonly nowSeconds: number | null;
  readonly newSeconds: number;
  /** What the file has that the new path doesn't. */
  readonly loses: readonly string[];
  /** Linked copies that change with it. */
  readonly copies: readonly string[];
}

const NUMBERS = "$numbers";
const NUMBER = "$number";

export function pack(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => {
    if (v instanceof Float64Array) return { [NUMBERS]: Array.from(v, (x) => (Number.isFinite(x) ? x : String(x))) };
    if (typeof v === "number" && !Number.isFinite(v)) return { [NUMBER]: String(v) };
    return v;
  });
}

export function unpack<T>(text: string): T {
  return JSON.parse(text, (_, v: unknown) => {
    if (typeof v !== "object" || v === null) return v;
    if (NUMBERS in v) return Float64Array.from((v as Record<string, (number | string)[]>)[NUMBERS]!, Number);
    if (NUMBER in v) return Number((v as Record<string, string>)[NUMBER]);
    return v;
  }) as T;
}

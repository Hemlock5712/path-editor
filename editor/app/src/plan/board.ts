// What a plan is made from besides the project: the Plan page's settings. Claude (editor/mcp) and the page share one of
// these while they are connected, and the newest change by either wins.

import type { NamedPoint, Project } from "../model/project.ts";
import type { ViewState } from "../state/editor.ts";
import type { GearOn } from "./gearing.ts";
import { MODULE_IDS, type ModuleId } from "./modules.ts";
import type { RobotAnswers } from "./robot.ts";
import { readAnswers, readWhatIfs, type WhatIf } from "./whatIf.ts";
import { allSpots, type Spot } from "./spots.ts";

/** Raise it when what the page and Claude send each other changes, so an old copy of either says so. */
export const PROTOCOL = 3;
/** Where the page finds Claude, on this computer. */
export const CLAUDE_PORT = 15712;

export type Question = "cycle" | "auto" | "gearing" | "whatif";
const QUESTIONS: readonly Question[] = ["cycle", "auto", "gearing", "whatif"];
/** A module whose ratios are compared, or "own": the ones typed. */
export type ModuleChoice = ModuleId | "own";

export interface Place {
  readonly x: number;
  readonly y: number;
  readonly headingDegrees: number;
}

export interface Board {
  /** When it last changed, ms: the newer one wins. */
  readonly rev: number;
  readonly question: Question;
  /** Spots ticked or not by name; the rest are as `usedByDefault`. */
  readonly ticks: Readonly<Record<string, boolean>>;
  /** Spots moved for this plan. */
  readonly moved: Readonly<Record<string, Place>>;
  readonly pickupSeconds: number;
  readonly scoreSeconds: number;
  /** How long an auto may take. */
  readonly limitSeconds: number;
  /** An auto goes to no pickup twice. */
  readonly once: boolean;
  /** Gearing: whose ratios, the ones typed for "own", and what they are driven on. */
  readonly module: ModuleChoice;
  readonly ratios: readonly number[];
  readonly gearOn: GearOn;
  /** What is compared side by side, what each drives, and whether the robot as it is goes first. */
  readonly whatIfs: readonly WhatIf[];
  readonly compareOn: GearOn;
  readonly withCurrent: boolean;
  /** The robot, where it isn't the project's. */
  readonly answers: RobotAnswers;
}

export const DEFAULT_BOARD: Board = { rev: 0, question: "cycle", ticks: {}, moved: {}, pickupSeconds: 1, scoreSeconds: 1.5, limitSeconds: 20, once: false, module: "mk4i", ratios: [], gearOn: "pickups", whatIfs: [], compareOn: "pickups", withCurrent: true, answers: {} };

/** What the page tells Claude. */
export interface PageState {
  readonly protocol: number;
  readonly board: Board;
  /** The project open in Myelin; null until a page has been connected. */
  readonly project: (Pick<Project, "robot" | "field" | "namedPoints" | "settings"> & { readonly label: string | null; readonly alliance: ViewState["alliance"] }) | null;
  /** What the user has on show, in words. */
  readonly looking: string | null;
}

/** The most ratios compared at once. */
export const MOST_RATIOS = 12;
export const isRatio = (v: unknown): v is number => typeof v === "number" && v >= 2 && v <= 20;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const within = (v: unknown, lo: number, hi: number, otherwise: number) => (typeof v === "number" && v >= lo && v <= hi ? v : otherwise);

/** A board from a file or the other side, with anything that isn't right left at its default. */
export function readBoard(v: unknown): Board {
  if (!isObject(v)) return DEFAULT_BOARD;
  const d = DEFAULT_BOARD;
  const entries = (o: unknown) => (isObject(o) ? Object.entries(o).slice(0, 200) : []);
  const place = (p: unknown): p is Place => isObject(p) && [p.x, p.y, p.headingDegrees].every(Number.isFinite);
  return {
    rev: within(v.rev, 0, Number.MAX_SAFE_INTEGER, 0),
    question: QUESTIONS.includes(v.question as Question) ? (v.question as Question) : "cycle",
    ticks: Object.fromEntries(entries(v.ticks).filter((e): e is [string, boolean] => typeof e[1] === "boolean")),
    moved: Object.fromEntries(entries(v.moved).filter((e): e is [string, Place] => place(e[1])).map(([k, p]) => [k, { x: p.x, y: p.y, headingDegrees: p.headingDegrees }])),
    pickupSeconds: within(v.pickupSeconds, 0, 30, d.pickupSeconds),
    scoreSeconds: within(v.scoreSeconds, 0, 30, d.scoreSeconds),
    limitSeconds: within(v.limitSeconds, 1, 180, d.limitSeconds),
    once: v.once === true,
    module: v.module === "own" || MODULE_IDS.includes(v.module as ModuleId) ? (v.module as ModuleChoice) : d.module,
    ratios: Array.isArray(v.ratios) ? v.ratios.filter(isRatio).slice(0, MOST_RATIOS) : d.ratios,
    gearOn: v.gearOn === "auto" ? "auto" : "pickups",
    whatIfs: readWhatIfs(v.whatIfs),
    compareOn: v.compareOn === "auto" ? "auto" : "pickups",
    withCurrent: v.withCurrent !== false,
    answers: readAnswers(v.answers),
  };
}

/** Whether an auto is what is planned. */
export const autoOn = (b: Board) => b.question === "auto" || (b.question === "gearing" && b.gearOn === "auto") || (b.question === "whatif" && b.compareOn === "auto");

/** Every spot, where the board has it. */
export function spotsOn(board: Board, points: readonly NamedPoint[]): Spot[] {
  return allSpots(points).map((s) => {
    const to = board.moved[s.name];
    return to ? { ...s, x: to.x, y: to.y, heading: (to.headingDegrees * Math.PI) / 180 } : s;
  });
}

/** The field's own spots are used unless unticked; a project's own points only when ticked, as places to pick up. */
export const isTicked = (board: Board, s: Spot) => board.ticks[s.name] ?? s.kind !== "point";

export function tickedSpots(board: Board, points: readonly NamedPoint[]): { score: Spot[]; pickup: Spot[] } {
  const on = spotsOn(board, points).filter((s) => isTicked(board, s));
  return { score: on.filter((s) => s.kind === "score"), pickup: on.filter((s) => s.kind !== "score") };
}

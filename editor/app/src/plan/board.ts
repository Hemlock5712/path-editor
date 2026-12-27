// What a plan is made from besides the project: the Plan page's settings. Claude (editor/mcp) and the page share one of
// these while they are connected, and the newest change by either wins.

import type { NamedPoint, Project } from "../model/project.ts";
import type { ViewState } from "../state/editor.ts";
import type { RobotAnswers } from "./robot.ts";
import { allSpots, type Spot } from "./spots.ts";

/** Raise it when what the page and Claude send each other changes, so an old copy of either says so. */
export const PROTOCOL = 1;
/** Where the page finds Claude, on this computer. */
export const CLAUDE_PORT = 15712;

export type Question = "cycle" | "auto";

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
  /** The robot, where it isn't the project's. */
  readonly answers: RobotAnswers;
}

export const DEFAULT_BOARD: Board = { rev: 0, question: "cycle", ticks: {}, moved: {}, pickupSeconds: 1, scoreSeconds: 1.5, limitSeconds: 20, once: false, answers: {} };

/** What the page tells Claude. */
export interface PageState {
  readonly protocol: number;
  readonly board: Board;
  /** The project open in Myelin; null until a page has been connected. */
  readonly project: (Pick<Project, "robot" | "field" | "namedPoints" | "settings"> & { readonly label: string | null; readonly alliance: ViewState["alliance"] }) | null;
  /** What the user has on show, in words. */
  readonly looking: string | null;
}

const ANSWERS = ["lengthInches", "widthInches", "heightInches", "weightPounds", "driveGearRatio", "wheelDiameterInches", "statorCurrentAmps"] as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const within = (v: unknown, lo: number, hi: number, otherwise: number) => (typeof v === "number" && v >= lo && v <= hi ? v : otherwise);

/** A board from a file or the other side, with anything that isn't right left at its default. */
export function readBoard(v: unknown): Board {
  if (!isObject(v)) return DEFAULT_BOARD;
  const d = DEFAULT_BOARD;
  const entries = (o: unknown) => (isObject(o) ? Object.entries(o).slice(0, 200) : []);
  const place = (p: unknown): p is Place => isObject(p) && [p.x, p.y, p.headingDegrees].every(Number.isFinite);
  const answers = isObject(v.answers) ? v.answers : {};
  return {
    rev: within(v.rev, 0, Number.MAX_SAFE_INTEGER, 0),
    question: v.question === "auto" ? "auto" : "cycle",
    ticks: Object.fromEntries(entries(v.ticks).filter((e): e is [string, boolean] => typeof e[1] === "boolean")),
    moved: Object.fromEntries(entries(v.moved).filter((e): e is [string, Place] => place(e[1])).map(([k, p]) => [k, { x: p.x, y: p.y, headingDegrees: p.headingDegrees }])),
    pickupSeconds: within(v.pickupSeconds, 0, 30, d.pickupSeconds),
    scoreSeconds: within(v.scoreSeconds, 0, 30, d.scoreSeconds),
    limitSeconds: within(v.limitSeconds, 1, 180, d.limitSeconds),
    once: v.once === true,
    answers: Object.fromEntries(ANSWERS.flatMap((k) => (typeof answers[k] === "number" && (answers[k] as number) > 0 ? [[k, answers[k]]] : []))),
  };
}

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

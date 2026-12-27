// What a plan is made from besides the project: Claude's settings (editor/mcp), which the Plan page shows. While they are
// connected both have the same ones, and the newest change by either wins.

import type { Project } from "../model/project.ts";
import type { ViewState } from "../state/editor.ts";
import type { RobotAnswers } from "./robot.ts";
import { readAnswers } from "./whatIf.ts";

/** Raise it when what the page and Claude send each other changes, so an old copy of either says so. */
export const PROTOCOL = 3;
/** Where the page finds Claude, on this computer. */
export const CLAUDE_PORT = 15712;

export interface Board {
  /** When it last changed, ms: the newer one wins. */
  readonly rev: number;
  readonly pickupSeconds: number;
  readonly scoreSeconds: number;
  /** How long an auto may take. */
  readonly limitSeconds: number;
  /** An auto goes to no pickup twice. */
  readonly once: boolean;
  /** The robot, where it isn't the project's. */
  readonly answers: RobotAnswers;
}

export const DEFAULT_BOARD: Board = { rev: 0, pickupSeconds: 1, scoreSeconds: 1.5, limitSeconds: 20, once: false, answers: {} };

/** What the page tells Claude. */
export interface PageState {
  readonly protocol: number;
  readonly board: Board;
  /** The project open in Myelin; null until a page has been connected. */
  readonly project: (Pick<Project, "robot" | "field" | "namedPoints" | "settings"> & { readonly label: string | null; readonly alliance: ViewState["alliance"] }) | null;
  /** What the user has on show, in words. */
  readonly looking: string | null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const within = (v: unknown, lo: number, hi: number, otherwise: number) => (typeof v === "number" && v >= lo && v <= hi ? v : otherwise);

/** A board from a file or the other side, with anything that isn't right left at its default. */
export function readBoard(v: unknown): Board {
  if (!isObject(v)) return DEFAULT_BOARD;
  const d = DEFAULT_BOARD;
  return {
    rev: within(v.rev, 0, Number.MAX_SAFE_INTEGER, 0),
    pickupSeconds: within(v.pickupSeconds, 0, 30, d.pickupSeconds),
    scoreSeconds: within(v.scoreSeconds, 0, 30, d.scoreSeconds),
    limitSeconds: within(v.limitSeconds, 1, 180, d.limitSeconds),
    once: v.once === true,
    answers: readAnswers(v.answers),
  };
}

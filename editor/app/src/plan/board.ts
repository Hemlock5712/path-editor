// What a plan is made from besides the project: Claude's settings (editor/mcp), which the Plan page shows. While they are
// connected both have the same ones, and the newest change by either wins.

import { FIELD_POINTS, withFieldPoints } from "../model/fieldPoints.ts";
import { transformAngle, transformPoint } from "../model/mirror.ts";
import type { NamedPoint, Project } from "../model/project.ts";
import type { ViewState } from "../state/editor.ts";
import { SEASON } from "../season/current.ts";
import { othersOf, type RobotAnswers } from "./robot.ts";
import { readAnswers } from "./whatIf.ts";

/** Raise it when what the page and Claude send each other changes, so an old copy of either says so. */
export const PROTOCOL = 10;
/** Where the page finds Claude, on this computer. */
export const CLAUDE_PORT = 15712;

export interface Board {
  /** The alliance its spots are for. */
  readonly drawnFor: "red";
  /** The field's points are among its spots, but for those the user deleted. */
  readonly withField: true;
  /** When it last changed, ms: the newer one wins. */
  readonly rev: number;
  readonly pickupSeconds: number;
  readonly scoreSeconds: number;
  /** How long an auto may take. */
  readonly limitSeconds: number;
  /** An auto goes to no pickup twice. */
  readonly once: boolean;
  /** The game its answers are for: last year's say nothing about this one. */
  readonly year: number;
  /** The robot: what the year's file asks of it, and where it isn't the project's. */
  readonly answers: RobotAnswers;
  /** The spots kept on this computer: the user's own, with no robot project open. */
  readonly spots: readonly NamedPoint[];
  /** The page's project's spots as Claude has changed them, until the page takes them. */
  readonly points: { readonly of: string; readonly list: readonly NamedPoint[] } | null;
}

export const DEFAULT_BOARD: Board = { drawnFor: "red", withField: true, rev: 0, pickupSeconds: 1, scoreSeconds: 1.5, limitSeconds: 20, once: false, year: SEASON.year, answers: {}, spots: FIELD_POINTS, points: null };

/** What the page tells Claude. */
export interface PageState {
  readonly protocol: number;
  readonly board: Board;
  /** The project open in Myelin; null until a page has been connected. */
  readonly project: (Pick<Project, "robot" | "field" | "namedPoints" | "settings"> & { readonly label: string | null; readonly alliance: ViewState["alliance"] }) | null;
  /** What the user has on show, in words. */
  readonly looking: string | null;
  /** The event open in the Alliances view; null with none. */
  readonly event: string | null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const within = (v: unknown, lo: number, hi: number, otherwise: number) => (typeof v === "number" && v >= lo && v <= hi ? v : otherwise);

/** Most spots kept. */
const MOST_SPOTS = 200;

/** Spots from JSON, which has null for no heading; what isn't one is left out. */
export function readSpots(v: unknown): NamedPoint[] {
  const real = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
  return (Array.isArray(v) ? v : []).slice(0, MOST_SPOTS).flatMap((p): NamedPoint[] => {
    if (!isObject(p) || typeof p.id !== "string" || typeof p.name !== "string" || p.name.trim() === "" || !real(p.x) || !real(p.y)) return [];
    const twin = isObject(p.twin) && typeof p.twin.id === "string" && typeof p.twin.transform === "string" ? (p.twin as unknown as NonNullable<NamedPoint["twin"]>) : null;
    return [{ id: p.id, name: p.name, x: p.x, y: p.y, heading: real(p.heading) ? p.heading : Number.NaN, ...(p.kind === "pickup" || p.kind === "score" ? { kind: p.kind } : {}), ...(twin ? { twin } : {}) }];
  });
}

function half(p: NamedPoint): NamedPoint {
  const [x, y] = transformPoint("flip", p.x, p.y);
  return { ...p, x, y, heading: transformAngle("flip", p.heading ?? Number.NaN) };
}

/** Whether two lists have the same spots in them. */
export const sameSpots = (a: readonly NamedPoint[], b: readonly NamedPoint[]) => JSON.stringify(readSpots(a)) === JSON.stringify(readSpots(b));

/** A board from a file or the other side, with anything that isn't right left at its default. */
export function readBoard(v: unknown): Board {
  if (!isObject(v)) return DEFAULT_BOARD;
  const d = DEFAULT_BOARD;
  // one kept from before paths were drawn for red has blue's spots: red's are half a turn round
  const spotsOf = (list: unknown) => (v.drawnFor === "red" ? readSpots(list) : readSpots(list).map(half));
  const spots = spotsOf(v.spots);
  return {
    drawnFor: "red",
    withField: true,
    rev: within(v.rev, 0, Number.MAX_SAFE_INTEGER, 0),
    pickupSeconds: within(v.pickupSeconds, 0, 30, d.pickupSeconds),
    scoreSeconds: within(v.scoreSeconds, 0, 30, d.scoreSeconds),
    limitSeconds: within(v.limitSeconds, 1, 180, d.limitSeconds),
    once: v.once === true,
    year: SEASON.year,
    answers: v.year === SEASON.year ? readAnswers(v.answers) : othersOf(readAnswers(v.answers)),
    // one kept from before they were the user's to change hasn't got them
    spots: v.withField === true ? spots : withFieldPoints(spots),
    points: isObject(v.points) && typeof v.points.of === "string" ? { of: v.points.of, list: spotsOf(v.points.list) } : null,
  };
}

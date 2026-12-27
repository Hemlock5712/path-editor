// The Plan page's state: its settings (plan/board.ts, shared with Claude while connected), the plan on show, and finding
// one here, in a worker, with no Claude needed.

import { DEFAULT_BOARD, readBoard, spotsOn, tickedSpots, type Board } from "../plan/board.ts";
import type { PlanAnswer, PlanRequest } from "../plan/planWorker.ts";
import { robotFrom } from "../plan/robot.ts";
import type { ViewData, ViewItem } from "../plan/wire.ts";
import { makeEditorPath, uniquePathName, type EditorPath, type RobotSettings } from "../model/project.ts";
import { editor, editProject, notify, setActivePath } from "./editor.ts";
import { createStore } from "./store.ts";
import { setPage, toast } from "./ui.ts";

export interface Shown {
  readonly by: "claude" | "you";
  readonly heading: string;
  readonly items: readonly ViewItem[];
  readonly project: ViewData["project"];
  /** What couldn't be used, with why. */
  readonly failed: readonly string[];
  readonly notes: readonly string[];
  /** What it was planned with (`inputs`): when that changes, it is out of date. */
  readonly from: string;
}

export interface PlanState {
  readonly board: Board;
  /** The spot being looked at or moved. */
  readonly picked: string | null;
  readonly shown: Shown | null;
  readonly item: ViewItem | null;
  readonly planning: boolean;
  readonly problem: string | null;
  /** The items whose paths are in the project now. */
  readonly added: ReadonlySet<ViewItem>;
}

const KEY = "pathEditor.plan";

function remembered(): Board {
  try {
    return readBoard(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return DEFAULT_BOARD;
  }
}

export const plan = createStore<PlanState>({ board: remembered(), picked: null, shown: null, item: null, planning: false, problem: null, added: new Set() });

function setBoard(board: Board): void {
  plan.set({ board });
  try {
    localStorage.setItem(KEY, JSON.stringify(board));
  } catch {
    // not remembered
  }
}

/** The user's change. */
export function changeBoard(part: Partial<Omit<Board, "rev">>): void {
  const { board } = plan.get();
  setBoard({ ...board, ...part, rev: Math.max(Date.now(), board.rev + 1) });
}

/** Claude's settings, if they are newer than the ones here. */
export function takeBoard(v: unknown): void {
  const board = readBoard(v);
  if (board.rev > plan.get().board.rev) setBoard(board);
}

/** The robot planned with: the project's, with the page's answers over it. */
export const planRobot = (board: Board, robot: RobotSettings) => robotFrom(board.answers, robot);

/** Everything a plan rests on, as text. */
export function inputs(): string {
  const { board } = plan.get();
  const { robot, field, namedPoints, settings } = editor.get().project;
  const { score, pickup } = tickedSpots(board, namedPoints);
  const auto = board.question === "auto" ? [board.limitSeconds, board.once] : [];
  return JSON.stringify([board.question, score, pickup, board.pickupSeconds, board.scoreSeconds, auto, board.answers, robot, field, settings.pathDefaults, settings.simPreview]);
}

export function show(shown: Shown): void {
  plan.set({ shown, item: shown.items[0] ?? null, problem: null });
}

let worker: Worker | null = null;

export function stopFinding(): void {
  worker?.terminate();
  worker = null;
  plan.set({ planning: false });
}

/** Finds the fastest, here on the page. */
export function find(): void {
  stopFinding();
  const { board } = plan.get();
  const { project } = editor.get();
  const { score, pickup } = tickedSpots(board, project.namedPoints);
  if (score.length === 0 || pickup.length === 0) {
    plan.set({ problem: `Tick at least one place to ${score.length === 0 ? "score from" : "pick up at"}.` });
    return;
  }
  const from = inputs();
  const robot = planRobot(board, project.robot);
  const { question, pickupSeconds, scoreSeconds, limitSeconds, once, answers } = board;
  const mine = new Worker(new URL("../plan/planWorker.ts", import.meta.url), { type: "module" });
  worker = mine;
  plan.set({ planning: true, problem: null });
  const done = (answer: PlanAnswer) => {
    if (worker !== mine) return;
    stopFinding();
    if (!answer.ok) plan.set({ problem: `That didn't work: ${answer.error}` });
    else if (answer.items.length === 0) plan.set({ problem: `Nothing works. ${answer.failed.join(". ")}.` });
    else show({ by: "you", heading: question === "auto" ? "Fastest autos" : "Fastest cycles", items: answer.items, failed: answer.failed, notes: answer.notes, from, project: { field: project.field, robot, settings: project.settings, namedPoints: answer.points } });
  };
  mine.onmessage = (e: MessageEvent<PlanAnswer>) => done(e.data);
  mine.onerror = (e) => done({ ok: false, error: e.message || "the planner didn't load" });
  mine.postMessage({
    question, score, pickup, pickupSeconds, scoreSeconds, limitSeconds, once,
    setup: { robot, field: project.field, defaults: project.settings.pathDefaults, sim: project.settings.simPreview, heightMeters: answers.heightInches === undefined ? undefined : answers.heightInches * 0.0254 },
  } satisfies PlanRequest);
}

/** Moves a spot for this plan, metres and degrees; what is left out stays. */
export function moveSpot(name: string, to: { x?: number; y?: number; headingDegrees?: number }): void {
  const { board } = plan.get();
  const spot = spotsOn(board, editor.get().project.namedPoints).find((s) => s.name === name);
  if (!spot) return;
  const round = (v: number, places: number) => Number(v.toFixed(places));
  const now = { x: spot.x, y: spot.y, headingDegrees: (spot.heading * 180) / Math.PI, ...to };
  changeBoard({ moved: { ...board.moved, [name]: { x: round(now.x, 3), y: round(now.y, 3), headingDegrees: round(now.headingDegrees, 1) } } });
}

export function putSpotBack(name: string): void {
  const { [name]: _, ...moved } = plan.get().board.moved;
  changeBoard({ moved });
}

/** Adds the shown plan's paths to the project, under names nothing has: it never replaces a path. One undo step. */
export function addPaths(item: ViewItem): void {
  const made: EditorPath[] = [];
  const ok = editProject("Add planned paths", (p) => {
    made.length = 0;
    let paths = p.paths;
    for (const l of item.legs) {
      if (!l.save) continue;
      const path = makeEditorPath(uniquePathName({ paths }, l.save.name), l.path.spec, paths.length);
      paths = [...paths, path];
      made.push(path);
    }
    return { ...p, paths };
  });
  if (!ok || made.length === 0) return;
  plan.set((s) => ({ added: new Set([...s.added, item]) }));
  notify(`Added ${made.map((p) => p.name).join(", ")}. Save writes them to the robot project.`);
  toast("The new paths are in Draw.", "info", 8000, {
    label: "Open the first",
    run: () => {
      setActivePath(made[0]!.id);
      setPage("editor");
    },
  });
}

// The Plan page's state: its settings (plan/board.ts, shared with Claude while connected), the plan on show, and finding
// one here, in a worker, with no Claude needed.

import { autoOn, DEFAULT_BOARD, readBoard, spotsOn, tickedSpots, type Board } from "../plan/board.ts";
import type { PlanAnswer, PlanRequest } from "../plan/planWorker.ts";
import type { Comparison } from "../plan/compare.ts";
import { gearsOf } from "../plan/gearing.ts";
import type { Gear } from "../plan/modules.ts";
import { robotFrom } from "../plan/robot.ts";
import type { Lent, ViewData, ViewItem } from "../plan/wire.ts";
import { makeEditorPath, uniquePathName, type EditorPath, type RobotSettings } from "../model/project.ts";
import { editor, editProject, notify, setActivePath } from "./editor.ts";
import { session } from "./session.ts";
import { createStore, useStore } from "./store.ts";
import { setPage, toast } from "./ui.ts";

export interface Shown {
  readonly by: "claude" | "you";
  readonly heading: string;
  readonly items: readonly ViewItem[];
  readonly comparison?: Comparison | undefined;
  readonly project: ViewData["project"];
  /** What couldn't be used, with why. */
  readonly failed: readonly string[];
  readonly notes: readonly string[];
  /** What it was planned with (`inputs`): when that changes, it is out of date. Null: not with what is on the page. */
  readonly from: string | null;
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
  /** The project Claude has open: planned with while none is open here. */
  readonly lent: Lent | null;
}

const KEY = "pathEditor.plan";

function remembered(): Board {
  try {
    return readBoard(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return DEFAULT_BOARD;
  }
}

export const plan = createStore<PlanState>({ board: remembered(), picked: null, shown: null, item: null, planning: false, problem: null, added: new Set(), lent: null });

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

/** The project planned with: the one open here, or with none open, the one Claude has. */
export function planProject(): Omit<Lent, "label"> {
  return (session.get().files === null && plan.get().lent) || editor.get().project;
}
export function usePlanProject(): { readonly project: Omit<Lent, "label">; readonly label: string | null; readonly lent: boolean } {
  const files = useStore(session, (s) => s.files);
  const lent = useStore(plan, (s) => s.lent);
  const project = useStore(editor, (s) => s.project);
  return files === null && lent ? { project: lent, label: lent.label, lent: true } : { project, label: files?.label ?? null, lent: false };
}

/** Everything a plan rests on, as text. */
export function inputs(): string {
  const { board } = plan.get();
  const { robot, field, namedPoints, settings } = planProject();
  const { score, pickup } = tickedSpots(board, namedPoints);
  const auto = autoOn(board) ? [board.limitSeconds, board.once] : [];
  const gearing = board.question === "gearing" ? [board.gearOn, board.module, ...(board.module === "own" ? board.ratios : [])] : [];
  const comparing = board.question === "whatif" ? [board.whatIfs, board.compareOn, board.withCurrent] : [];
  // a comparison puts its own gears in, and a module's come with their wheels
  const { driveGearRatio, wheelDiameterInches, ...rest } = board.answers;
  const answers = board.question !== "gearing" ? board.answers : board.module === "own" ? { ...rest, wheelDiameterInches } : rest;
  return JSON.stringify([board.question, score, pickup, board.pickupSeconds, board.scoreSeconds, auto, gearing, comparing, answers, robot, field, settings.pathDefaults, settings.simPreview]);
}

export function show(shown: Shown): void {
  plan.set({ shown, item: shown.items[0] ?? null, problem: null });
}

const LAST = "pathEditor.planShown";
let showing: string | null = null;

/** A plan of Claude's. It is sent again when the page connects again: after a reload, what it was planned with is remembered. */
export function showClaudes(id: string, data: ViewData): void {
  if (id === showing) return; // seen already: what is on show now, or being found, stays
  showing = id;
  stopFinding();
  const { board } = plan.get();
  const [first] = data.items;
  const files = session.get().files;
  if (data.lent) plan.set({ lent: data.lent });
  const question = data.comparison ? "whatif" : first?.gear ? "gearing" : first?.id.startsWith("route-") ? "auto" : first?.id.startsWith("cycle-") ? "cycle" : board.question;
  if (question !== board.question) changeBoard({ question });
  let last: { id?: string; from?: string | null } = {};
  try {
    last = JSON.parse(localStorage.getItem(LAST) ?? "{}") as typeof last;
  } catch {
    // as if new
  }
  // planned before the page was connected (so not a comparison, whose module isn't the page's), it had the usual spots and times: those may be the page's too
  const untouched = !first?.gear && !data.comparison && [board.ticks, board.moved].every((o) => Object.keys(o).length === 0) && board.pickupSeconds === DEFAULT_BOARD.pickupSeconds && board.scoreSeconds === DEFAULT_BOARD.scoreSeconds;
  const otherProject = files !== null && data.lent !== undefined && data.lent.label !== files.label;
  const from = last.id === id ? (last.from ?? null) : (data.withPage || untouched) && !otherProject ? inputs() : null;
  try {
    localStorage.setItem(LAST, JSON.stringify({ id, from }));
  } catch {
    // not remembered
  }
  show({ by: "claude", heading: data.heading, items: data.items, comparison: data.comparison, project: data.project, failed: [], notes: otherProject ? [`Planned with ${data.lent!.label}, which Claude has open, not the project open here.`] : [], from });
}

let worker: Worker | null = null;

export function stopFinding(): void {
  worker?.terminate();
  worker = null;
  plan.set({ planning: false });
}

const HEADINGS = { cycle: "Fastest cycles", auto: "Fastest autos", gearing: "Fastest gearing", whatif: "What if" } as const;

/** Finds the fastest, here on the page. */
export function find(): void {
  stopFinding();
  const { board } = plan.get();
  const project = planProject();
  const { score, pickup } = tickedSpots(board, project.namedPoints);
  if (score.length === 0 || pickup.length === 0) {
    plan.set({ problem: `Tick at least one place to ${score.length === 0 ? "score from" : "pick up at"}.` });
    return;
  }
  if (board.question === "whatif" && board.whatIfs.length + (board.withCurrent ? 1 : 0) < 2) {
    plan.set({ problem: "Add a what-if to compare first." });
    return;
  }
  const from = inputs();
  const robot = planRobot(board, project.robot);
  let gears: readonly Gear[] = [];
  if (board.question === "gearing") {
    try {
      gears = gearsOf(board.module, board.ratios, robot, session.get().files || plan.get().lent ? project.robot : null);
    } catch (e) {
      plan.set({ problem: `${(e as Error).message}.` });
      return;
    }
  }
  const { question, gearOn, pickupSeconds, scoreSeconds, limitSeconds, once, whatIfs, withCurrent, compareOn, answers } = board;
  const mine = new Worker(new URL("../plan/planWorker.ts", import.meta.url), { type: "module" });
  worker = mine;
  plan.set({ planning: true, problem: null });
  const done = (answer: PlanAnswer) => {
    if (worker !== mine) return;
    stopFinding();
    if (!answer.ok) plan.set({ problem: `That didn't work: ${answer.error}` });
    else if (answer.items.length === 0) plan.set({ problem: `Nothing works. ${answer.failed.join(". ")}.` });
    else show({ by: "you", heading: HEADINGS[question], items: answer.items, comparison: answer.comparison, failed: answer.failed, notes: answer.notes, from, project: { field: project.field, robot, settings: project.settings, namedPoints: answer.points } });
  };
  mine.onmessage = (e: MessageEvent<PlanAnswer>) => done(e.data);
  mine.onerror = (e) => done({ ok: false, error: e.message || "the planner didn't load" });
  mine.postMessage({
    question, score, pickup, pickupSeconds, scoreSeconds, limitSeconds, once, gears, gearOn, whatIfs, withCurrent, compareOn, spots: spotsOn(board, project.namedPoints),
    setup: { robot, field: project.field, defaults: project.settings.pathDefaults, sim: project.settings.simPreview, heightMeters: answers.heightInches === undefined ? undefined : answers.heightInches * 0.0254 },
  } satisfies PlanRequest);
}

/** Plans with this gearing from now on. A ratio of the team's own keeps their wheels. */
export function takeGear(g: Gear): void {
  const { board } = plan.get();
  changeBoard({ answers: { ...board.answers, driveGearRatio: g.ratio, ...(board.module === "own" ? {} : { wheelDiameterInches: g.wheelInches }) } });
}

/** Moves a spot for this plan, metres and degrees; what is left out stays. */
export function moveSpot(name: string, to: { x?: number; y?: number; headingDegrees?: number }): void {
  const { board } = plan.get();
  const spot = spotsOn(board, planProject().namedPoints).find((s) => s.name === name);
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

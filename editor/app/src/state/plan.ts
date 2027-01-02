// The Plan page's state: the plan of Claude's on show, and what Claude plans with (plan/board.ts, the same on both sides
// while connected). Claude does the planning (editor/mcp); nothing is planned here.
//
// The spots are the project's named points. With no robot project open they are kept on this computer too, in the board, so
// they are here again next time.

import { useMemo } from "react";
import { DEFAULT_BOARD, readBoard, sameSpots, type Board } from "../plan/board.ts";
import { robotFrom, sheetOf, type RobotAnswers } from "../plan/robot.ts";
import type { Sheet } from "../season/season.ts";
import { everySpot } from "../plan/spots.ts";
import type { Lent, ViewData, ViewItem } from "../plan/wire.ts";
import { asItCame, withKept } from "../model/fieldPoints.ts";
import { withNamedPoints } from "../model/namedPoints.ts";
import { emptyProject, makeEditorPath, uniquePathName, type EditorPath, type Project, type RobotSettings } from "../model/project.ts";
import { editor, editProject, loadProject, notify, setActivePath } from "./editor.ts";
import { fresh, session } from "./session.ts";
import { createStore, useStore } from "./store.ts";
import { setPage, toast } from "./ui.ts";

export interface PlanState {
  /** What is on the field: a match's teams (alliances.ts), or what Claude answered once there is an answer. */
  readonly view: "match" | "answer";
  /** Our robot and spots are open, and with no answer on the field the spots are on it, to change. */
  readonly robot: boolean;
  /** The named points show on the field, to talk with Claude about. */
  readonly points: boolean;
  readonly board: Board;
  readonly shown: ViewData | null;
  /** What it was planned with (`inputs`): when that changes, it is out of date. Null: not with what is here. */
  readonly from: string | null;
  readonly item: ViewItem | null;
  /** The items whose paths are in the project now. */
  readonly added: ReadonlySet<ViewItem>;
  /** The project Claude has open: planned with while none is open here. */
  readonly lent: Lent | null;
}

const KEY = "pathEditor.plan";
const VIEW = "pathEditor.planView";

function remembered(): Board {
  try {
    return readBoard(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return DEFAULT_BOARD;
  }
}

const lastView = (): PlanState["view"] => {
  try {
    return localStorage.getItem(VIEW) === "answer" ? "answer" : "match";
  } catch {
    return "match";
  }
};

export const plan = createStore<PlanState>({ view: lastView(), robot: false, points: false, board: remembered(), shown: null, from: null, item: null, added: new Set(), lent: null });

export function setView(view: PlanState["view"]): void {
  plan.set({ view });
  try {
    localStorage.setItem(VIEW, view);
  } catch {
    // not remembered
  }
}

/** An answer that isn't here, or not yet, isn't on show. */
export const onShow = ({ view, shown, item }: PlanState): PlanState["view"] => (view === "answer" && shown && item ? "answer" : "match");
export const openRobot = (robot: boolean) => plan.set({ robot });
/** From an answer, or our robot, to the match as it was. */
export function backToMatch(): void {
  setView("match");
  openRobot(false);
}

function setBoard(board: Board): void {
  plan.set({ board });
  try {
    localStorage.setItem(KEY, JSON.stringify(board));
  } catch {
    // not remembered
  }
}

const setAnswers = (fn: (a: RobotAnswers) => RobotAnswers) => {
  const { board } = plan.get();
  setBoard({ ...board, answers: fn(board.answers), rev: Math.max(Date.now(), board.rev + 1) });
};

/** Plans with the project's own robot again, without what Claude was told of it. The game's answers stay. */
export const putRobotBack = () => setAnswers(sheetOf);

/** Answers one of the game's questions; undefined leaves it blank. */
export const answer = <K extends keyof Sheet>(question: K, value: Sheet[K] | undefined) => setAnswers(({ [question]: _, ...rest }) => (value === undefined ? rest : { ...rest, [question]: value }));

/** Claude's settings and spots, if they are newer than the ones here. `look`: spots it changes then show. */
export function takeBoard(v: unknown, look: boolean): void {
  const board = readBoard(v);
  if (board.rev <= plan.get().board.rev) return;
  const { files } = session.get();
  const points = files === null ? board.spots : board.points?.of === files.label ? board.points.list : null;
  // Claude is told they were taken, as the project then has them
  setBoard(board.points ? { ...board, points: null, rev: board.rev + 1 } : board);
  if (points && !sameSpots(points, editor.get().project.namedPoints)) {
    editProject("Claude's change to the spots", (p) => withNamedPoints(p, points));
    if (look) plan.set({ points: true });
  }
}

/** Keeps the spots on this computer while no robot project is open. */
function keepSpots(): void {
  if (session.get().files !== null) return;
  const { project, savedProject: saved } = editor.get();
  const { namedPoints } = project;
  // with nothing else changed there is nothing to lose
  if (project !== saved && (["paths", "field", "robot", "settings"] as const).every((k) => project[k] === saved[k])) editor.set({ savedProject: project });
  const { board } = plan.get();
  if (namedPoints === board.spots || sameSpots(namedPoints, board.spots)) return;
  setBoard({ ...board, spots: namedPoints, rev: Math.max(Date.now(), board.rev + 1) });
}
fresh.project = () => ({ ...emptyProject(), namedPoints: plan.get().board.spots });
if (!sameSpots(plan.get().board.spots, editor.get().project.namedPoints)) loadProject(fresh.project());
editor.subscribe(keepSpots);

/** A project just opened: offers it the spots made here that it hasn't got. */
let opened: unknown = null;
session.subscribe(() => {
  const { files, busy } = session.get();
  if (busy || files === opened) return;
  opened = files;
  if (files === null) return;
  const { project } = editor.get();
  const has = new Set(project.namedPoints.flatMap((p) => [p.id, p.name.toLowerCase()]));
  const missing = plan.get().board.spots.filter((p) => !asItCame(p) && !has.has(p.id) && !has.has(p.name.toLowerCase()));
  if (missing.length === 0) return;
  toast(`You have ${missing.length === 1 ? "a point" : `${missing.length} points`} that ${files.label} doesn't.`, "info", 12000, {
    label: "Add",
    run: () => void editProject("Add your points", (p) => ({ ...p, namedPoints: [...p.namedPoints, ...missing] })),
  });
});

/** The robot planned with: the project's, with what Claude was told over it. */
export const planRobot = (board: Board, robot: RobotSettings) => robotFrom(board.answers, robot);

/** The project planned with: the one open here, or with none open, the one Claude has. */
export function planProject(): Omit<Lent, "label"> {
  const { project } = editor.get();
  const { lent } = plan.get();
  return session.get().files === null && lent ? withLent(lent, project) : project;
}
/** Claude's project, with the spots kept here over its own. */
const withLent = (lent: Lent, { namedPoints }: Project): Lent => ({ ...lent, namedPoints: withKept(lent.namedPoints, namedPoints) });
export function usePlanProject(): { readonly project: Omit<Lent, "label">; readonly label: string | null } {
  const files = useStore(session, (s) => s.files);
  const lent = useStore(plan, (s) => s.lent);
  const project = useStore(editor, (s) => s.project);
  return useMemo(() => (files === null && lent ? { project: withLent(lent, project), label: lent.label } : { project, label: files?.label ?? null }), [files, lent, project]);
}

/** The robot and field a plan rests on, as text. The spots it goes to are `moved`'s. */
export function inputs(): string {
  const { answers } = plan.get().board;
  const { robot, field, settings } = planProject();
  return JSON.stringify([answers, robot, field, settings.pathDefaults, settings.simPreview]);
}

/** A spot this plan goes to that has moved since. */
export function moved({ project }: ViewData): string | null {
  const now = new Map(everySpot(planProject().namedPoints).map((s) => [s.name, s]));
  const other = project.namedPoints.find((p) => {
    const s = now.get(p.name);
    return s && (s.x !== p.x || s.y !== p.y || Math.abs(Math.sin((s.heading - p.heading!) / 2)) > 1e-6);
  });
  return other?.name ?? null;
}

const LAST = "pathEditor.planShown";
let showing: string | null = null;

/** Whether Claude has another project open than the one here. */
export const otherProject = (data: ViewData) => {
  const { files } = session.get();
  return files !== null && data.lent !== undefined && data.lent.label !== files.label;
};

/** A plan of Claude's. It is sent again when the page connects again: after a reload, what it was planned with is remembered. */
export function showClaudes(id: string, data: ViewData): void {
  if (id === showing) return; // seen already
  showing = id;
  if (data.lent) plan.set({ lent: data.lent });
  let last: { id?: string; from?: string | null } = {};
  try {
    last = JSON.parse(localStorage.getItem(LAST) ?? "{}") as typeof last;
  } catch {
    // as if new
  }
  // planned before the page was connected, it had the project Claude has: the same, with none open here
  const from = last.id === id ? (last.from ?? null) : (data.withPage || session.get().files === null) && !otherProject(data) ? inputs() : null;
  try {
    localStorage.setItem(LAST, JSON.stringify({ id, from }));
  } catch {
    // not remembered
  }
  plan.set({ shown: data, from, item: data.items[0] ?? null });
  // a new one: what was asked for comes up
  if (last.id !== id) setView("answer");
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

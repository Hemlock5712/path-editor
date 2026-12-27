// The Plan page's state: the plan of Claude's on show, and what Claude plans with (plan/board.ts, the same on both sides
// while connected). Claude does the planning (editor/mcp); nothing is planned here.

import { DEFAULT_BOARD, readBoard, type Board } from "../plan/board.ts";
import { robotFrom } from "../plan/robot.ts";
import type { Lent, ViewData, ViewItem } from "../plan/wire.ts";
import { makeEditorPath, uniquePathName, type EditorPath, type RobotSettings } from "../model/project.ts";
import { editor, editProject, notify, setActivePath } from "./editor.ts";
import { session } from "./session.ts";
import { createStore, useStore } from "./store.ts";
import { setPage, toast } from "./ui.ts";

export interface PlanState {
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

function remembered(): Board {
  try {
    return readBoard(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return DEFAULT_BOARD;
  }
}

export const plan = createStore<PlanState>({ board: remembered(), shown: null, from: null, item: null, added: new Set(), lent: null });

function setBoard(board: Board): void {
  plan.set({ board });
  try {
    localStorage.setItem(KEY, JSON.stringify(board));
  } catch {
    // not remembered
  }
}

/** Plans with the project's own robot again, without what Claude was told of it. */
export function putRobotBack(): void {
  const { board } = plan.get();
  setBoard({ ...board, answers: {}, rev: Math.max(Date.now(), board.rev + 1) });
}

/** Claude's settings, if they are newer than the ones here. */
export function takeBoard(v: unknown): void {
  const board = readBoard(v);
  if (board.rev > plan.get().board.rev) setBoard(board);
}

/** The robot planned with: the project's, with what Claude was told over it. */
export const planRobot = (board: Board, robot: RobotSettings) => robotFrom(board.answers, robot);

/** The project planned with: the one open here, or with none open, the one Claude has. */
export function planProject(): Omit<Lent, "label"> {
  return (session.get().files === null && plan.get().lent) || editor.get().project;
}
export function usePlanProject(): { readonly project: Omit<Lent, "label">; readonly label: string | null } {
  const files = useStore(session, (s) => s.files);
  const lent = useStore(plan, (s) => s.lent);
  const project = useStore(editor, (s) => s.project);
  return files === null && lent ? { project: lent, label: lent.label } : { project, label: files?.label ?? null };
}

/** The robot and field a plan rests on, as text. */
export function inputs(): string {
  const { answers } = plan.get().board;
  const { robot, field, namedPoints, settings } = planProject();
  return JSON.stringify([answers, robot, field, namedPoints, settings.pathDefaults, settings.simPreview]);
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

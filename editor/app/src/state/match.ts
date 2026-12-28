// Review's matches: the logs open here, where their time went, and what is on show. A log is read in a worker and never leaves
// this computer. The quickest drives are planned with the project's robot and field, and its spots say where the stops are.

import { Asker } from "../match/ask.ts";
import { cyclesOf } from "../match/cycles.ts";
import { EXAMPLE_NAME } from "../match/example.ts";
import { legsOf, reviewOf, type Loss, type Quickest, type Review } from "../match/lost.ts";
import type { PlanAnswers, PlanAsk } from "../match/planWorker.ts";
import type { Match, Signal } from "../match/readMatch.ts";
import type { Why } from "../match/why.ts";
import type { Answers, Ask, Series } from "../match/worker.ts";
import type { Setup } from "../plan/cycles.ts";
import { allSpots } from "../plan/spots.ts";
import { editor } from "./editor.ts";
import { plan, planProject, planRobot } from "./plan.ts";
import { createStore } from "./store.ts";
import { toast } from "./ui.ts";

export interface OpenMatch {
  readonly id: string;
  readonly name: string;
  readonly match: Match;
  readonly battery: Series | null;
  /** Null until the quickest drives are planned. */
  readonly review: Review | null;
  /** Drives planned so far, and how many there are. */
  readonly planned: readonly [number, number];
  /** Why it waited, by loss. */
  readonly why: ReadonlyMap<string, Why | null>;
}

export interface MatchState {
  readonly live: boolean;
  readonly matches: readonly OpenMatch[];
  readonly selected: string | null;
  /** The file being read. */
  readonly opening: string | null;
  readonly cycle: number | null;
  /** The loss picked out of the whole match. */
  readonly loss: string | null;
  /** Seconds since the log's start. */
  readonly cursor: number;
  readonly playing: boolean;
  readonly speed: number;
  /** Graphs added by hand. */
  readonly graphs: readonly Signal[];
}

export const matches = createStore<MatchState>({ live: false, matches: [], selected: null, opening: null, cycle: null, loss: null, cursor: 0, playing: false, speed: 4, graphs: [] });

const reader = new Asker<Ask, Answers>(() => new Worker(new URL("../match/worker.ts", import.meta.url), { type: "module" }));
const planner = new Asker<PlanAsk, PlanAnswers>(() => new Worker(new URL("../match/planWorker.ts", import.meta.url), { type: "module" }));

export const selectedMatch = (s: MatchState = matches.get()): OpenMatch | null => s.matches.find((m) => m.id === s.selected) ?? null;

function change(id: string, update: Partial<OpenMatch>): void {
  matches.set((s) => ({ matches: s.matches.map((m) => (m.id === id ? { ...m, ...update } : m)) }));
}

const setupNow = (): Setup => {
  const { robot, field, settings } = planProject();
  const { board } = plan.get();
  return { robot: planRobot(board, robot), field, defaults: settings.pathDefaults, sim: settings.simPreview };
};

/** The drives planned, by the robot, the field and where they go. */
const drives = new Map<string, Quickest | null>();
/** The newest review asked for of each match: an older one still being worked out is dropped. */
const newest = new Map<string, number>();

async function review(id: string): Promise<void> {
  const turn = (newest.get(id) ?? 0) + 1;
  newest.set(id, turn);
  const open = matches.get().matches.find((m) => m.id === id);
  if (!open) return;
  const { match } = open;
  const stale = () => newest.get(id) !== turn;
  const setup = setupNow();
  const cycles = cyclesOf(match, allSpots(planProject().namedPoints));
  const legs = legsOf(cycles);
  const found = new Map<string, Quickest | null>();
  change(id, { review: null, planned: [0, legs.length], why: new Map() });
  const of = JSON.stringify(setup);
  for (const [i, leg] of legs.entries()) {
    const key = `${of} ${JSON.stringify([leg.from, leg.to])}`;
    let drive = drives.get(key);
    if (drive === undefined) {
      drive = await planner.ask({ ask: "drive", setup, leg }).catch(() => null);
      drives.set(key, drive);
      if (stale()) return;
    }
    found.set(leg.key, drive);
    change(id, { planned: [i + 1, legs.length] });
  }
  const done = reviewOf(match, cycles, found);
  change(id, { review: done });
  // for each place it waited, all its stops there: the quick ones show what a slow one was missing
  for (const loss of done.losses.filter((l) => l.cause === "wait" && l.kind !== "drive")) {
    const stops = done.cycles.flatMap((c) => c.steps.filter((s) => s.kind === loss.kind && s.place === loss.place).map(({ from, to, lost }) => ({ from, to, lost })));
    const why = await reader.ask({ ask: "why", log: id, signals: match.signals, stops }).catch(() => null);
    if (stale()) return;
    matches.set((s) => ({ matches: s.matches.map((m) => (m.id === id ? { ...m, why: new Map(m.why).set(loss.key, why) } : m)) }));
  }
}

/** Seconds after arriving that the reason for a wait turned true, at one stop. */
export function readyAfter(open: OpenMatch, loss: Loss, from: number): number | null {
  const i = loss.steps.findIndex((s) => s.step.from === from);
  return open.why.get(loss.key)?.after[i] ?? null;
}

let count = 0;

async function read(file: Blob, fileName: string): Promise<void> {
  const id = `log-${++count}`;
  matches.set({ opening: fileName });
  try {
    const match = await reader.ask({ ask: "open", log: id, file, name: fileName });
    const battery = match.battery ? await reader.ask({ ask: "series", log: id, topic: match.battery }) : null;
    const name = fileName === EXAMPLE_NAME ? EXAMPLE_NAME : (match.match ?? fileName.replace(/\.(wpilogxz|wpilog(\.xz)?)$/i, ""));
    matches.set((s) => ({ matches: [{ id, name, match, battery, review: null, planned: [0, 0], why: new Map() }, ...s.matches], live: false }));
    selectMatch(id);
    void review(id);
  } catch (e) {
    toast(`${fileName}: ${(e as Error).message}`, "error");
  } finally {
    matches.set({ opening: null });
  }
}

export async function openLogs(files: Iterable<File>): Promise<void> {
  for (const f of files) await read(f, f.name);
}

export async function openExample(): Promise<void> {
  const had = matches.get().matches.find((m) => m.name === EXAMPLE_NAME);
  if (had) return selectMatch(had.id);
  matches.set({ opening: EXAMPLE_NAME });
  try {
    await read(new Blob([await planner.ask({ ask: "example", setup: setupNow() })]), EXAMPLE_NAME);
  } catch (e) {
    matches.set({ opening: null });
    toast(`${EXAMPLE_NAME}: ${(e as Error).message}`, "error");
  }
}

export function closeMatch(id: string): void {
  void reader.ask({ ask: "close", log: id });
  newest.delete(id);
  const left = matches.get().matches.filter((m) => m.id !== id);
  matches.set({ matches: left });
  if (matches.get().selected === id) selectMatch(left[0]?.id ?? null);
}

export function selectMatch(id: string | null): void {
  const open = matches.get().matches.find((m) => m.id === id);
  matches.set({ selected: id, cycle: null, loss: null, playing: false, speed: 4, graphs: [], cursor: open?.match.periods[0]?.from ?? 0 });
}

/** Takes the robot's place from another of the log's poses. */
export async function setPoseTopic(id: string, poseTopic: string): Promise<void> {
  const open = matches.get().matches.find((m) => m.id === id);
  if (!open) return;
  change(id, { match: await reader.ask({ ask: "pose", log: id, name: open.match.file, poseTopic }) });
  selectMatch(id);
  void review(id);
}

/** One cycle, or with null the whole match again, where it was left. */
export function showCycle(cycle: number | null): void {
  const s = matches.get();
  const review = selectedMatch(s)?.review;
  if (cycle === null) {
    matches.set({ cycle: null, playing: false, speed: 4 });
    return;
  }
  const c = review?.cycles[cycle];
  if (c) matches.set({ cycle, loss: null, playing: false, speed: 1, cursor: c.from });
}

/** The step to look at first for a loss: the one that lost the most. */
export const worst = (l: Loss) => l.steps.reduce((a, b) => (b.step.lost > a.step.lost ? b : a));

export function pickLoss(loss: Loss | null): void {
  matches.set({ loss: loss?.key ?? null, playing: false, ...(loss ? { cursor: worst(loss).step.from } : {}) });
}

/** What the playback goes over: the cycle, or the match from first enabled to last. */
export function span(s: MatchState = matches.get()): readonly [number, number] {
  const open = selectedMatch(s);
  const c = s.cycle === null ? null : open?.review?.cycles[s.cycle];
  if (c) return [c.from, c.to];
  const periods = open?.match.periods ?? [];
  return periods.length > 0 ? [periods[0]!.from, periods.at(-1)!.to] : [0, open?.match.seconds ?? 0];
}

export function seek(cursor: number): void {
  matches.set({ cursor });
}

export function togglePlaying(): void {
  const s = matches.get();
  const [from, to] = span(s);
  matches.set({ playing: !s.playing, cursor: !s.playing && s.cursor >= to - 0.01 ? from : s.cursor });
}

/** One step of the playback's clock; the time between periods, with the robot off, is skipped. */
export function advance(seconds: number): void {
  const s = matches.get();
  const [, to] = span(s);
  let cursor = s.cursor + seconds * s.speed;
  if (s.cycle === null) {
    const periods = selectedMatch(s)?.match.periods ?? [];
    const next = periods.find((p) => p.to > cursor);
    if (next && cursor < next.from) cursor = next.from;
  }
  matches.set(cursor >= to ? { cursor: to, playing: false } : { cursor });
}

export const seriesOf = (id: string, topic: string): Promise<Series> => reader.ask({ ask: "series", log: id, topic });

// what the matches are compared with has changed: the spots, the robot or the field
let against = "";
const compared = () => {
  const { namedPoints } = planProject();
  return JSON.stringify([setupNow(), namedPoints]);
};
let waiting: ReturnType<typeof setTimeout> | undefined;
function watch(): void {
  clearTimeout(waiting);
  waiting = setTimeout(() => {
    const now = compared();
    if (now === against) return;
    against = now;
    matches.set({ cycle: null, loss: null });
    for (const m of matches.get().matches) void review(m.id);
  }, 400);
}
editor.subscribe(watch);
plan.subscribe(watch);
against = compared();

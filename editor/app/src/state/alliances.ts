// The Plan page's Alliances view: the event, kept in this browser once it is downloaded, and who is picked from it. It works
// with no Claude and, after the download, with no internet.

import { Asker } from "../match/ask.ts";
import type { EventAnswers, EventAsk } from "../plan/eventWorker.ts";
import { NOBODY, readLineup, type Lineup, type Side, type Slot } from "../plan/lineup.ts";
import { eventCode, fetchEvents, readKept, type EventListed, type EventRuns } from "../plan/visionScout.ts";
import { planProject, setView } from "./plan.ts";
import { createStore } from "./store.ts";

export interface AlliancesState {
  /** The event's code, and it once it is here. */
  readonly code: string;
  readonly event: EventRuns | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly lineup: Lineup;
  /** Every event there is, for picking. */
  readonly events: readonly EventListed[];
}

const KEY = "pathEditor.alliances";
function remembered(): Pick<AlliancesState, "code" | "lineup"> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { code?: unknown; lineup?: unknown };
    return { code: typeof v.code === "string" ? eventCode(v.code) : "", lineup: readLineup(v.lineup) };
  } catch {
    return { code: "", lineup: NOBODY };
  }
}

export const alliances = createStore<AlliancesState>({ ...remembered(), event: null, loading: false, error: null, events: [] });

function remember(): void {
  const { code, lineup } = alliances.get();
  try {
    localStorage.setItem(KEY, JSON.stringify({ code, lineup }));
  } catch {
    // not remembered
  }
}

// ------------------------------------------------------------------------------ the browser's copy

const EVENTS = "myelin-events";
const LIST = "list";
/** What was kept by a name; null for nothing, or where the browser keeps nothing. */
const copyOf = async (name: string): Promise<unknown> => caches.open(EVENTS).then((c) => c.match(`/${name}`)).then((r) => r?.json() ?? null).catch(() => null);
const keep = async (name: string, what: unknown) => (await caches.open(EVENTS)).put(`/${name}`, new Response(JSON.stringify(what)));
async function keepEvent(event: EventRuns): Promise<void> {
  await keep(event.event, event);
  // or the browser may clear it when it runs short of room
  await navigator.storage?.persist?.();
}

// ------------------------------------------------------------------------------ the event

const reader = new Asker<EventAsk, EventAnswers>(() => new Worker(new URL("../plan/eventWorker.ts", import.meta.url), { type: "module" }));

/** Shows an event: the copy here, or downloaded where there is none or `newest` is asked for. */
export async function openEvent(given: string, newest = false): Promise<void> {
  let code: string;
  try {
    code = eventCode(given);
  } catch (e) {
    return alliances.set({ error: (e as Error).message });
  }
  const before = alliances.get();
  if (code !== before.code) alliances.set({ code, event: null, lineup: NOBODY });
  alliances.set({ error: null });
  remember();
  const still = () => alliances.get().code === code;
  try {
    const old = readKept(await copyOf(code));
    if (old && still()) alliances.set({ event: old });
    if (old && !newest) return;
    if (still()) alliances.set({ loading: true });
    const event = await reader.ask({ ask: "event", code, field: planProject().field, old });
    if (still()) alliances.set({ event });
    await keepEvent(event).catch(() => {});
  } catch (e) {
    if (still()) alliances.set({ error: (e as Error).message });
  } finally {
    if (still()) alliances.set({ loading: false });
  }
}

async function listEvents(): Promise<void> {
  const kept = (await copyOf(LIST)) as AlliancesState["events"] | null;
  if (kept && alliances.get().events.length === 0) alliances.set({ events: kept });
  const events = await fetchEvents();
  alliances.set({ events });
  await keep(LIST, events);
}

/** When the view comes up: what was there last time, and the events there are. */
export function startAlliances(): void {
  const { code, event, loading, events } = alliances.get();
  if (code && !event && !loading) void openEvent(code);
  // with no internet the list from last time will do
  if (events.length === 0) listEvents().catch(() => {});
}

// ------------------------------------------------------------------------------ who is picked

const setLineup = (fn: (l: Lineup) => Lineup) => {
  alliances.set((s) => ({ lineup: fn(s.lineup) }));
  remember();
};
export const setSlots = (side: Side, slots: readonly Slot[]) => setLineup((l) => ({ ...l, [side]: slots }));
export const changeSlot = (side: Side, team: string, change: Partial<Slot>) => setLineup((l) => ({ ...l, [side]: l[side].map((s) => (s.team === team ? { ...s, ...change } : s)) }));

/** Takes a set of Claude's, to change by hand. */
export function takeLineup(code: string, ours: readonly Slot[]): void {
  void openEvent(code);
  setLineup(({ theirs }) => ({ ours, theirs: theirs.filter((t) => !ours.some((o) => o.team === t.team)) }));
  setView("alliances");
}

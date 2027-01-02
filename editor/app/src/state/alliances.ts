// The Plan page's Alliances view: the event, kept in this browser once it is downloaded, and who is picked from it. It works
// with no Claude and, after the download, with no internet. Claude can set it up too, and draw on it (plan/setup.ts).

import { Asker } from "../match/ask.ts";
import type { EventAnswers, EventAsk } from "../plan/eventWorker.ts";
import { coloured, lineupOf, NOBODY, readLineup, teamsAt, type Lineup, type Side, type Slot } from "../plan/lineup.ts";
import { NO_MARKS, readMarks, PEN_COLOURS, shapeOf, type Mark, type Marks, type Part, type Place, type Tool } from "../plan/marks.ts";
import type { Show } from "../plan/matchMap.ts";
import type { Setup } from "../plan/setup.ts";
import { fetchMatches, fetchNames, trackedMatches, type Scheduled, type TeamNames } from "../plan/statbotics.ts";
import { fetchColours, type TeamColours } from "../plan/teamColours.ts";
import type { When } from "../plan/teamMap.ts";
import { eventCode, fetchEvents, readKept, type EventListed, type EventRuns } from "../plan/visionScout.ts";
import { toggleAlliance } from "./actions.ts";
import { editor } from "./editor.ts";
import { planProject, setView } from "./plan.ts";
import { createStore } from "./store.ts";

export interface AlliancesState {
  /** The event's code, and it once it is here. */
  readonly code: string;
  readonly event: EventRuns | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly lineup: Lineup;
  /** Autos play; teleop is each team's map over all its matches. */
  readonly part: Part;
  readonly show: Show;
  /** Which of their matches teleop is of. */
  readonly when: When;
  /** Teams whose map isn't drawn. */
  readonly off: readonly string[];
  /** Drawn on the field, for each part. */
  readonly marks: Marks;
  /** What fingers and the mouse draw in; null while they don't. A pencil always draws. */
  readonly pen: string | null;
  readonly tool: Tool;
  /** The colours of the teams at the event, where known. */
  readonly colours: TeamColours;
  /** And their names. */
  readonly names: TeamNames;
  /** Its matches, those to come too. */
  readonly matches: readonly Scheduled[];
  /** Every event there is, for picking. */
  readonly events: readonly EventListed[];
}

const KEY = "pathEditor.alliances";
function remembered(): Pick<AlliancesState, "code" | "lineup" | "marks" | "part"> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { code?: unknown; lineup?: unknown; marks?: unknown; part?: unknown };
    return { code: typeof v.code === "string" ? eventCode(v.code) : "", lineup: readLineup(v.lineup), marks: readMarks(v.marks), part: v.part === "teleop" ? "teleop" : "auto" };
  } catch {
    return { code: "", lineup: NOBODY, marks: NO_MARKS, part: "auto" };
  }
}

export const alliances = createStore<AlliancesState>({ ...remembered(), event: null, loading: false, error: null, show: "time", when: "all", off: [], pen: null, tool: "line", colours: {}, names: {}, matches: [], events: [] });

function remember(): void {
  const { code, lineup, marks, part } = alliances.get();
  try {
    localStorage.setItem(KEY, JSON.stringify({ code, lineup, marks, part }));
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
  if (code !== before.code) alliances.set({ code, event: null, lineup: NOBODY, marks: NO_MARKS, off: [], colours: {}, names: {}, matches: [] });
  alliances.set({ error: null });
  remember();
  const still = () => alliances.get().code === code;
  try {
    const old = readKept(await copyOf(code));
    if (old && still()) alliances.set({ event: old });
    if (old) void lookUpTeams(old);
    if (old && !newest) return;
    if (still()) alliances.set({ loading: true });
    const event = await reader.ask({ ask: "event", code, field: planProject().field, old });
    if (still()) alliances.set({ event });
    void lookUpTeams(event);
    await keepEvent(event).catch(() => {});
  } catch (e) {
    if (still()) alliances.set({ error: (e as Error).message });
  } finally {
    if (still()) alliances.set({ loading: false });
  }
}

/** What is known of an event from elsewhere. */
const lookUpTeams = (event: EventRuns) => Promise.all([colourTeams(event), nameTeams(event), listMatches(event)]);

/** As it was last time, or from what was tracked, until the schedule as it is now is here. */
async function listMatches({ event, results }: EventRuns): Promise<void> {
  const show = (matches: readonly Scheduled[]) => alliances.get().code === event && matches.length > 0 && alliances.set({ matches });
  show(((await copyOf(`matches-${event}`)) as readonly Scheduled[] | null) ?? trackedMatches(results));
  const now = await fetchMatches(event).catch(() => []);
  if (show(now)) await keep(`matches-${event}`, now).catch(() => {});
}

/** Asked for once. */
async function nameTeams({ event }: EventRuns): Promise<void> {
  let names = (await copyOf(`names-${event}`)) as TeamNames | null;
  if (!names) {
    names = await fetchNames(event).catch(() => null);
    if (names && Object.keys(names).length > 0) await keep(`names-${event}`, names).catch(() => {});
  }
  if (names && alliances.get().code === event) alliances.set({ names });
}

/** The colours of everyone at an event. Without them everyone has one of ours. */
async function colourTeams(event: EventRuns): Promise<void> {
  const name = `colours-${event.event}`;
  const teams = teamsAt(event);
  let colours = (await copyOf(name)) as TeamColours | null;
  let fresh = false;
  if (!colours || teams.some((t) => !(t in colours!))) {
    const found = await fetchColours(teams).catch(() => null);
    // one they don't know isn't asked for again
    fresh = found !== null;
    if (found) await keep(name, (colours = { ...Object.fromEntries(teams.map((t) => [t, []])), ...found })).catch(() => {});
  }
  if (!colours || alliances.get().code !== event.event) return;
  const now = colours;
  // just looked up: who was picked before then has one of ours
  alliances.set(({ lineup }) => ({ colours: now, lineup: coloured(lineup, lineup, now, () => fresh) }));
  remember();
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
  alliances.set((s) => ({ lineup: coloured(fn(s.lineup), s.lineup, s.colours) }));
  remember();
};
export const setSlots = (side: Side, slots: readonly Slot[]) => setLineup((l) => ({ ...l, [side]: slots }));
export const changeSlot = (side: Side, team: string, change: Partial<Slot>) => setLineup((l) => ({ ...l, [side]: l[side].map((s) => (s.team === team ? { ...s, ...change } : s)) }));

const seenFrom = (alliance: "red" | "blue") => editor.get().view.alliance !== alliance && toggleAlliance();
/** Fills in both alliances, and turns the field to ours. */
export function openMatch(match: Scheduled, slot: (team: string) => Slot): void {
  const { lineup, alliance } = lineupOf(match, alliances.get().lineup, slot);
  setLineup(() => lineup);
  seenFrom(alliance);
}
/** We are the other alliance. */
export function swapSides(): void {
  setLineup(({ ours, theirs }) => ({ ours: theirs, theirs: ours }));
  toggleAlliance();
}

export function setPart(part: Part): void {
  alliances.set({ part });
  remember();
}

/** The user's own pick for a team. */
export const pickColour = (team: string, colour: string) => {
  const change = (slots: readonly Slot[]) => slots.map((s): Slot => (s.team === team ? { ...s, colour, picked: true } : s));
  alliances.set(({ lineup }) => ({ lineup: { ours: change(lineup.ours), theirs: change(lineup.theirs) } }));
  remember();
};

/** Draws these teams' maps, or takes them off. */
export const showMaps = (teams: readonly string[], shown: boolean) => alliances.set(({ off }) => ({ off: [...off.filter((t) => !teams.includes(t)), ...(shown ? [] : teams)] }));

// ------------------------------------------------------------------------------ what is drawn

const setMarks = (fn: (here: readonly Mark[]) => readonly Mark[]) => {
  alliances.set(({ marks, part }) => ({ marks: { ...marks, [part]: fn(marks[part]) } }));
  remember();
};
export const addMark = (mark: Mark) => setMarks((m) => [...m, mark]);
export const penShape = (points: readonly Place[], colour: string) => shapeOf(alliances.get().tool, points, colour);
export const undoLine = () => setMarks((m) => {
  const last = m.map((x) => x.by).lastIndexOf("you");
  return m.filter((_, i) => i !== last);
});
export const clearMarks = (by: Mark["by"]) => setMarks((m) => m.filter((x) => x.by !== by));
/** A pencil draws in the last colour picked. */
let picked: string = PEN_COLOURS[0][1];
export const setPen = (colour: string | null) => {
  if (colour) picked = colour;
  alliances.set({ pen: colour });
};
export const penFor = (pointer: string) => (pointer === "pen" ? picked : alliances.get().pen);
export const lastPen = () => picked;

// ------------------------------------------------------------------------------ from Claude

const DONE = "pathEditor.alliancesSetup";
/** Sets the view up as Claude asks. They are all sent again when the page connects again, and each is done once. */
export function takeSetups(setups: readonly Setup[]): void {
  let done = 0;
  try {
    done = Number(localStorage.getItem(DONE)) || 0;
  } catch {
    // as if new
  }
  for (const s of setups) {
    if (s.at <= done) continue;
    done = s.at;
    if (s.event !== alliances.get().code) void openEvent(s.event);
    const { ours, theirs } = s.lineup;
    // a team is on one side only: where it is put now
    const but = (old: readonly Slot[], now: readonly Slot[] | undefined) => old.filter((t) => !now?.some((n) => n.team === t.team));
    setLineup((l) => ({ ours: ours ?? but(l.ours, theirs), theirs: theirs ?? but(l.theirs, ours) }));
    alliances.set({ part: s.part, ...(s.show && { show: s.show }), ...(s.when && { when: s.when }), ...(s.off && { off: s.off }) });
    setMarks((m) => [...(s.clear ? m.filter((x) => x.by !== "claude") : m), ...readMarks({ [s.part]: s.marks })[s.part]]);
    setView("alliances");
  }
  try {
    localStorage.setItem(DONE, String(done));
  } catch {
    // not remembered
  }
}

/** Takes a set of Claude's, to change by hand. */
export function takeLineup(code: string, ours: readonly Slot[]): void {
  void openEvent(code);
  setLineup(({ theirs }) => ({ ours, theirs: theirs.filter((t) => !ours.some((o) => o.team === t.team)) }));
  setPart("auto");
  setView("alliances");
}

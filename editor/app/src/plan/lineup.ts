// Two alliances' autos, picked from what each team ran (scoutedAutos.ts): whose, from which side and after how long a wait.
// The Plan page's Alliances view edits one; Claude can give one (compare_autos).

import type { FieldDoc, RobotSettings } from "../model/project.ts";
import { trackedItem } from "./items.ts";
import { asRun, autosOf } from "./scoutedAutos.ts";
import { startName } from "./startLine.ts";
import { colourFor, PALETTE, type TeamColours } from "./teamColours.ts";
import { drivesWhen, teamMap, type TeamMap, type When } from "./teamMap.ts";
import { across, hardlyMoves, later, meetingsIn, otherSide, pairsOf, runTogether, sharedIn, together, troubleIn, type RunAuto } from "./together.ts";
import type { EventRuns } from "./visionScout.ts";
import type { ViewItem } from "./wire.ts";

export interface Slot {
  readonly team: string;
  /** Null for a team with no auto seen. */
  readonly auto: string | null;
  readonly mirrored: boolean;
  /** Seconds before it starts. */
  readonly wait: number;
  /** What it is drawn in, and whether the user picked that. Left out: one of ours, by its place. */
  readonly colour?: string;
  readonly picked?: true;
}
export type Side = "ours" | "theirs";
export type Lineup = Readonly<Record<Side, readonly Slot[]>>;

export const NOBODY: Lineup = { ours: [], theirs: [] };
export const SIDES: readonly Side[] = ["ours", "theirs"];
/** Ours start at the first of our colours, and theirs at the fourth. */
const firstOf = (side: Side) => (side === "ours" ? 0 : 3);
export const colourIn = (lineup: Lineup, side: Side, i: number) => lineup[side][i]?.colour ?? PALETTE[firstOf(side) + i]!;

/** A match's teams as a lineup. Our alliance is the one with our first team that is in it, who stays first; red with none of them. */
export function lineupOf({ red, blue }: { readonly red: readonly string[]; readonly blue: readonly string[] }, before: Lineup, slot: (team: string) => Slot): { readonly lineup: Lineup; readonly alliance: "red" | "blue" } {
  const us = before.ours.find((s) => red.includes(s.team) || blue.includes(s.team))?.team;
  const alliance = us !== undefined && blue.includes(us) ? "blue" : "red";
  const [ours, theirs] = alliance === "red" ? [red, blue] : [blue, red];
  const had = new Map([...before.ours, ...before.theirs].map((s) => [s.team, s]));
  const slots = (teams: readonly string[]) => teams.slice(0, ROBOTS).map((t) => had.get(t) ?? slot(t));
  return { alliance, lineup: { ours: slots([...ours].sort((a, b) => Number(b === us) - Number(a === us))), theirs: slots(theirs) } };
}

/** The lineup with a colour for everyone: it keeps what each had in `before`, unless `again` has its team. */
export function coloured(lineup: Lineup, before: Lineup, own: TeamColours, again: (team: string) => boolean = () => false): Lineup {
  const had = new Map([...before.ours, ...before.theirs, ...lineup.ours, ...lineup.theirs].flatMap((s) => (s.colour && (s.picked || !again(s.team)) ? [[s.team, s] as const] : [])));
  const taken = [...lineup.ours, ...lineup.theirs].flatMap((s) => had.get(s.team)?.colour ?? []);
  const of = (side: Side) => lineup[side].map((s): Slot => {
    const was = had.get(s.team);
    if (was) return { ...s, colour: was.colour!, ...(was.picked && { picked: true }) };
    const colour = colourFor(own[s.team] ?? [], taken, firstOf(side));
    taken.push(colour);
    return { ...s, colour };
  });
  return { ours: of("ours"), theirs: of("theirs") };
}
export const ROBOTS = 3;
export const MOST_WAIT = 15;

/** What the autos are run on: a robot of our size, for everybody. */
export interface Ground {
  readonly event: EventRuns;
  readonly robot: Pick<RobotSettings, "bumperLengthMeters" | "bumperWidthMeters">;
  readonly field: FieldDoc;
}

/** Works something out once for each name. */
function once<T>(make: (name: string) => T): (name: string) => T {
  const kept = new Map<string, T>();
  return (name) => {
    if (!kept.has(name)) kept.set(name, make(name));
    return kept.get(name)!;
  };
}

/** A team's autos, the most run first. Kept until the event, the robot or the field changes. */
export const autosHere = ({ event, robot, field }: Ground) => once((team): readonly RunAuto[] => autosOf(event, team).map((x) => asRun(x, robot, field)));
export type Autos = ReturnType<typeof autosHere>;
/** Where a team drives and shoots from, over its matches, and how many of them those are. */
export function mapsHere({ event, field }: Pick<Ground, "event" | "field">, when: When) {
  const drives = drivesWhen(event.drives, when, field);
  return once((team): { readonly map: TeamMap; readonly of: number } => ({ map: teamMap(team, drives, field), of: event.drives.filter((d) => d.team === team).length }));
}
export type Maps = ReturnType<typeof mapsHere>;

export const teamsAt = (event: EventRuns) => [...new Set(event.drives.map((d) => d.team))].sort((a, b) => Number(a) - Number(b));

/** A team as it is first put in: with the auto it ran the most. */
export const slotFor = (team: string, autos: Autos): Slot => ({ team, auto: autos(team)[0]?.id ?? null, mirrored: false, wait: 0 });

/** An auto in a line: where it starts, what it scores, and how often it was run. */
export function autoWords(a: RunAuto, field: FieldDoc): string {
  const start = startName(a.robot, field)?.replace(/ start$/, "") ?? a.id.split("/").at(-1)!;
  const fuel = hardlyMoves(a) ? "Hardly moves" : a.scored ? `${Math.round(a.scored.mid)} fuel` : "Fuel not seen";
  return `${fuel}, ${start}, ${a.runs === 1 ? "once" : `${a.runs} times`}`;
}

/** A run auto as it is picked. */
export const slotOf = (a: RunAuto): Slot => ({ team: a.team, auto: a.id, mirrored: a.robot.mirrored, wait: a.wait });

function runOf({ team, auto, mirrored, wait }: Slot, autos: Autos): RunAuto[] {
  const found = autos(team).find((a) => a.id === auto);
  return found ? [later(mirrored ? otherSide(found) : found, wait)] : [];
}

export interface Played {
  readonly item: ViewItem;
  /** What each alliance scores; null where nobody's shots were tracked. */
  readonly fuel: Readonly<Record<Side, number | null>>;
  /** Where robots touch, and what two would take that is there once, in words. */
  readonly trouble: readonly string[];
}

/** Both alliances, to play; null with no auto in it. */
export function playLineup(lineup: Lineup, autos: Autos): Played | null {
  const [ours, theirs] = (["ours", "theirs"] as const).map((side) =>
    lineup[side].flatMap((s, i) => runOf(s, autos).map((a): RunAuto => ({ ...a, robot: { ...a.robot, colour: colourIn(lineup, side, i), side } })))) as [RunAuto[], RunAuto[]];
  const all = [...ours, ...theirs.map(across)];
  if (all.length === 0) return null;
  const pairs = pairsOf(all);
  const fuelOf = (of: readonly RunAuto[]) => (of.some((a) => a.scored) ? Math.round(together(of).fuel) : null);
  const fuel = { ours: fuelOf(ours), theirs: fuelOf(theirs) };
  const touching = pairs.filter((p) => p.verdict === "brief" || p.verdict === "collides");
  return {
    item: trackedItem("lineup", all.map((a) => a.team).join(", "), fuel.ours === null ? "" : `${fuel.ours} fuel`, all.map((a) => a.robot), meetingsIn({ autos: all, pairs })),
    fuel,
    trouble: [...troubleIn({ autos: all, pairs: touching }), ...[ours, theirs].flatMap((of) => sharedIn(together(of)))],
  };
}

export interface Suggested {
  readonly slots: readonly Slot[];
  readonly fuel: number;
  /** Two of them touch, for a second or less. */
  readonly touch: boolean;
}

/** The sets of these teams' autos that score the most without getting in each other's way, with a wait where that helps. */
export function bestSets(teams: readonly string[], autos: Autos, most = 3): Suggested[] {
  const robots = teams.map((t) => autos(t).flatMap((a) => [a, otherSide(a)])).filter((of) => of.length > 0);
  if (robots.length < 2) return [];
  const { sets, untouched, fixes } = runTogether({ robots, rankBy: "fuel", allow: "brief", oneEach: false, most });
  // one of each score, and always the best that never touches
  const all = [...sets, ...fixes.map((f) => f.after)].sort((a, b) => b.fuel - a.fuel).filter((t, i, of) => of.findIndex((u) => Math.round(u.fuel) === Math.round(t.fuel)) === i);
  return [...all.slice(0, most), ...(untouched && all.slice(0, most).every((t) => t.verdict === "brief") ? [untouched] : [])]
    .map((t) => ({ slots: t.autos.map(slotOf), fuel: Math.round(t.fuel), touch: t.verdict === "brief" }));
}

/** A lineup in a line, for Claude. */
export function lineupWords(event: string, lineup: Lineup): string {
  const slot = (s: Slot) => `${s.team} [${s.auto ?? "no auto seen"}]${s.mirrored ? " from the other side" : ""}${s.wait > 0 ? ` after ${s.wait} s` : ""}`;
  const side = (name: string, slots: readonly Slot[]) => (slots.length > 0 ? [`${name} ${slots.map(slot).join(", ")}`] : []);
  return `alliances at ${event}: ${[...side("ours", lineup.ours), ...side("theirs", lineup.theirs)].join("; ") || "nobody picked yet"}`;
}

/** A lineup from JSON; what isn't right is left out. */
export function readLineup(v: unknown): Lineup {
  const read = (list: unknown): Slot[] =>
    (Array.isArray(list) ? list : []).slice(0, ROBOTS).flatMap((s: Partial<Slot> | null) =>
      typeof s?.team === "string" ? [{ team: s.team, auto: typeof s.auto === "string" ? s.auto : null, mirrored: s.mirrored === true, wait: typeof s.wait === "number" && s.wait >= 0 && s.wait <= MOST_WAIT ? s.wait : 0, ...(/^#[0-9a-f]{6}$/i.test(s.colour ?? "") && { colour: s.colour!, ...(s.picked === true && { picked: true as const }) }) }] : []);
  const { ours, theirs } = (v ?? {}) as Partial<Lineup>;
  return { ours: read(ours), theirs: read(theirs) };
}

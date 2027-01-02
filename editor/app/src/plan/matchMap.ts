// Teleop on the Plan page: each team's map over the field in its own colour, our alliance from its end and the opponents from
// theirs. Nothing plays, as no two teleops are the same: it is all of a team's matches at once, or those with or without defense.

import type { FieldDoc } from "../model/project.ts";
import type { ViewState } from "../state/editor.ts";
import type { FieldView } from "../ui/fieldView.ts";
import { colourIn, type Lineup, type Maps, type Side } from "./lineup.ts";
import { bumperOf, plate, plateSize } from "./plate.ts";
import { type TeamMap, type TeamPart, type When } from "./teamMap.ts";
import { drawHeat, drawRoute, drawShots, hottest, inTeamFrame } from "./teamMapDraw.ts";

export type Show = "time" | "shots" | "trips";

export interface Mapped {
  readonly side: Side;
  readonly colour: string;
  readonly map: TeamMap;
}

/** The teams whose maps are drawn: all but those turned `off`. */
export const mappedIn = (lineup: Lineup, maps: Maps, off: readonly string[]): Mapped[] =>
  (["ours", "theirs"] as const).flatMap((side) => lineup[side].flatMap(({ team }, i) => (off.includes(team) ? [] : [{ side, colour: colourIn(lineup, side, i), map: maps(team).map }])));

/** With more teams than this, each map shows only where a team is the most, or they run together. */
const FEW = 2;
/** Shots are added up over squares this big, metres, so their dots keep apart. */
const SQUARE = 0.6;

function gathered(spots: TeamPart["scored"]): [number, number, number][] {
  const by = new Map<string, [number, number, number]>();
  for (const [x, y, n] of spots ?? []) {
    const at = [x, y].map((v) => Math.round(v / SQUARE) * SQUARE) as [number, number];
    const one = by.get(at.join()) ?? [...at, 0];
    one[2] += n;
    by.set(at.join(), one);
  }
  return [...by.values()];
}

/** How solid each step of a heat map is, 0 to 255, for one team and for several: over each other, solid colours mix into ones that are
 *  nobody's, so then they are faint, and a line in the team's colour says whose it is. */
const ALONE = [60, 105, 160, 225] as const;
const TOGETHER = [20, 36, 60, 95] as const;
/** The step the line goes round. */
const LINED = 2;

export function drawMatch(ctx: CanvasRenderingContext2D, view: FieldView, teams: readonly Mapped[], show: Show, field: FieldDoc, alliance: ViewState["alliance"]): void {
  const { scale } = view;
  /** Where each team's number goes, in its own frame. */
  const named: { team: Mapped; at: readonly [number, number] }[] = [];
  const name = (team: Mapped, at: readonly [number, number] | null | undefined) => at && named.push({ team, at });
  if (show === "shots") {
    // the biggest first, so none hides another team's
    const dots = teams.flatMap((team) => gathered(team.map.teleop.scored).map((spot) => ({ team, spot }))).sort((a, b) => b.spot[2] - a.spot[2]);
    for (const { team, spot } of dots) inTeamFrame(ctx, view, team.side === "theirs", () => drawShots(ctx, scale, [spot], dots[0]!.spot[2], team.colour, 0.55 * SQUARE));
    for (const team of teams) name(team, dots.find((d) => d.team === team)?.spot.slice(0, 2) as [number, number] | undefined);
  } else {
    const from = teams.length > FEW ? 0.35 : 0.1;
    const steps = teams.length > 1 ? TOGETHER : ALONE;
    for (const team of teams) {
      const { side, colour, map } = team;
      const rgb = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16)) as [number, number, number];
      // alone, its three usual ones with the most made on top; else only that one
      const ways = map.teleop.routes.slice(0, teams.length > 1 ? 1 : 3);
      inTeamFrame(ctx, view, side === "theirs", () => {
        if (show === "time") drawHeat(ctx, scale, map, map.teleop, field, `${colour} ${from} ${steps[0]}`, (f) => [...rgb, f < from ? 0 : steps[Math.min(steps.length - 1, Math.floor((steps.length * (f - from)) / (1 - from)))]!], { from: from + ((1 - from) * LINED) / steps.length, colour: rgb });
        else for (const way of [...ways].reverse()) drawRoute(ctx, scale, way.path, colour, side === "theirs");
      });
      name(team, show === "time" ? hottest(map, map.teleop, field) : ways[0]?.path[0]);
    }
  }
  // no number over another: one in the way goes under it
  const placed: { x: number; y: number; wide: number }[] = [];
  for (const { team, at } of named) {
    const turn = team.side === "theirs" ? -1 : 1;
    const [x0, y0] = view.toCanvas(turn * at[0], turn * at[1]);
    const [wide, high] = plateSize(ctx, team.map.team);
    const x = Math.max(wide / 2 + 2, Math.min(view.width - wide / 2 - 2, x0));
    let y = y0;
    for (let again = true; again; ) {
      const over = placed.find((p) => Math.abs(p.x - x) < (p.wide + wide) / 2 + 2 && Math.abs(p.y - y) < high + 2);
      again = over !== undefined;
      if (over) y = over.y + high + 2.5;
    }
    placed.push({ x, y, wide });
    plate(ctx, [x, y], team.map.team, bumperOf(team.side, alliance), team.colour);
  }
}

export const WHENS: readonly { readonly value: When; readonly label: string }[] = [
  { value: "all", label: "All matches" },
  { value: "neither", label: "No defense" },
  { value: "played", label: "Likely playing defense" },
  { value: "faced", label: "Likely facing defense" },
];

/** What the summary of teleop has for each team, by what is on the field. */
export const FACTS: Readonly<Record<Show, readonly string[]>> = { time: ["Own end", "Middle", "Far end"], shots: ["Fuel", "Shots", "Passes"], trips: ["Usual trip", "Times"] };

/** A team's, a match; "-" where it isn't known. */
export function teleopFacts({ matches, teleop }: TeamMap, show: Show): string[] {
  const none = FACTS[show].map(() => "-");
  if (matches.length === 0) return none;
  if (show === "trips") {
    const [most] = teleop.routes;
    return most ? [`${most.out}, ${most.to}, ${most.back === most.out ? "same way" : most.back} back`.replace(/^./, (c) => c.toUpperCase()), `${most.times} of ${teleop.trips}`] : none;
  }
  if (show === "time") return teleop.time ? [teleop.time.own, teleop.time.middle, teleop.time.far].map((v) => `${Math.round(100 * v)}%`) : none;
  const seen = (spots: TeamMap["teleop"]["scored"]) => `${Math.round((spots ?? []).reduce((n, s) => n + s[2], 0) / matches.length)}`;
  return [teleop.fuel ? `${Math.round(teleop.fuel[0])}` : "-", ...(teleop.scored ? [seen(teleop.scored), seen(teleop.passed)] : ["-", "-"])];
}

// Teleop on the Plan page: each team's map over the field in its own colour, our alliance from its end and the opponents from
// theirs. Nothing plays, as no two teleops are the same: it is all of a team's matches at once, or those with or without defense.

import type { FieldDoc } from "../model/project.ts";
import type { FieldView } from "../ui/fieldView.ts";
import { COLOURS, type Lineup, type Maps, type Side } from "./lineup.ts";
import { routeName, type TeamMap, type TeamPart, type When } from "./teamMap.ts";
import { drawHeat, drawRoute, drawShots, inTeamFrame } from "./teamMapDraw.ts";

export type Show = "time" | "shots" | "trips";

export interface Mapped {
  readonly side: Side;
  readonly colour: string;
  readonly map: TeamMap;
}

/** The teams whose maps are drawn: all but those turned `off`. */
export const mappedIn = (lineup: Lineup, maps: Maps, off: readonly string[]): Mapped[] =>
  (["ours", "theirs"] as const).flatMap((side) => lineup[side].flatMap(({ team }, i) => (off.includes(team) ? [] : [{ side, colour: COLOURS[side][i]!, map: maps(team).map }])));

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

export function drawMatch(ctx: CanvasRenderingContext2D, view: FieldView, teams: readonly Mapped[], show: Show, field: FieldDoc): void {
  const { scale } = view;
  if (show === "shots") {
    // the biggest first, so none hides another team's
    const dots = teams.flatMap(({ side, colour, map }) => gathered(map.teleop.scored).map((spot) => ({ side, colour, spot }))).sort((a, b) => b.spot[2] - a.spot[2]);
    for (const { side, colour, spot } of dots) inTeamFrame(ctx, view, side === "theirs", () => drawShots(ctx, scale, [spot], dots[0]!.spot[2], colour, 0.55 * SQUARE));
    return;
  }
  const from = teams.length > FEW ? 0.4 : 0.08;
  for (const { side, colour, map } of teams) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16)) as [number, number, number];
    inTeamFrame(ctx, view, side === "theirs", () => {
      if (show === "time") drawHeat(ctx, scale, map, map.teleop, field, (f) => [r, g, b, 230 * Math.max(0, Math.min(1, (f - from) / (1 - from)))]);
      // alone, its three usual ones with the most made on top; else only that one
      else for (const way of map.teleop.routes.slice(0, teams.length > 1 ? 1 : 3).reverse()) drawRoute(ctx, scale, way.path, colour);
    });
  }
}

export const WHENS: readonly { readonly value: When; readonly label: string }[] = [
  { value: "all", label: "All matches" },
  { value: "neither", label: "No defense" },
  { value: "played", label: "Likely playing defense" },
  { value: "faced", label: "Likely facing defense" },
];

/** What a team does in teleop, in a line. */
export function teleopWords({ matches, teleop }: TeamMap, show: Show): string {
  if (matches.length === 0) return "No such match";
  const of = (n: number) => Math.round(n / matches.length);
  const sum = (spots: TeamMap["teleop"]["scored"]) => (spots ?? []).reduce((n, s) => n + s[2], 0);
  const percent = (v: number) => `${Math.round(100 * v)}%`;
  if (show === "shots") {
    const [mid, low, high] = (teleop.fuel ?? []).map(Math.round);
    const scored = teleop.fuel ? [`About ${mid} fuel a match (${low} to ${high})`] : [];
    return [...scored, teleop.scored ? `${of(sum(teleop.scored))} shots and ${of(sum(teleop.passed))} passes seen` : "its shots weren't tracked"].join(", ").replace(/^i/, "I");
  }
  if (show === "trips") {
    const [most] = teleop.routes;
    return most ? `Most: ${routeName(most)}, ${most.times} of ${teleop.trips} trips` : "No whole trip was seen";
  }
  return teleop.time ? `${percent(teleop.time.own)} in its own end, ${percent(teleop.time.middle)} in the middle, ${percent(teleop.time.far)} in the other end` : "Not seen in teleop";
}

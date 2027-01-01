// plan_alliance in words: who each robot is taken to be, what the alliance should score, and what each team types in.

import { z } from "zod";
import type { Can, Planned, Together } from "../../app/src/plan/alliance.ts";
import { unsureOf } from "../../app/src/plan/alliance.ts";
import { meetingWords } from "../../app/src/plan/conflicts.ts";
import { stopsOf, waypointsOf } from "../../app/src/plan/handout.ts";
import type { Leg } from "../../app/src/plan/cycles.ts";
import { TIMES_AS_LONG, TOOL_NAMES } from "../../app/src/plan/pathTools.ts";

const crossings = z.object({ seen: z.enum(["yes", "rarely", "unsure"]), times: z.number().optional(), inMatches: z.number().optional() });
export const getsThrough = z
  .object({ trench: crossings.optional(), bump: crossings.optional() })
  .nullish()
  .describe("How it was seen to cross the hub lines, as scouting_autos gives it: pass it on as it is");

export type GetsThrough = z.infer<typeof getsThrough>;

/** Whether a robot manages a way through: what the user says, then its height, then what was seen. */
export function canIt(by: "trench" | "bump", said: boolean | undefined, tooTall: boolean, seen: GetsThrough): Can {
  if (said !== undefined) return said ? "yes" : "no";
  if (by === "trench" && tooTall) return "no";
  return seen?.[by]?.seen === "yes" ? "yes" : "unsure";
}

const s2 = (n: number) => n.toFixed(2);
const DEGREES = 180 / Math.PI;
const degrees = (r: number) => `${Math.round(Math.atan2(Math.sin(r), Math.cos(r)) * DEGREES) || 0}`;
const DOES = { start: "start", score: "score", pickup: "pick up", point: "stop" } as const;

/** One robot's auto: where it is when. */
export const rowOf = ({ member, route, fuel }: Planned, id: string): string =>
  `${member.name}, new auto for ${TOOL_NAMES[member.tool]}: ${route.stops.map((s) => `${s.spot.name}${(s.wait ?? 0) >= 0.05 ? ` (wait ${s2(s.wait!)} s)` : ""}`).join(" > ")}. About ${Math.round(fuel)} fuel, ${s2(route.seconds)} s in all [${id}]`;

/** What a team types in, in metres from the corner its own wall is on. */
export function handoutOf(p: Planned, field: { readonly lengthMeters: number; readonly widthMeters: number }): string[] {
  const at = (x: number, y: number) => `${s2(x + field.lengthMeters / 2)}, ${s2(y + field.widthMeters / 2)}`;
  const known = new Map<Leg, number>();
  const drives = p.route.legs.map((l) => {
    if (!known.has(l)) known.set(l, known.size + 1);
    return known.get(l)!;
  });
  return [
    `${p.member.name}:`,
    ...stopsOf(p.route).map((s, i) => `  ${s2(s.from)} to ${s2(s.to)} s: ${DOES[s.does]} at ${s.name} (${at(s.x, s.y)}, facing ${degrees(s.heading)})${drives[i] ? `, then path ${drives[i]}` : ""}`),
    ...[...known].map(([l, n]) => `  Path ${n}, ${l.from.name} to ${l.to.name}, ${s2(l.run.arriveSeconds)} s${l.bumpLimit === null ? "" : `, at most ${l.bumpLimit} m/s over the bump`}: ${waypointsOf(l).map((w) => `(${at(w.x, w.y)}, going ${degrees(w.direction)}, facing ${degrees(w.heading)})`).join(" ")}`),
  ];
}

/** Robots that touch or could, one line for each two. */
export const meetingsIn = ({ meetings }: Together) => meetings.map((m) => `- ${meetingWords(m)}`);

/** Ways through that nobody is sure of. */
export const unsureIn = (planned: readonly Planned[]) =>
  planned.flatMap((p) => unsureOf(p).map((by) => `${p.member.name} goes ${by === "bump" ? "over the bump" : "through the trench"}, which is assumed, as nobody is sure it can: ask them, and give ${by}: false if not.`));

/** Where the times of the path tools come from. */
export function toolLine(planned: readonly Planned[]): string[] {
  const tools = [...new Set(planned.map((p) => p.member.tool))].filter((t) => t !== "myelin");
  if (tools.length === 0) return [];
  return [
    `Drives are taken ${tools.map((t) => `${Math.round((TIMES_AS_LONG[t] - 1) * 100)}% longer with ${TOOL_NAMES[t]}`).join(" and ")} than with Myelin. That is from Myelin's own bench: ten courses in simulation, each tool tuned. By course Choreo took 3% less to 9% more, and PathPlanner 3 to 19% more; one that isn't tuned takes longer. Ask how long their paths really take. They also plan their own line between waypoints, so have them check it against these times.`,
  ];
}

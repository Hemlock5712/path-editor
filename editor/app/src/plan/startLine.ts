// Where a robot may start: its bumpers over its alliance's starting line, and not touching a bump (the 2026 manual's G303).
// The scoring spots are well behind the line, so none of them is a place to start.

import type { FieldDoc, RobotSettings } from "../model/project.ts";
import { seasonOf } from "../season/current.ts";
import type { StartLine } from "../season/season.ts";
import { bumpsOf } from "../sim/bump.ts";
import { headingsOver } from "./bumpRule.ts";
import type { RouteStop } from "./cycles.ts";
import { partnerAt, type Partner } from "./partners.ts";
import type { Spot } from "./spots.ts";

/** How far short of the far edge we put our bumpers: 3 cm over the tape, 2 cm off the bump. */
const SHORT_OF_EDGE = 0.02;

/** Red's starting line. Null on a field with none. */
export const startLineOf = (field: Pick<FieldDoc, "lengthMeters" | "widthMeters">): StartLine | null => seasonOf(field)?.startLine ?? null;

/** The place on the line an auto starts nearest to, by name. */
export const startName = ({ path }: Pick<Partner, "path">, field: FieldDoc): string | undefined =>
  startLineOf(field)?.places.reduce((a, b) => (Math.abs(b.y - path[0]!.y) < Math.abs(a.y - path[0]!.y) ? b : a)).name;

type XY = readonly [number, number];

/** Whether two convex shapes touch. */
function touch(a: readonly XY[], b: readonly XY[]): boolean {
  for (const shape of [a, b]) {
    for (let i = 0; i < shape.length; i++) {
      const [p, q] = [shape[i]!, shape[(i + 1) % shape.length]!];
      const along = (c: XY) => c[0] * (q[1] - p[1]) - c[1] * (q[0] - p[0]);
      const [u, v] = [a.map(along), b.map(along)];
      if (Math.max(...u) < Math.min(...v) || Math.max(...v) < Math.min(...u)) return false;
    }
  }
  return true;
}

type Size = Pick<RobotSettings, "bumperLengthMeters" | "bumperWidthMeters">;

type Starter = Size & Pick<RobotSettings, "bump">;

/** Whether a robot may start a match at a spot. True on a field with no line. */
export function mayStartAt(s: Spot, robot: Size, field: FieldDoc): boolean {
  const line = startLineOf(field);
  if (!line) return true;
  const [c, d] = [Math.cos(s.heading), Math.sin(s.heading)];
  const [l, w] = [robot.bumperLengthMeters / 2, robot.bumperWidthMeters / 2];
  const corners = [[l, w], [-l, w], [-l, -w], [l, -w]].map(([u, v]): XY => [s.x + u! * c - v! * d, s.y + u! * d + v! * c]);
  const xs = corners.map((p) => p[0]);
  if (Math.max(...xs) < line.from || Math.min(...xs) > line.to) return false;
  return !bumpsOf(field).some((b) => touch(corners, [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]): XY => [b.x + i! * b.halfLengthMeters, b.y + j! * b.halfWidthMeters])));
}

/** Places for our robot to start, facing the middle of the field; before a bump it has to take corner first, turned for it. */
export function startsOnLine(robot: Starter, field: FieldDoc): Spot[] {
  const line = startLineOf(field);
  if (!line) return [];
  const intake = robot.bump?.cornerFirst;
  return line.places.flatMap(({ name, y, atBump }) =>
    (intake && atBump ? headingsOver(intake, 1) : [0]).map((heading): Spot => {
      const ahead = (Math.abs(Math.cos(heading)) * robot.bumperLengthMeters + Math.abs(Math.sin(heading)) * robot.bumperWidthMeters) / 2;
      return { name, kind: "point", x: Math.round((line.to - SHORT_OF_EDGE - ahead) * 1000) / 1000, y, heading };
    }),
  );
}

/** An auto's first stop: anywhere on the line, for no time. Undefined on a field with no line: it starts at a score. */
export function lineStop(robot: Starter, field: FieldDoc): RouteStop | undefined {
  const starts = startsOnLine(robot, field);
  return starts.length > 0 ? starts.map((spot) => ({ spot, seconds: 0 })) : undefined;
}

/** Whether a partner starts where a robot at `s` would be, or may. */
function taken(s: Spot, robot: Size, partner: Partner): boolean {
  const at = partnerAt(partner, 0);
  const [dx, dy] = [at.x - s.x, at.y - s.y];
  const [c, d] = [Math.cos(s.heading), Math.sin(s.heading)];
  const out = (along: number, half: number) => Math.max(0, Math.abs(along) - half);
  return Math.hypot(out(dx * c + dy * d, robot.bumperLengthMeters / 2), out(dy * c - dx * d, robot.bumperWidthMeters / 2)) < Math.hypot(partner.lengthMeters, partner.widthMeters) / 2 + at.off;
}

/** The places on the line no partner starts at; all of them where there is none. Empty on a field with no line. */
export function freeStarts(robot: Starter, field: FieldDoc, partners: readonly Partner[]): Spot[] {
  const all = startsOnLine(robot, field);
  const free = all.filter((s) => !partners.some((p) => taken(s, robot, p)));
  return free.length > 0 ? free : all;
}

/** The stops of a route that starts where a robot may: as they are, when one of the first is such a place, or from the line. */
export function fromLine(stops: readonly RouteStop[], starts: readonly Spot[], robot: Size, field: FieldDoc): readonly RouteStop[] {
  const legal = stops[0]!.filter((c) => mayStartAt(c.spot, robot, field));
  if (legal.length > 0 || starts.length === 0) return [legal.length > 0 ? legal : stops[0]!, ...stops.slice(1)];
  return [starts.map((spot) => ({ spot, seconds: 0 })), ...stops];
}

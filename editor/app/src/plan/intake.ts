// A robot that is longer with its intake out. It is planned with it out all the way, as most put it out as the match starts
// and leave it there. Only on the starting line is it in: a robot has to start inside its bumpers.

import type { FootprintExtension } from "../../../core/src/index.ts";
import type { RobotSettings } from "../model/project.ts";
import { SIDES, type Side } from "./bumpRule.ts";

export interface IntakeOut {
  readonly side: Side;
  /** How much further than the bumpers it reaches. */
  readonly meters: number;
}

/** What its outline is called while planning. It is never in a saved path. */
export const INTAKE_OUT = "intake out";

type Robot = Pick<RobotSettings, "bumperLengthMeters" | "bumperWidthMeters" | "intakeOut">;

/** Past the bumpers on each side. */
export function pastBumpers({ intakeOut }: Pick<RobotSettings, "intakeOut">): FootprintExtension {
  const on = (side: Side) => (intakeOut?.side === side ? intakeOut.meters : 0);
  return { name: INTAKE_OUT, frontMeters: on("front"), backMeters: on("back"), leftMeters: on("left"), rightMeters: on("right"), retractSeconds: 0 };
}

/** From its centre to each side, with the intake out. */
export function reachOf(robot: Robot): FootprintExtension {
  const past = pastBumpers(robot);
  const [l, w] = [robot.bumperLengthMeters / 2, robot.bumperWidthMeters / 2];
  return { ...past, frontMeters: l + past.frontMeters, backMeters: l + past.backMeters, leftMeters: w + past.leftMeters, rightMeters: w + past.rightMeters };
}

type Posed = { readonly x: number; readonly y: number; readonly heading: number };
const turned = (s: Posed, side: Side) => s.heading + (SIDES.indexOf(side) * Math.PI) / 2;

/** The middle of a gap, moved so that the whole robot is in the middle of it, not only its bumpers. */
export function centred<S extends Posed>(way: S, { intakeOut }: Pick<RobotSettings, "intakeOut">): S {
  if (!intakeOut) return way;
  const [to, half] = [turned(way, intakeOut.side), intakeOut.meters / 2];
  return { ...way, x: way.x - half * Math.cos(to), y: way.y - half * Math.sin(to) };
}

const STEP = 0.01;

/** A spot, or as far back from it as the intake needs to have room there: spots are for a robot's bumpers. */
export function backedOff<S extends Posed>(spot: S, { intakeOut }: Pick<RobotSettings, "intakeOut">, room: (s: S) => boolean): S {
  if (!intakeOut || room(spot)) return spot;
  const way = turned(spot, intakeOut.side);
  for (let back = STEP; back < intakeOut.meters + STEP; back += STEP) {
    const s = { ...spot, x: Math.round((spot.x - back * Math.cos(way)) * 1000) / 1000, y: Math.round((spot.y - back * Math.sin(way)) * 1000) / 1000 };
    if (room(s)) return s;
  }
  return spot;
}

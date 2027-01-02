// How a robot has to take the bumps, where its team says so. Some bottom out and get stuck unless a corner goes over first
// with the intake behind: then the whole robot is turned 45° from before its first wheel is on the ramp until its last is off.
// The path may cross the bump any way it likes; the rule is about which way the robot faces.

import type { RobotSettings } from "../model/project.ts";
import { bumpsOf } from "../sim/bump.ts";

export const SIDES = ["front", "left", "back", "right"] as const;
export type Side = (typeof SIDES)[number];

export interface BumpRule {
  /** It goes over turned 45°, a corner first, with its intake behind: the side the intake is on. Left out: any way round. */
  readonly cornerFirst?: Side | undefined;
  /** Never planned faster over a bump, m/s. */
  readonly maxMetersPerSecond?: number | undefined;
}

type Robot = Pick<RobotSettings, "config" | "bump">;
type Field = Parameters<typeof bumpsOf>[0];
type Posed = { readonly x: ArrayLike<number>; readonly y: ArrayLike<number>; readonly heading: ArrayLike<number> };

/** Turned by the time the first wheel is this far from the ramp, metres. */
const LEAD = 0.05;
/** How far off 45° the plan may be, and the simulated robot following it, radians. */
const PLAN_OFF = (1 * Math.PI) / 180;
const DRIVEN_OFF = (3 * Math.PI) / 180;

/** A robot that has to set up for the bump takes the trench unless the bump saves more than this at each crossing, seconds. */
export const NEAR_TIE_SECONDS = 0.1;
/** The same for one whose team says it fits. The bump's times rest on a guessed spring, and it mostly saves 0.2 to 0.3 s; 5712 took the trench 114 times of 124. */
export const FITS_SECONDS = 0.4;

export const wrap = (r: number) => Math.atan2(Math.sin(r), Math.cos(r));

/** The two headings that take a bump corner first with the intake behind, driving towards +x (1) or -x (-1), radians. */
export function headingsOver(intake: Side, way: number): readonly [number, number] {
  const behind = way > 0 ? Math.PI : 0;
  const side = (SIDES.indexOf(intake) * Math.PI) / 2;
  return [wrap(behind + Math.PI / 4 - side), wrap(behind - Math.PI / 4 - side)];
}

/** A stretch with a wheel on a bump, or nearly: the first and last sample, and which way along x it goes over. */
export interface OnBump {
  readonly from: number;
  readonly to: number;
  readonly way: number;
}

export function onBumps({ x, y }: Pick<Posed, "x" | "y">, robot: Robot, field: Field, lead = LEAD): OnBump[] {
  const reach = robot.config.moduleRadiusMeters + lead;
  const bumps = bumpsOf(field);
  const on = (i: number) => bumps.find((b) => Math.abs(x[i]! - b.x) < b.halfLengthMeters + reach && Math.abs(y[i]! - b.y) < b.halfWidthMeters + reach);
  const out: OnBump[] = [];
  for (let i = 0; i < x.length; i++) {
    const b = on(i);
    if (!b) continue;
    const from = i;
    while (i + 1 < x.length && on(i + 1) === b) i++;
    out.push({ from, to: i, way: Math.sign(x[i]! - x[from]!) || 1 });
  }
  return out;
}

/** Whether it faces as it has to wherever a wheel is on a bump. `driven`: the simulated robot, which lags its plan a little. */
export function keepsRule(run: Posed, robot: Robot, field: Field, driven = false): boolean {
  const intake = robot.bump?.cornerFirst;
  if (!intake) return true;
  const off = driven ? DRIVEN_OFF : PLAN_OFF;
  return onBumps(run, robot, field, 0).every(({ from, to, way }) =>
    headingsOver(intake, way).some((h) => {
      for (let i = from; i <= to; i++) if (Math.abs(wrap(run.heading[i]! - h)) > off) return false;
      return true;
    }),
  );
}

/** Seconds a drive counts as longer when one is picked, so that a near tie goes to the trench. */
export function counted(crosses: readonly string[], { robot, fitsTrench }: { readonly robot: Pick<RobotSettings, "bump">; readonly fitsTrench?: boolean | undefined }): number {
  const each = fitsTrench ? FITS_SECONDS : robot.bump?.cornerFirst ? NEAR_TIE_SECONDS : 0;
  return each && each * crosses.filter((c) => c === "bump").length;
}

/** The rule in words, or nothing. */
export const ruleInWords = (b: BumpRule | undefined) =>
  [...(b?.cornerFirst ? [`over the bump turned 45°, corner first, with its intake (${b.cornerFirst}) behind`] : []), ...(b?.maxMetersPerSecond ? [`at most ${b.maxMetersPerSecond} m/s over the bump`] : [])].join(", ");

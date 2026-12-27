// Which gearing is quickest: the same route driven with each ratio a module is sold with, on a full and a tired battery.

import { driveAccelMetersPerSecondSquared, tractionMetersPerSecondSquared, type RobotConfig } from "../../../core/src/index.ts";
import type { RobotSettings } from "../model/project.ts";
import { runSpeeds } from "../run3d/run.ts";
import { driveWith, findAuto, findTour, type Route, type Setup } from "./cycles.ts";
import { moduleById, type Gear } from "./modules.ts";
import { robotFrom } from "./robot.ts";
import type { Spot } from "./spots.ts";

/** Ohms: WPILib's battery (BatterySim's default) drops 0.02 V for every amp drawn. */
const TIRED_OHMS = 0.02;

/**
 * The robot on a battery that sags. Where volts are what limits a motor its duty is full, so the battery gives what all of
 * them draw, and its resistance adds to theirs: a motor with less stall torque and the same free speed.
 */
export function tired(robot: RobotSettings): RobotSettings {
  const m = robot.config.driveMotor;
  const stallCurrentAmps = m.nominalVolts / (m.nominalVolts / m.stallCurrentAmps + robot.config.driveMotorCount * TIRED_OHMS);
  return { ...robot, config: { ...robot.config, driveMotor: { ...m, stallCurrentAmps, stallTorqueNewtonMeters: (m.stallTorqueNewtonMeters * stallCurrentAmps) / m.stallCurrentAmps } } };
}

/** The most it speeds up by, m/s², and the speed it can still do that at: past it the motors, not the tyres, are the limit. */
export function acceleration(r: RobotConfig): { readonly most: number; readonly upTo: number } {
  const most = Math.min(tractionMetersPerSecondSquared(r), driveAccelMetersPerSecondSquared(r, 0));
  let upTo = 0;
  while (upTo < r.maxWheelMetersPerSecond && driveAccelMetersPerSecondSquared(r, upTo + 0.01) >= most - 1e-9) upTo += 0.01;
  return { most, upTo: Math.min(upTo, r.maxWheelMetersPerSecond) };
}

/** What one battery came to. */
export interface GearRun {
  /** Driving and stopped. */
  readonly seconds: number;
  readonly driveSeconds: number;
  /** The most it reached, m/s. */
  readonly topSpeed: number;
  /** Time spent within 5 % of the most this gearing allows. */
  readonly cruiseSeconds: number;
  readonly acceleration: ReturnType<typeof acceleration>;
}

export interface GearResult extends Gear {
  /** The most this gearing allows, m/s: the share of its free speed the robot plans to. */
  readonly allowed: number;
  readonly full: GearRun;
  readonly tired: GearRun;
  /** The full battery's, to play. */
  readonly route: Route;
}

export interface Gearing {
  /** Quickest on a full battery first. */
  readonly gears: readonly GearResult[];
  readonly failed: readonly string[];
}

/** What each gear is driven on: one trip to every pickup (the quickest cycle alone is a short one, where no gear matters), or the best auto. */
export type GearOn = "pickups" | "auto";

/** Times nearer than this a trip are the same: how the paths and bump speeds fall out moves them as much. */
export const SAME_SECONDS = 0.05;

function sum(robot: RobotSettings, route: Route): GearRun {
  const allowed = robot.config.maxWheelMetersPerSecond;
  let [topSpeed, cruiseSeconds] = [0, 0];
  for (const { run } of route.legs) {
    runSpeeds(run).forEach((v, i) => {
      if (run.t[i]! > run.arriveSeconds) return;
      topSpeed = Math.max(topSpeed, v);
      if (i > 0 && v >= 0.95 * allowed) cruiseSeconds += run.t[i]! - run.t[i - 1]!;
    });
  }
  return { seconds: route.seconds, driveSeconds: route.driveSeconds, topSpeed, cruiseSeconds, acceleration: acceleration(robot.config) };
}

/** The robot with a gear in. */
export const geared = (robot: RobotSettings, g: Gear) => robotFrom({ driveGearRatio: g.ratio, wheelDiameterInches: g.wheelInches }, robot);

const wheelInches = (r: RobotSettings) => (r.config.wheelRadiusMeters * 2) / 0.0254;

/** Whether a robot has this gearing. */
export const hasGear = (r: RobotSettings, g: Gear) => Math.abs(r.config.driveGearRatio - g.ratio) < 0.01 && Math.abs(wheelInches(r) - g.wheelInches) < 0.02;

/** The gears to compare: the module's, or for "own" the ratios typed, on the robot's wheels; and what the project's robot has now. */
export function gearsOf(module: string, ratios: readonly number[], robot: RobotSettings, project: RobotSettings | null): readonly Gear[] {
  const gears: readonly Gear[] = moduleById(module)?.gears ?? [...new Set(ratios)].map((ratio) => ({ name: "", ratio, wheelInches: wheelInches(robot) }));
  if (gears.length === 0) throw new Error("Type at least one gear ratio to compare");
  if (!project || gears.some((g) => hasGear(project, g))) return gears;
  return [...gears, { name: "Yours now", ratio: Number(project.config.driveGearRatio.toFixed(3)), wheelInches: Number(wheelInches(project).toFixed(3)) }];
}

/**
 * How near a stop counts as there. The follower's own 2 cm is about how far a robot overshoots, so by that one gearing
 * could look 0.13 s slower than the next for a millimetre.
 */
const THERE_METERS = 0.05;

/** Leg by leg the quicker of the two: a full battery can drive what was planned for a tired one, and over a bump that is sometimes quicker. */
function quicker(a: Route, b: Route): Route {
  const legs = a.legs.map((l, i) => (b.legs[i]!.run.arriveSeconds < l.run.arriveSeconds ? b.legs[i]! : l));
  const driveSeconds = legs.reduce((sum, l) => sum + l.run.arriveSeconds, 0);
  return { stops: a.stops, legs, driveSeconds, seconds: a.seconds - a.driveSeconds + driveSeconds };
}

export function compareGears(gears: readonly Gear[], stops: Route["stops"], setup: Setup): Gearing {
  const robots = gears.map((g) => geared(setup.robot, g));
  const bySpeed = [...robots].sort((a, b) => a.config.maxWheelMetersPerSecond - b.config.maxWheelMetersPerSecond);
  const scouts = [...new Set([bySpeed[0]!, bySpeed[bySpeed.length >> 1]!, bySpeed.at(-1)!])];
  const routes = driveWith(robots, scouts, tired, stops, { ...setup, arriveWithinMeters: THERE_METERS });
  const out: GearResult[] = [];
  const failed: string[] = [];
  gears.forEach((g, i) => {
    const { full: alone, tired: low } = routes[i]!;
    const full = alone && low ? quicker(alone, low) : null;
    if (full && low) out.push({ ...g, allowed: robots[i]!.config.maxWheelMetersPerSecond, full: sum(robots[i]!, full), tired: sum(tired(robots[i]!), low), route: full });
    else failed.push(`${gearName(g)}: no way to drive it that keeps to the path`);
  });
  return { gears: out.sort((a, b) => a.full.seconds - b.full.seconds), failed };
}

export const gearName = ({ name, ratio }: Pick<Gear, "name" | "ratio">) => `${name ? `${name}, ` : ""}${ratio.toFixed(2)}:1`;

/** Which to pick, in words. `gears` quickest first, all driving this many trips. */
export function verdict(gears: readonly Omit<GearResult, "route">[], trips: number): string {
  const [first] = gears;
  if (!first) return "";
  const over = `over ${trips} ${trips === 1 ? "trip" : "trips"}`;
  const near = SAME_SECONDS * trips + 1e-9;
  const same = gears.slice(1).filter((g) => g.full.seconds - first.full.seconds <= near);
  const lowest = gears.reduce((a, b) => (b.tired.seconds < a.tired.seconds ? b : a));
  const lost = first.tired.seconds - lowest.tired.seconds;
  if (gears.length === 1) return `${gearName(first)} takes ${first.full.seconds.toFixed(2)} s ${over}, ${first.tired.seconds.toFixed(2)} s on a tired battery.`;
  const low = lost > near ? `On a tired battery ${gearName(lowest)} is quicker, by ${lost.toFixed(2)} s.` : "It holds up on a tired battery too.";
  const short = gears.every((g) => g.full.topSpeed < 0.8 * g.allowed);
  if (same.length === gears.length - 1) return `All of these are too close to call: within ${(gears.at(-1)!.full.seconds - first.full.seconds).toFixed(2)} s ${over}.${short ? ` These runs are too short for gearing to matter: the robot only reaches ${first.full.topSpeed.toFixed(1)} m/s. Try pickups further away.` : ""}${lost > near ? ` ${low}` : ""}`;
  const names = same.map(gearName);
  const list = names.length < 2 ? names.join("") : `${names.slice(0, -1).join("; ")} and ${names.at(-1)}`;
  const slowest = gears.at(-1)!;
  return `${gearName(first)} is quickest${same.length > 0 ? `, with ${list} too close to call` : ""}. It saves ${(slowest.full.seconds - first.full.seconds).toFixed(2)} s ${over} against ${gearName(slowest)}. ${low}`;
}

/** What the comparison rests on. */
export const GEARING_ASSUMES = "A full battery is a steady 12 V, as in every time here. A tired one drops 0.02 V for each amp the drive draws, as WPILib's battery model does: a guess at yours, with no brownouts.";

/** The route for the middle of the gears, then every gear on it. */
export function findGearing(q: {
  readonly gears: readonly Gear[];
  readonly on: GearOn;
  readonly score: readonly Spot[];
  readonly pickup: readonly Spot[];
  readonly seconds: { readonly score: number; readonly pickup: number };
  readonly limit: number;
  readonly once: boolean;
}, setup: Setup): Gearing {
  const middle = [...q.gears].sort((a, b) => a.wheelInches / a.ratio - b.wheelInches / b.ratio)[q.gears.length >> 1]!;
  const mine = { ...setup, robot: geared(setup.robot, middle) };
  let route: Route | null | undefined;
  let failed: readonly string[];
  if (q.on === "auto") {
    const auto = findAuto(q.score, q.pickup, q.seconds, q.limit, mine, q.once);
    [route, failed] = [auto.routes[0], auto.failed];
  } else ({ route, failed } = findTour(q.score, q.pickup, q.seconds, mine));
  if (!route) return { gears: [], failed };
  const compared = compareGears(q.gears, route.stops, setup);
  return { gears: compared.gears, failed: [...new Set([...failed, ...compared.failed])] };
}

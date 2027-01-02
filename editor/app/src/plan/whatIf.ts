// A what-if: anything about the robot, the field or the job changed from what the user has, and nothing else. Claude and the
// Plan page make them; compare.ts runs several together.

import { MOTOR_NAMES, type MotorName } from "../model/motors.ts";
import type { FieldDoc, RobotSettings } from "../model/project.ts";
import type { Setup } from "./cycles.ts";
import { gapsOf, type Gap } from "./field.ts";
import { tired } from "./gearing.ts";
import { moduleById } from "./modules.ts";
import { SIDES, type Side } from "./bumpRule.ts";
import { ANSWERS, robotFrom, type RobotAnswers } from "./robot.ts";

/** Somewhere a robot is parked: a gap or a spot by name, or a place, metres. */
export type Parked = string | { readonly x: number; readonly y: number };

export interface WhatIf {
  readonly name: string;
  /** What is different about the robot. */
  readonly robot: RobotAnswers;
  /** On a battery that sags (gearing.ts). */
  readonly tired: boolean;
  /** Where another robot, the size of the user's own, is parked. */
  readonly blocked: readonly Parked[];
  /** The only spots used, by name; left out: those the rest use. */
  readonly score?: readonly string[] | undefined;
  readonly pickup?: readonly string[] | undefined;
  readonly scoreSeconds?: number | undefined;
  readonly pickupSeconds?: number | undefined;
  /** Fuel it holds. */
  readonly hopper?: number | undefined;
  /** Held to this all the way, such as for a careful driver. */
  readonly maxMetersPerSecond?: number | undefined;
  readonly maxMetersPerSecondSquared?: number | undefined;
}

export const NOTHING_CHANGED: WhatIf = { name: "As it is", robot: {}, tired: false, blocked: [] };

/** Run together at most: the module with the most ratios has this many. */
export const MOST_WHAT_IFS = 12;

/** A what-if for each ratio a swerve module is sold with. */
export const gearWhatIfs = (module: string): WhatIf[] =>
  (moduleById(module)?.gears ?? []).map((g) => ({ ...NOTHING_CHANGED, name: `${g.name}, ${g.ratio.toFixed(2)}:1`, robot: { driveGearRatio: g.ratio, wheelDiameterInches: g.wheelInches } }));

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const within = (v: unknown, lo: number, hi: number) => (typeof v === "number" && v >= lo && v <= hi ? v : undefined);
const names = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is string => typeof n === "string").slice(0, 40) : undefined);

/** The robot's answers from a file or the other side, without what isn't right. */
export function readAnswers(v: unknown): RobotAnswers {
  const a = isObject(v) ? v : {};
  return {
    ...(MOTOR_NAMES.includes(a.motor as MotorName) ? { motor: a.motor as MotorName } : {}),
    ...(typeof a.bumpCornerFirst === "boolean" ? { bumpCornerFirst: a.bumpCornerFirst } : {}),
    ...(typeof a.fitsTrench === "boolean" ? { fitsTrench: a.fitsTrench } : {}),
    ...(SIDES.includes(a.intakeSide as Side) ? { intakeSide: a.intakeSide as Side } : {}),
    ...Object.fromEntries(ANSWERS.flatMap((k) => (typeof a[k] === "number" && ((a[k] as number) > 0 || (k === "intakeOutInches" && a[k] === 0)) ? [[k, a[k]]] : []))),
  };
}

export function readWhatIfs(v: unknown): readonly WhatIf[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isObject).slice(0, MOST_WHAT_IFS).map((w, i): WhatIf => {
    const some = {
      score: names(w.score), pickup: names(w.pickup),
      scoreSeconds: within(w.scoreSeconds, 0, 30), pickupSeconds: within(w.pickupSeconds, 0, 30), hopper: within(w.hopper, 1, 500),
      maxMetersPerSecond: within(w.maxMetersPerSecond, 0.1, 20), maxMetersPerSecondSquared: within(w.maxMetersPerSecondSquared, 0.1, 50),
    };
    return {
      name: typeof w.name === "string" && w.name.trim() ? w.name.trim().slice(0, 60) : `What if ${i + 1}`,
      robot: readAnswers(w.robot),
      tired: w.tired === true,
      blocked: (Array.isArray(w.blocked) ? w.blocked : []).filter((b): b is Parked => typeof b === "string" || (isObject(b) && [b.x, b.y].every(Number.isFinite))).slice(0, 8),
      ...Object.fromEntries(Object.entries(some).filter(([, x]) => x !== undefined)),
    };
  });
}

/** The gaps a robot can be parked in, on the side the paths are drawn. */
export const blockable = (field: FieldDoc): Gap[] => gapsOf(field, 3).filter((g) => g.x < 0);

/** What each is parked in or at. Throws on a name that isn't there, with those that are. */
function parkedAt(blocked: readonly Parked[], field: FieldDoc, spots: readonly { readonly name: string; readonly x: number; readonly y: number }[]) {
  const gaps = gapsOf(field, 3);
  return blocked.map((b) => {
    if (typeof b !== "string") return { name: `${b.x.toFixed(1)}, ${b.y.toFixed(1)}`, ...b };
    const found = [...gaps, ...spots].find((g) => g.name.toLowerCase() === b.trim().toLowerCase());
    if (!found) throw new Error(`There is nowhere called "${b}" to park a robot. There are: ${[...blockable(field), ...spots].map((g) => `"${g.name}"`).join(", ")}, or give x and y`);
    return found;
  });
}

/** The start of a parked robot's name among the field's obstacles. */
export const PARKED = "robot parked at";

/** What a what-if is planned with. The parked robots are the size of the user's robot as it is, whatever the what-if's is. */
export function setupOf(w: WhatIf, base: Setup, spots: Parameters<typeof parkedAt>[2]): Setup {
  const robot: RobotSettings = robotFrom(w.robot, base.robot);
  const [l, h] = [base.robot.bumperLengthMeters / 2, base.robot.bumperWidthMeters / 2];
  const parked = parkedAt(w.blocked, base.field, spots).map(({ name, x, y }) => ({ name: `${PARKED} ${name}`, polygon: [[x - l, y - h], [x + l, y - h], [x + l, y + h], [x - l, y + h]] as const }));
  return {
    ...base,
    robot: w.tired ? tired(robot) : robot,
    field: parked.length > 0 ? { ...base.field, obstacles: [...base.field.obstacles, ...parked] } : base.field,
    fitsTrench: w.robot.fitsTrench ?? base.fitsTrench,
    defaults: {
      ...base.defaults,
      maxMetersPerSecond: Math.min(base.defaults.maxMetersPerSecond, w.maxMetersPerSecond ?? Infinity),
      maxMetersPerSecondSquared: Math.min(base.defaults.maxMetersPerSecondSquared, w.maxMetersPerSecondSquared ?? Infinity),
    },
  };
}

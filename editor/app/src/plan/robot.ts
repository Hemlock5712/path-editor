// A robot from a few answers, for a team with no robot project yet. What isn't answered stays the editor's default.

import { ruleInWords, type BumpRule, type Side } from "./bumpRule.ts";
import { motorKey, motorNamed, MOTORS, type MotorName } from "../model/motors.ts";
import { DEFAULT_ROBOT_SETTINGS, withTopSpeed, type RobotSettings } from "../model/project.ts";

export interface RobotAnswers {
  readonly lengthInches?: number | undefined;
  readonly widthInches?: number | undefined;
  readonly weightPounds?: number | undefined;
  readonly driveGearRatio?: number | undefined;
  readonly wheelDiameterInches?: number | undefined;
  readonly statorCurrentAmps?: number | undefined;
  readonly motor?: MotorName | undefined;
  /** Not in robot.json: only whether it fits the trench hangs on it. */
  readonly heightInches?: number | undefined;
  /** It has to go over the bump turned 45°, a corner first, with its intake behind (bumpRule.ts). Nor are these in robot.json. */
  readonly bumpCornerFirst?: boolean | undefined;
  /** Left out: the front, as the field's pickup spots are faced. */
  readonly intakeSide?: Side | undefined;
  readonly bumpMetersPerSecond?: number | undefined;
}

/** Those that are numbers. */
export const ANSWERS = ["lengthInches", "widthInches", "heightInches", "weightPounds", "driveGearRatio", "wheelDiameterInches", "statorCurrentAmps", "bumpMetersPerSecond"] as const;

/** The rule for the bumps with the answers in: what isn't answered stays as it is. */
function bumpRuleFrom({ bumpCornerFirst, intakeSide, bumpMetersPerSecond }: RobotAnswers, base: BumpRule | undefined): BumpRule | undefined {
  const cornerFirst = (bumpCornerFirst ?? base?.cornerFirst !== undefined) ? (intakeSide ?? base?.cornerFirst ?? "front") : undefined;
  const maxMetersPerSecond = bumpMetersPerSecond ?? base?.maxMetersPerSecond;
  return cornerFirst || maxMetersPerSecond ? { cornerFirst, maxMetersPerSecond } : undefined;
}

const IN = 0.0254;
const LB = 0.45359237;

/** `base` with the answers in. The spin inertia and the wheels' distance from the centre follow the size and weight. */
export function robotFrom(answers: RobotAnswers, base: RobotSettings = DEFAULT_ROBOT_SETTINGS): RobotSettings {
  const c = base.config;
  const length = answers.lengthInches === undefined ? base.bumperLengthMeters : answers.lengthInches * IN;
  const width = answers.widthInches !== undefined ? answers.widthInches * IN : answers.lengthInches !== undefined ? length : base.bumperWidthMeters;
  const mass = answers.weightPounds === undefined ? c.massKg : answers.weightPounds * LB;
  const across = Math.hypot(length, width) / Math.hypot(base.bumperLengthMeters, base.bumperWidthMeters);
  const { bump: _, ...rest } = base;
  const bump = bumpRuleFrom(answers, base.bump);
  const changed: RobotSettings = {
    ...rest,
    ...(bump && { bump }),
    bumperLengthMeters: length,
    bumperWidthMeters: width,
    config: {
      ...c,
      massKg: mass,
      momentOfInertiaKgM2: c.momentOfInertiaKgM2 * (mass / c.massKg) * across * across,
      moduleRadiusMeters: c.moduleRadiusMeters * across,
      driveGearRatio: answers.driveGearRatio ?? c.driveGearRatio,
      wheelRadiusMeters: answers.wheelDiameterInches === undefined ? c.wheelRadiusMeters : (answers.wheelDiameterInches * IN) / 2,
      statorCurrentLimitAmps: answers.statorCurrentAmps ?? c.statorCurrentLimitAmps,
      driveMotor: (answers.motor && motorNamed(answers.motor)) ?? c.driveMotor,
    },
  };
  // a measured top speed was for the old motor, gearing and wheels
  const regeared = answers.motor !== undefined || answers.driveGearRatio !== undefined || answers.wheelDiameterInches !== undefined;
  return withTopSpeed(regeared ? { ...changed, speedAt12VoltsMetersPerSecond: Number.NaN } : changed);
}

/** The numbers a plan rests on, in words. */
export function robotInWords(r: RobotSettings): string {
  const size = `${(r.bumperLengthMeters / IN).toFixed(1)} x ${(r.bumperWidthMeters / IN).toFixed(1)} in with bumpers`;
  const c = r.config;
  const motor = MOTORS.find((m) => m.value === motorKey(c.driveMotor))?.label ?? "its own motors";
  return `${size}, ${(c.massKg / LB).toFixed(0)} lb, ${motor}, ${c.driveGearRatio.toFixed(2)}:1 on ${((2 * c.wheelRadiusMeters) / IN).toFixed(2)} in wheels, ${c.statorCurrentLimitAmps.toFixed(0)} A stator, top speed ${c.maxWheelMetersPerSecond.toFixed(1)} m/s${r.bump ? `, ${ruleInWords(r.bump)}` : ""}`;
}

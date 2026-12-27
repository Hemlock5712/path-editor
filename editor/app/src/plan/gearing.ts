// What a drivetrain can do: its acceleration, and the same on a tired battery.

import { driveAccelMetersPerSecondSquared, tractionMetersPerSecondSquared, type RobotConfig } from "../../../core/src/index.ts";
import type { RobotSettings } from "../model/project.ts";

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

/** Times nearer than this a trip are the same: how the paths and bump speeds fall out moves them as much. */
export const SAME_SECONDS = 0.05;

/** What a time on each battery rests on. */
export const BATTERY_ASSUMES = "A full battery is a steady 12 V. A tired one drops 0.02 V for each amp the drive draws, as WPILib's battery model does: a guess at yours, with no brownouts.";

// The drive motors to choose from: the X60 with FOC from CTRE's dyno, the rest as WPILib's DCMotor has them.

import { KRAKEN_X60_FOC, type Motor } from "../../../core/src/index.ts";

export interface DriveMotor {
  readonly value: string;
  readonly label: string;
  readonly motor: Motor;
}

const motor = (stallTorqueNewtonMeters: number, stallCurrentAmps: number, rpm: number): Motor => ({ nominalVolts: 12, stallTorqueNewtonMeters, stallCurrentAmps, freeSpeedRadPerSec: (rpm * 2 * Math.PI) / 60 });

export const MOTORS = [
  { value: "krakenX60Foc", label: "Kraken X60 (FOC)", motor: KRAKEN_X60_FOC },
  { value: "krakenX60", label: "Kraken X60", motor: motor(7.09, 366, 6000) },
  { value: "krakenX44Foc", label: "Kraken X44 (FOC)", motor: motor(5.01, 329, 7368) },
  { value: "falcon500Foc", label: "Falcon 500 (FOC)", motor: motor(5.84, 304, 6080) },
  { value: "neoVortex", label: "NEO Vortex", motor: motor(3.6, 211, 6784) },
  { value: "neo", label: "NEO", motor: motor(2.6, 105, 5676) },
] as const satisfies readonly DriveMotor[];

export type MotorName = (typeof MOTORS)[number]["value"];
export const MOTOR_NAMES = MOTORS.map((m) => m.value) as unknown as readonly [MotorName, ...MotorName[]];

export const motorNamed = (name: string): Motor | undefined => MOTORS.find((m) => m.value === name)?.motor;

export function motorKey(m: Motor): MotorName | "custom" {
  const close = (a: number, b: number) => Math.abs(a - b) < 1e-3 * Math.max(1, Math.abs(b));
  const found = MOTORS.find(
    (x) => close(x.motor.stallTorqueNewtonMeters, m.stallTorqueNewtonMeters) && close(x.motor.stallCurrentAmps, m.stallCurrentAmps) && close(x.motor.freeSpeedRadPerSec, m.freeSpeedRadPerSec),
  );
  return found?.value ?? "custom";
}

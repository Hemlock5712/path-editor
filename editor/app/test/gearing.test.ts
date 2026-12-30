// Gearing: the sellers' tables, the tired battery, and that more gear is never a surprise on a straight run.

import { describe, expect, it } from "vitest";
import { driveAccelMetersPerSecondSquared } from "../../core/src/index.ts";
import { DEFAULT_FIELD, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS } from "../src/model/project.ts";
import { readBoard } from "../src/plan/board.ts";
import { casesOf, compare } from "../src/plan/compare.ts";
import { acceleration, tired } from "../src/plan/gearing.ts";
import { MODULES, moduleById, type Gear } from "../src/plan/modules.ts";
import { FIELD_SPOTS } from "../src/model/fieldPoints.ts";
import { gearWhatIfs } from "../src/plan/whatIf.ts";

const feetPerSecond = (g: Gear, rpm: number) => ((rpm / 60 / g.ratio) * Math.PI * g.wheelInches) / 12;
const gear = (id: string, name: string) => moduleById(id)!.gears.find((g) => g.name === name)!;

describe("gearing", () => {
  it("has the sellers' ratios: they give the free speeds and teeth published beside them", () => {
    // AndyMark's MK5n table, at a Kraken's 6000 rpm
    for (const [name, speed] of [["R1", 14.9], ["R2", 17.4], ["R3", 19.9]] as const) expect(feetPerSecond(gear("mk5n", name), 6000)).toBeCloseTo(speed, 1);
    for (const [name, pinion] of [["R1", 12], ["R2", 14], ["R3", 16]] as const) expect((54 / pinion) * (25 / 32) * 2).toBeCloseTo(gear("mk5n", name).ratio, 1);
    // WCP's X2 table: the slowest and the fastest
    expect(feetPerSecond(gear("x2", "X1 10t"), 6000)).toBeCloseTo(13.65, 1);
    expect(feetPerSecond(gear("x2", "X4 12t"), 6000)).toBeCloseTo(22.16, 1);
    for (const m of MODULES) {
      expect(m.gears.map((g) => g.ratio)).toEqual([...m.gears.map((g) => g.ratio)].sort((a, b) => b - a));
      expect(new Set(m.gears.map((g) => g.name)).size).toBe(m.gears.length);
    }
  });

  it("sags as WPILib's battery does, and only where volts are the limit", () => {
    const low = tired(DEFAULT_ROBOT_SETTINGS).config;
    const full = DEFAULT_ROBOT_SETTINGS.config;
    const { driveMotor: m } = full;
    const v = 3.5;
    const motor = (v / full.wheelRadiusMeters) * full.driveGearRatio;
    // the current at which 12 V less 0.02 ohm times four motors' worth is what the motor needs
    let amps = 0;
    for (let i = 0; i < 200; i++) amps += 0.2 * ((12 - 0.02 * 4 * amps - (motor / m.freeSpeedRadPerSec) * 12) / (12 / m.stallCurrentAmps) - amps);
    const force = (4 * (m.stallTorqueNewtonMeters / m.stallCurrentAmps) * amps * full.driveGearRatio) / full.wheelRadiusMeters;
    expect(driveAccelMetersPerSecondSquared(low, v)).toBeCloseTo(force / full.massKg, 3);
    expect(acceleration(low).most).toBeCloseTo(acceleration(full).most, 6);
    expect(acceleration(low).upTo).toBeLessThan(acceleration(full).upTo);
  });

  it("is quicker with a faster gear on a long straight run, and never quicker on a tired battery", () => {
    const spot = (name: string) => FIELD_SPOTS.filter((s) => s.name === name);
    const setup = { robot: DEFAULT_ROBOT_SETTINGS, field: DEFAULT_FIELD, defaults: DEFAULT_SETTINGS.pathDefaults, sim: DEFAULT_SETTINGS.simPreview };
    const run = (module: string, pickup: string, low = false) =>
      compare(casesOf(gearWhatIfs(module), false, setup, { all: FIELD_SPOTS, score: spot("upper shot"), pickup: spot(pickup) }, { score: 1, pickup: 1 }, low), { kind: "pickups" }).comparison;
    const [full, low] = [run("mk4i", "outpost"), run("mk4i", "outpost", true)];
    const names = moduleById("mk4i")!.gears.map((g) => `${g.name}, ${g.ratio.toFixed(2)}:1`);
    expect(full.columns.map((c) => c.name)).toEqual(names);
    // slowest gear first in the maker's table
    expect(full.columns.at(-1)!.total!).toBeLessThan(full.columns[0]!.total! - 0.1);
    expect(full.columns.at(-1)!.allowed).toBeGreaterThan(full.columns[0]!.allowed + 0.5);
    full.columns.forEach((c, i) => expect(low.columns[i]!.total!).toBeGreaterThanOrEqual(c.total! - 0.05));
    expect(full.best).toMatch(/^Quickest: L3\+?, /);
    // from the upper shot to the depot nothing gets up to speed
    expect(run("mk5n", "depot").best).toMatch(/too close to call/i);
  }, 60_000);

  it("reads what Claude was told, and leaves out what isn't right", () => {
    expect(readBoard({ pickupSeconds: 2, scoreSeconds: "a", limitSeconds: 900, once: true, answers: { motor: "neo" } })).toMatchObject({ pickupSeconds: 2, scoreSeconds: 1.5, limitSeconds: 20, once: true, answers: { motor: "neo" } });
    expect(readBoard({ answers: { motor: "steam" } }).answers).toEqual({});
  });
});

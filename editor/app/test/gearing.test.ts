// Comparing gearing: the sellers' tables, the two batteries, and that more gear is never a surprise on a straight run.

import { describe, expect, it } from "vitest";
import { driveAccelMetersPerSecondSquared } from "../../core/src/index.ts";
import { DEFAULT_FIELD, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS } from "../src/model/project.ts";
import { DEFAULT_BOARD, readBoard } from "../src/plan/board.ts";
import { acceleration, compareGears, geared, gearsOf, tired, verdict } from "../src/plan/gearing.ts";
import { findTour } from "../src/plan/cycles.ts";
import { MODULES, moduleById, type Gear } from "../src/plan/modules.ts";
import { FIELD_SPOTS } from "../src/plan/spots.ts";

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

  it("compares a module's ratios, or the ones typed, with the project's own beside them", () => {
    const mine = geared(DEFAULT_ROBOT_SETTINGS, { name: "", ratio: 7.36, wheelInches: 4.33 });
    expect(gearsOf("mk5n", [], mine, null)).toHaveLength(3);
    expect(gearsOf("mk5n", [], mine, mine).at(-1)).toEqual({ name: "Yours now", ratio: 7.36, wheelInches: 4.33 });
    expect(gearsOf("own", [6, 6, 5], mine, null).map((g) => [g.ratio, Number(g.wheelInches.toFixed(2))])).toEqual([[6, 4.33], [5, 4.33]]);
    expect(gearsOf("mk4i", [], DEFAULT_ROBOT_SETTINGS, DEFAULT_ROBOT_SETTINGS)).toHaveLength(6); // it has 6.75 already
    expect(() => gearsOf("own", [], mine, null)).toThrow(/at least one/);
  });

  it("is quicker with a faster gear on a long straight run, and never quicker on a tired battery", () => {
    const spot = (name: string) => ({ spot: FIELD_SPOTS.find((s) => s.name === name)!, seconds: 1 });
    const setup = { robot: DEFAULT_ROBOT_SETTINGS, field: DEFAULT_FIELD, defaults: DEFAULT_SETTINGS.pathDefaults, sim: DEFAULT_SETTINGS.simPreview };
    const { gears, failed } = compareGears(moduleById("mk4i")!.gears, [spot("lower shot"), spot("outpost"), spot("lower shot")], setup);
    expect(failed).toEqual([]);
    expect(gears.map((g) => g.name)).toEqual(["L3+", "L2+", "L3", "L2", "L1+", "L1"]);
    for (const g of gears) {
      expect(g.tired.seconds).toBeGreaterThanOrEqual(g.full.seconds);
      expect(g.full.topSpeed).toBeLessThan(g.allowed * 1.02);
    }
    expect(verdict(gears, 1)).toMatch(/^L3\+, 5\.36:1 is quickest\. It saves .* over 1 trip against L1, 8\.14:1\. It holds up on a tired battery too\.$/);
    expect(verdict(gears.slice(0, 1).flatMap((g) => [g, { ...g, name: "Same" }]), 3)).toMatch(/too close to call/);
    // from the lower shot to the depot nothing gets up to speed
    const near = compareGears(moduleById("mk5n")!.gears, [spot("lower shot"), spot("depot"), spot("lower shot")], setup);
    expect(verdict(near.gears, 1)).toMatch(/too close to call.*too short for gearing to matter/);
  }, 30_000);

  it("goes to each pickup once, and to those it can when one has no room", () => {
    const at = (name: string) => FIELD_SPOTS.find((s) => s.name === name)!;
    const setup = { robot: DEFAULT_ROBOT_SETTINGS, field: DEFAULT_FIELD, defaults: DEFAULT_SETTINGS.pathDefaults, sim: DEFAULT_SETTINGS.simPreview };
    const wall = { ...at("depot"), name: "in the wall", x: 8.2 };
    const { route, failed } = findTour([at("lower shot")], [at("depot"), wall, at("outpost")], { score: 2, pickup: 1 }, setup);
    expect(route!.stops.map((s) => s.spot.name).sort()).toEqual(["depot", "lower shot", "lower shot", "lower shot", "outpost"]);
    expect(route!.stops.map((s) => s.seconds)).toEqual([0, 1, 2, 1, 2]);
    expect(failed).toEqual([expect.stringContaining("in the wall")]);
  }, 30_000);

  it("reads the page's gearing, and leaves out what isn't right", () => {
    expect(readBoard({ question: "gearing", module: "x2", ratios: [6.1, "a", 900], gearOn: "auto", answers: { motor: "neo" } })).toMatchObject({ question: "gearing", module: "x2", ratios: [6.1], gearOn: "auto", answers: { motor: "neo" } });
    expect(readBoard({ module: "mk99", answers: { motor: "steam" } })).toMatchObject({ module: DEFAULT_BOARD.module, answers: {} });
  });
});

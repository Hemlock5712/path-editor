// The planner robots use, built for the browser. tools/compare_planners.mjs checks 5,000 of its plans against the native
// library, bit for bit; these are the cases to keep.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  bumperFootprint, DEFAULT_PLANNER, DEFAULT_ROBOT, fieldFromJson, Pathfinder, plannerNumbers, RustLibrary, RustPanic, RustPosePlanner,
} from "../src/index.ts";

const module = new WebAssembly.Module(readFileSync(new URL("../wasm/myelin_core.wasm", import.meta.url)));
const json = JSON.parse(readFileSync(new URL("../../../fixtures/plan/field_2026.json", import.meta.url), "utf8"));
const setup = plannerNumbers({
  robot: DEFAULT_ROBOT,
  bumperLengthMeters: 0.85,
  bumperWidthMeters: 0.85,
  marginMeters: 0.05,
  maxMetersPerSecond: 4,
  maxMetersPerSecondSquared: 6,
  footprint: bumperFootprint(0.85, 0.85),
  fieldLengthMeters: json.field.length_m,
  fieldWidthMeters: json.field.width_m,
  obstacles: json.obstacles.map((o: { polygon: [number, number][] }) => o.polygon),
});
const planner = new RustPosePlanner(new RustLibrary(module), setup);

// from a random survey: the old planner ran out of refits on it and drove 149 m
const looping = {
  start: [-2.628883252101728, -1.0757545760176748, -2.574452337296137],
  velocity: [-0.0067, 2.3567],
  goal: [1.857181587894983, 2.98494998500765, -0.6558684005202368],
  endSpeed: 0,
  endTangent: Number.NaN,
} as const;

describe("the Rust planner in WebAssembly", () => {
  it("goes straight to the goal where the old planner looped", () => {
    const p = planner.plan(looping);
    expect(p.clear).toBe(true);
    expect(p.minClearanceMeters).toBeGreaterThan(0.05);
    // the curve cuts its corners, so it is no longer than they are
    const length = p.corners.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - p.corners[i]![0], y - p.corners[i]![1]), 0);
    expect(length).toBeLessThan(7);
    const old = new Pathfinder(fieldFromJson(json), DEFAULT_ROBOT, DEFAULT_PLANNER).plan(
      { xMeters: looping.start[0], yMeters: looping.start[1], headingRadians: looping.start[2] },
      { vxMetersPerSecond: looping.velocity[0], vyMetersPerSecond: looping.velocity[1], omegaRadPerSec: 0 },
      { xMeters: looping.goal[0], yMeters: looping.goal[1], headingRadians: looping.goal[2] },
    );
    expect(old.path!.lengthMeters).toBeGreaterThan(100);
  });

  it("a goal in the hub shows in the clearance, not in clear: that only means no closer than the ends already are", () => {
    const p = planner.plan({ start: [-6.5, -1.5, 0], velocity: [0, 0], goal: [-3.645, 0, 0], endSpeed: 0, endTangent: Number.NaN });
    expect(p.clear).toBe(true);
    expect(p.minClearanceMeters).toBeLessThan(0);
    expect(planner.clearanceMeters(-3.645, 0, 0)).toBeLessThan(0);
  });

  it("refuses bad input with a reason", () => {
    expect(() => planner.plan({ ...looping, start: [Number.NaN, 0, 0] })).toThrow("must be finite");
    expect(() => new RustPosePlanner(new RustLibrary(module), setup.slice(0, 20))).toThrow("end early");
  });

  it("a panic comes back as an error with its message, and a new copy works", () => {
    const library = new RustLibrary(module);
    expect(() => library.call((rust) => rust.myelin_alloc(-1))).toThrow(RustPanic);
    expect(() => library.call((rust) => rust.myelin_layout())).toThrow("capacity overflow");
    expect(new RustLibrary(module).call((rust) => rust.myelin_layout())).toBe(1);
  });

  it("gives its memory back", () => {
    const library = new RustLibrary(module);
    const pages = () => library.call((rust) => rust.memory.buffer.byteLength);
    const once = () => {
      const p = new RustPosePlanner(library, setup);
      p.plan(looping);
      p.close();
    };
    for (let i = 0; i < 2; i++) once();
    const after = pages();
    for (let i = 0; i < 4; i++) once();
    expect(pages()).toBe(after);
  });
});

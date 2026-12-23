import { describe, expect, it } from "vitest";
import { DEFAULT_ROBOT, makePathSpec, makeWaypoint, type PathSpec, type Waypoint } from "../../core/src/index.ts";
import { analyse, CHECKS } from "../src/compute/analysis.ts";
import { findPath, NUDGE_METERS, type Found } from "../src/compute/findPath.ts";
import { DEFAULT_OPTIONS } from "../src/compute/optimiser.ts";
import { DEFAULT_FIELD, makeEditorPath, type EditorPath } from "../src/model/project.ts";
import { plannerFor } from "./planner.ts";

const input = (spec: PathSpec) => ({
  spec,
  robot: DEFAULT_ROBOT,
  bumperLengthMeters: 0.85,
  bumperWidthMeters: 0.85,
  fieldLengthMeters: 16.54,
  fieldWidthMeters: 8.07,
  obstacles: DEFAULT_FIELD.obstacles,
});
const at = (x: number, y: number, heading?: number) => makeWaypoint(x, y, Number.NaN, 1, heading ?? Number.NaN);
const drawn = (waypoints: Waypoint[]) => makeEditorPath("P", makePathSpec({ waypoints, maxMetersPerSecond: 4, maxMetersPerSecondSquared: 6 }), 0);

function find(path: EditorPath, options = {}): Found {
  const locked = path.pinned.map((p, i) => p || path.links[i] !== null);
  const run = findPath({ path, input: input(path.spec), field: DEFAULT_FIELD, options: { ...DEFAULT_OPTIONS, locked, ...options } }, plannerFor);
  for (;;) {
    const next = run.next();
    if (next.done) return next.value;
  }
}
const clear = (f: Found) => {
  const a = analyse(input(f.path.spec));
  if (!a.ok) throw new Error(a.error);
  expect(a.minClearanceMeters).toBeGreaterThanOrEqual(CHECKS.bumperMarginMeters - 1e-9);
  expect(a.checks.filter((c) => c.kind === "bumper")).toEqual([]);
};
const xy = (p: EditorPath) => p.spec.waypoints.map((w) => [w.xMeters, w.yMeters]);

describe("Optimise path finds a clear path by itself", () => {
  // drawn by hand: the start's bumpers are 3.9 cm from the wall, so no curve through it is clear
  const nearWall = drawn([at(-3.81791, 3.57104, 0), at(-0.54906, 2.63465), at(-0.47245, 0.53204, 0)]);

  it("moves a start that is too close to the wall just clear of it, and reshapes the curve", () => {
    const f = find(nearWall);
    clear(f);
    expect(f.moved).toHaveLength(1);
    expect(f.moved[0]).toMatchObject({ waypoint: 0, from: "field wall" });
    expect(f.moved[0]!.meters).toBeLessThan(0.03);
    expect(f.routed).toBeNull();
    expect(xy(f.path).slice(1)).toEqual(xy(nearWall).slice(1));
    expect(f.path.spec.waypoints[0]!.headingRadians).toBe(0);
  });

  it("leaves a locked one alone, and says that's what is in the way", () => {
    const f = find({ ...nearWall, pinned: [true, false, false] });
    expect(xy(f.path)[0]).toEqual(xy(nearWall)[0]);
    expect(f.moved).toEqual([]);
    expect(f.stuck).toMatchObject([{ waypoint: 0, what: "field wall", why: "locked" }]);
    expect(f.stuck[0]!.clearanceMeters).toBeCloseTo(0.039, 3);
  });

  it("leaves the points where they are when the curve alone can clear it", () => {
    const p = drawn([at(-3.81791, 3.4, 0), at(-0.54906, 2.63465), at(-0.47245, 0.53204, 0)]);
    const f = find(p);
    clear(f);
    expect([f.moved, f.routed]).toEqual([[], null]);
    expect(xy(f.path)).toEqual(xy(p));
  });

  it("routes round a hub that the curve can't clear, keeping the ends", () => {
    const p = drawn([at(-6.5, -1.5, 0), at(-4, -1.5), at(-3.65, 0.3), at(-0.5, 0, 0)]);
    const f = find(p);
    clear(f);
    expect(f.routed).toMatchObject({ removed: 1 });
    expect([xy(f.path)[0], xy(f.path)[1], xy(f.path).at(-1)]).toEqual([xy(p)[0], xy(p)[1], xy(p)[3]]);
    expect(f.result.beforeSeconds).toBeGreaterThan(0);
  });

  it("gets past both hubs in one press", () => {
    const f = find(drawn([at(-6.3, 0.1, 0), at(0, 0.2), at(6.3, 0.1, 0)]));
    clear(f);
    expect(xy(f.path)[0]).toEqual([-6.3, 0.1]);
  });

  it("routes round two things in one press", () => {
    // a point inside each hub
    const p = drawn([at(-6.5, -1.5, 0), at(-3.65, 0.1), at(0, 1.5, 0), at(3.65, 0.1), at(6.5, -1.5, 0)]);
    const f = find(p);
    clear(f);
    expect(f.routed).toMatchObject({ removed: 2 });
    expect(xy(f.path)).toContainEqual([0, 1.5]);
  });

  it("moves nothing further than it says, and names a point lost inside a hub", () => {
    const f = find(drawn([at(-6.5, -1.5, 0), at(-3.65, 0, 0)]));
    expect(f.moved.every((m) => m.meters <= NUDGE_METERS)).toBe(true);
    expect(f.stuck).toMatchObject([{ waypoint: 1, what: "red hub", why: "far" }]);
    expect(f.tight!.hits).toBe(true);
  });
});

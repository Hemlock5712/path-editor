// The robot's gaps to obstacles and the wall (rust/src/clearance.rs).

import { describe, expect, it } from "vitest";
import { robotGaps } from "../src/clearance.ts";
import { bumperFootprint } from "../src/footprint.ts";
import { convexHull } from "../src/plan/polygon.ts";

const square = (x: number, y: number) => [[x - 0.5, y - 0.5], [x + 0.5, y - 0.5], [x + 0.5, y + 0.5], [x - 0.5, y + 0.5]] as const;
/** A 1 m robot at the centre of a 10 by 6 m field, turned by `heading`. */
const gap = (heading: number, obstacle: ReturnType<typeof square>, near?: number) =>
  robotGaps({ x: [0], y: [0], heading: [heading], outline: () => bumperFootprint(1, 1) }, [obstacle], 10, 6, near).obstacles[0]![0]!;

describe("robotGaps", () => {
  it("is the gap when apart, corner to corner too", () => {
    expect(gap(0, square(2, 0))).toBeCloseTo(1, 12);
    expect(gap(Math.PI / 4, square(1.5, 0))).toBeCloseTo(1 - Math.SQRT1_2, 12);
    expect(gap(0, square(1.3, 1.4))).toBeCloseTo(0.5, 12);
  });

  it("is minus the overlap when they hit", () => {
    expect(gap(0, square(0.8, 0))).toBeCloseTo(-0.2, 12);
    expect(gap(0, square(0, 0))).toBeCloseTo(-1, 12);
    expect(gap(0, square(1, 0))).toBeCloseTo(0, 12);
  });

  it("may be short of the gap past `near`, never under it", () => {
    const quick = gap(0, square(1.3, 1.4), 0.05);
    expect(quick).toBeGreaterThanOrEqual(0.05);
    expect(quick).toBeLessThanOrEqual(0.5);
    expect(gap(0, square(1.02, 0), 0.05)).toBeCloseTo(0.02, 12);
  });

  it("gives each pose its own outline, and the wall", () => {
    const g = robotGaps(
      { x: [0, 1], y: [0, -2], heading: [0, Math.PI / 2], outline: (i) => bumperFootprint(1 + i, 1) },
      [square(2, 0), square(-2, 0)],
      10,
      6,
    );
    expect(Array.from(g.wall)).toEqual([2.5, 0]);
    expect(g.obstacles.map((o) => o[0])).toEqual([1, 1]);
    expect(g.obstacles[0]![1]).toBeCloseTo(0.5, 12);
  });
});

describe("convexHull", () => {
  it("drops inner points, and refuses a line", () => {
    expect(convexHull([[0, 0], [1, 0], [0.5, 0.2], [1, 1], [0, 1]])).toHaveLength(4);
    expect(convexHull([[0, 0], [1, 1], [2, 2]])).toBeNull();
    expect(convexHull([])).toBeNull();
  });
});

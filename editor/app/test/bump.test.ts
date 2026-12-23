// The bumps under the simulated robot: their shape, staying down when slow, no grip in the air, and no change
// at all to a run that crosses none.

import { describe, expect, it } from "vitest";
import { DEFAULT_DRIVE, DEFAULT_ROBOT, makePathSpec, makeWaypoint, type PathSpec } from "../../core/src/index.ts";
import { airTimes, bumpsOf, FIELD_2026_BUMPS, groundHeight, type Stance } from "../src/sim/bump.ts";
import { bumpWords } from "../src/sim/bumpWords.ts";
import { DEFAULT_FIELD } from "../src/model/project.ts";
import { simulate, type SimPreview } from "../src/sim/preview.ts";

const robot = { ...DEFAULT_ROBOT, maxWheelMetersPerSecond: 4.1 };

function drive(spec: PathSpec, bumps = FIELD_2026_BUMPS): SimPreview {
  const r = simulate({ spec, robot, drive: DEFAULT_DRIVE, shove: null, bumps });
  if (!r.ok) throw new Error(r.error);
  return r;
}

const path = (points: [number, number][], maxMetersPerSecond: number) => makePathSpec({ waypoints: points.map(([x, y]) => makeWaypoint(x, y)), maxMetersPerSecond });
const straight = (v: number, xSign = 1, ySign = 1) => path([[6.5 * xSign, 1.52 * ySign], [0.5 * xSign, 1.52 * ySign]], v);
const curve = (v: number) => path([[6.9, 3], [5.4, 1.7], [3.65, 1.52], [2, 1.52], [1.2, 0.4]], v);

describe("the bumps", () => {
  it("are where and how high the field's CAD has them", () => {
    expect(groundHeight(FIELD_2026_BUMPS, 3.645, 1.5)).toBeCloseTo(0.165, 3);
    expect(groundHeight(FIELD_2026_BUMPS, 3.3, 1.5)).toBeCloseTo(0.074, 2);
    expect(groundHeight(FIELD_2026_BUMPS, 4.03, -1.5)).toBeCloseTo(0.062, 2);
    for (const [x, y] of [[4.3, 1.5], [3.645, 0.5], [3.645, 2.5], [0, 0]] as const) expect(groundHeight(FIELD_2026_BUMPS, x, y)).toBe(0);
  });

  it("are only on a field the size of 2026's", () => {
    expect(bumpsOf(DEFAULT_FIELD)).toHaveLength(4);
    expect(bumpsOf({ lengthMeters: 17.55, widthMeters: 8.05 })).toHaveLength(0);
  });
});

describe("a run across a bump", () => {
  it("is the flat run, number for number, when it goes near none", () => {
    const spec = path([[2, 1.5], [-1, -1]], 4);
    const [a, b] = [drive(spec), drive(spec, [])];
    expect(a.bump).toBeNull();
    expect(a.x).toEqual(b.x);
    expect(a.heading).toEqual(b.heading);
    expect(bumpWords(a)).toContain("doesn't cross");
  });

  it("climbs, tilts to the ramp and comes down level, staying down when slow", () => {
    const { stances, air } = drive(straight(1)).bump!;
    expect(air).toEqual([]);
    expect(Math.max(...stances.map((s) => s.z))).toBeGreaterThan(0.08);
    expect(Math.max(...stances.map((s) => Math.abs(s.tiltX)))).toBeGreaterThan(0.24);
    expect(stances.at(-1)!.z).toBe(0);
    expect(stances.at(-1)!.tiltX).toBe(0);
  });

  it("leaves the ground when fast, and its velocity can't change there", () => {
    const p = drive(curve(4.1));
    expect(p.bump!.air.length).toBeGreaterThan(0);
    const i = p.bump!.stances.findIndex((s, k, all) => s.air && all[k + 1]?.air && all[k + 2]?.air && all[k + 3]?.air);
    const speed = (k: number) => [(p.x[k + 1]! - p.x[k]!) / 0.02, (p.y[k + 1]! - p.y[k]!) / 0.02];
    expect(speed(i + 1)[0]).toBeCloseTo(speed(i)[0]!, 6);
    expect(speed(i + 1)[1]).toBeCloseTo(speed(i)[1]!, 6);
    expect(p.maxCrossTrackMeters).toBeGreaterThan(3 * p.bump!.flatCrossTrackMeters);
    expect(p.bump!.costSeconds).toBeGreaterThan(0);
    expect(bumpWords(p)).toMatch(/Leaves the ground.*later than on a flat floor/);
  });

  it("is the same at all four bumps", () => {
    const first = drive(straight(4.1));
    for (const [sx, sy] of [[1, -1], [-1, 1], [-1, -1]] as const) {
      const other = drive(straight(4.1, sx, sy));
      expect(other.finishSeconds).toBeCloseTo(first.finishSeconds, 6);
      expect(Math.max(...other.bump!.stances.map((s) => s.z))).toBeCloseTo(Math.max(...first.bump!.stances.map((s) => s.z)), 4);
    }
  });

  it("doesn't depend on the integration step", () => {
    const spec = curve(4.1);
    const at = (substepSeconds: number) => {
      const r = simulate({ spec, robot, drive: { ...DEFAULT_DRIVE, substepSeconds }, shove: null, bumps: FIELD_2026_BUMPS });
      if (!r.ok) throw new Error(r.error);
      return r;
    };
    const [a, b] = [at(0.001), at(0.00025)];
    expect(Math.abs(a.finishSeconds - b.finishSeconds)).toBeLessThanOrEqual(0.0401);
    expect(Math.abs(a.maxCrossTrackMeters - b.maxCrossTrackMeters)).toBeLessThan(0.02);
  });
});

describe("time in the air", () => {
  it("joins hops a bounce apart and leaves out the tread's own bounce", () => {
    const s = (air: boolean, gap = 0): Stance => ({ z: 0, tiltX: 0, tiltY: 0, air, gap });
    const stances = [s(false), s(true, 0.01), s(true, 0.03), s(false), s(true, 0.02), s(false), s(false), s(false), s(false), s(true), s(false)];
    const found = airTimes(stances.map((_, i) => i * 0.02), stances);
    expect(found).toHaveLength(1);
    expect(found[0]!.from).toBeCloseTo(0.02);
    expect(found[0]!.to).toBeCloseTo(0.08);
    expect(found[0]!.gapMeters).toBe(0.03);
  });
});

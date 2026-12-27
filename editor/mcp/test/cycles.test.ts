import "../../core/src/rustInNode.ts";
import { describe, expect, it } from "vitest";
import { analyse } from "../../app/src/compute/analysis.ts";
import { DEFAULT_FIELD, DEFAULT_PATH_DEFAULTS, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS, FIELD_2026_OBSTACLES } from "../../app/src/model/project.ts";
import { readPath, writePath } from "../../core/src/index.ts";
import { bestPerPickup, drive, findCycles, inputFor, MOST_STRAY_METERS } from "../src/cycles.ts";
import { robotFrom } from "../src/robot.ts";
import { allSpots, FIELD_SPOTS, pickSpots } from "../src/spots.ts";

const setup = { robot: DEFAULT_ROBOT_SETTINGS, field: DEFAULT_FIELD, defaults: DEFAULT_PATH_DEFAULTS, sim: DEFAULT_SETTINGS.simPreview };
const score = FIELD_SPOTS.filter((s) => s.kind === "score");
const pickup = FIELD_SPOTS.filter((s) => s.kind === "pickup");

describe("spots", () => {
  it("are on blue's side, with the depot and outpost where the field has them", () => {
    expect(FIELD_SPOTS.map((s) => s.name)).toEqual(["front shot", "upper shot", "lower shot", "outpost", "depot", "upper middle", "lower middle", "middle"]);
    for (const s of FIELD_SPOTS) expect(s.x).toBeGreaterThan(0);
    expect(pickup.find((s) => s.name === "depot")!.y).toBeLessThan(0);
    expect(pickup.find((s) => s.name === "outpost")!.y).toBeGreaterThan(0);
    for (const s of FIELD_SPOTS.filter((q) => /upper|lower/.test(q.name))) expect(s.y > 0).toBe(s.name.startsWith("upper"));
  });

  it("come from the project's named points and from poses too", () => {
    const known = allSpots([
      { id: "a", name: "Depot", x: 7, y: -2, heading: 0 },
      { id: "b", name: "NoHeading", x: 1, y: 1, heading: Number.NaN },
    ]);
    expect(known.filter((s) => s.name.toLowerCase() === "depot")).toHaveLength(1);
    expect(known.some((s) => s.name === "NoHeading")).toBe(false);
    expect(pickSpots(["DEPOT", { name: "here", x: 1, y: 2, headingDegrees: 90 }], known)[1]!.heading).toBeCloseTo(Math.PI / 2);
    expect(() => pickSpots(["moon"], known)).toThrow(/no spot called "moon"/);
  });
});

describe("cycles", () => {
  const found = findCycles(score, pickup, setup);

  it("finds every pair, quickest first", () => {
    expect(found.failed).toEqual([]);
    expect(found.cycles).toHaveLength(score.length * pickup.length);
    const times = found.cycles.map((c) => c.driveSeconds);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(bestPerPickup(found.cycles).map((c) => c.pickup.name)).size).toBe(pickup.length);
  });

  it("gives clear paths that start and end on the spots, and take as long once saved", () => {
    for (const c of found.cycles) {
      for (const leg of [c.out, c.back]) {
        const [a, b] = [leg.spec.waypoints[0]!, leg.spec.waypoints.at(-1)!];
        expect([a.xMeters, a.yMeters, b.xMeters, b.yMeters]).toEqual([leg.from.x, leg.from.y, leg.to.x, leg.to.y]);
        const saved = analyse(inputFor(readPath(writePath(leg.spec)), setup));
        if (!saved.ok) throw new Error(saved.error);
        expect(saved.totalTimeSeconds).toBeCloseTo(leg.analysis.totalTimeSeconds, 3);
        expect(saved.checks.filter((k) => k.severity === "error")).toEqual([]);
      }
    }
  });

  it("takes each bump at a speed the simulated robot holds the path at, and says so in the saved path", () => {
    for (const leg of found.cycles.flatMap((c) => [c.out, c.back])) {
      const again = drive(readPath(writePath(leg.spec)), setup);
      if (!again.ok) throw new Error(again.error);
      expect(again.maxCrossTrackMeters).toBeLessThanOrEqual(MOST_STRAY_METERS + 1e-3);
      expect(again.arriveSeconds).toBeCloseTo(leg.run.arriveSeconds, 1);
      expect(leg.spec.constraintZones.map((z) => z.maxMetersPerSecond)).toEqual(leg.bumpLimit === null ? [] : [leg.bumpLimit]);
      if (leg.crosses !== "bump") expect(leg.bumpLimit).toBeNull();
    }
    // from in front of the hub, flat out throws it half a metre wide
    const hard = found.cycles.find((c) => c.score.name === "front shot" && c.pickup.name === "middle")!;
    expect(hard.back.bumpLimit).not.toBeNull();
    const flatOut = drive({ ...hard.back.spec, constraintZones: [] }, setup);
    expect(flatOut.ok && flatOut.maxCrossTrackMeters).toBeGreaterThan(MOST_STRAY_METERS);
  });

  it("goes by the trench only when the robot fits under it", () => {
    const lane = [{ name: "in", kind: "point" as const, x: 5.2, y: 3.4, heading: 0 }];
    const out = [{ name: "out", kind: "point" as const, x: 2, y: 3.4, heading: 0 }];
    expect(findCycles(lane, out, { ...setup, heightMeters: 0.5 }).cycles[0]!.out.crosses).toBe("trench");
    expect(findCycles(lane, out, { ...setup, heightMeters: 0.7 }).cycles.every((c) => c.out.crosses !== "trench" && c.back.crosses !== "trench")).toBe(true);
  });

  it("knows when a leg goes over the bump", () => {
    const middle = found.cycles.find((c) => c.pickup.name === "upper middle")!;
    expect([middle.out.crosses, middle.back.crosses]).toEqual(["bump", "bump"]);
    expect(found.cycles.find((c) => c.pickup.name === "depot")!.out.crosses).toBeNull();
  });

  it("says why a spot can't be used", () => {
    const [x, y] = FIELD_2026_OBSTACLES[0]!.polygon[0]!;
    const bad = findCycles([{ name: "in the hub", kind: "point", x: x + 0.5, y: y + 0.5, heading: 0 }], pickup.slice(0, 1), setup);
    expect(bad.cycles).toEqual([]);
    expect(bad.failed[0]).toMatch(/in the hub.*inside something/);
  });
});

describe("the robot from a few answers", () => {
  it("changes what was answered and nothing else", () => {
    expect(robotFrom({})).toEqual(DEFAULT_ROBOT_SETTINGS);
    const r = robotFrom({ lengthInches: 30, weightPounds: 100, driveGearRatio: 5.5 });
    expect(r.bumperWidthMeters).toBeCloseTo(0.762);
    expect(r.config.massKg).toBeCloseTo(45.36, 2);
    expect(r.config.maxWheelMetersPerSecond).toBeGreaterThan(DEFAULT_ROBOT_SETTINGS.config.maxWheelMetersPerSecond);
    expect(r.config.wheelRadiusMeters).toBe(DEFAULT_ROBOT_SETTINGS.config.wheelRadiusMeters);
  });
});

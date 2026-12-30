import "../../core/src/rustInNode.ts";
import { describe, expect, it } from "vitest";
import { analyse } from "../../app/src/compute/analysis.ts";
import { DEFAULT_FIELD, DEFAULT_PATH_DEFAULTS, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS, FIELD_2026_OBSTACLES } from "../../app/src/model/project.ts";
import { readPath, writePath } from "../../core/src/index.ts";
import { bestPerPickup, drive, findCycles, findRoutes, inputFor, type Route, MOST_STRAY_METERS } from "../../app/src/plan/cycles.ts";
import { robotFrom } from "../../app/src/plan/robot.ts";
import { FAR_SPOTS, FIELD_SPOTS } from "../../app/src/model/fieldPoints.ts";
import { allSpots, everySpot, pickSpots, type Spot } from "../../app/src/plan/spots.ts";

const setup = { robot: DEFAULT_ROBOT_SETTINGS, field: DEFAULT_FIELD, defaults: DEFAULT_PATH_DEFAULTS, sim: DEFAULT_SETTINGS.simPreview };
const score: readonly Spot[] = FIELD_SPOTS.filter((s) => s.kind === "score");
const pickup: readonly Spot[] = FIELD_SPOTS.filter((s) => s.kind === "pickup");

describe("spots", () => {
  it("are on red's side, with the depot and outpost where the field has them", () => {
    expect(FIELD_SPOTS.map((s) => s.name)).toEqual(["front shot", "lower shot", "upper shot", "outpost", "depot", "lower middle", "upper middle", "middle"]);
    for (const s of FIELD_SPOTS) expect(s.x).toBeLessThan(0);
    expect(pickup.find((s) => s.name === "depot")!.y).toBeGreaterThan(0);
    expect(pickup.find((s) => s.name === "outpost")!.y).toBeLessThan(0);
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
      if (!leg.crosses.includes("bump")) expect(leg.bumpLimit).toBeNull();
    }
    // from in front of the hub, flat out throws it half a metre wide
    const hard = found.cycles.find((c) => c.score.name === "front shot" && c.pickup.name === "middle")!;
    expect(hard.back.bumpLimit).not.toBeNull();
    const flatOut = drive({ ...hard.back.spec, constraintZones: [] }, setup);
    expect(flatOut.ok && flatOut.maxCrossTrackMeters).toBeGreaterThan(MOST_STRAY_METERS);
  });

  it("tries every way across both ends to the other alliance's side", () => {
    const steal = findCycles(score, pickSpots(["blue depot"], everySpot([])), setup).cycles[0]!;
    expect(FAR_SPOTS).toContain(steal.pickup);
    expect([steal.out.crosses.length, steal.back.crosses.length]).toEqual([2, 2]);
    // 7.62 s with only the ways the search finds first
    expect(steal.driveSeconds).toBeLessThan(7.5);
    const tall = findCycles(score.slice(0, 1), [steal.pickup], { ...setup, heightMeters: 0.7 }).cycles[0]!;
    expect([...tall.out.crosses, ...tall.back.crosses]).toEqual(["bump", "bump", "bump", "bump"]);
  });

  it("goes by the trench only when the robot fits under it", () => {
    const lane = [{ name: "in", kind: "point" as const, x: -5.2, y: 3.4, heading: 0 }];
    const out = [{ name: "out", kind: "point" as const, x: -2, y: 3.4, heading: 0 }];
    expect(findCycles(lane, out, { ...setup, heightMeters: 0.5 }).cycles[0]!.out.crosses).toEqual(["trench"]);
    expect(findCycles(lane, out, { ...setup, heightMeters: 0.7 }).cycles.every((c) => ![...c.out.crosses, ...c.back.crosses].includes("trench"))).toBe(true);
  });

  it("knows when a leg goes over the bump", () => {
    const middle = found.cycles.find((c) => c.pickup.name === "upper middle")!;
    expect([middle.out.crosses, middle.back.crosses]).toEqual([["bump"], ["bump"]]);
    expect(found.cycles.find((c) => c.pickup.name === "depot")!.out.crosses).toEqual([]);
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

describe("routes", () => {
  const stop = (spots: typeof score, seconds: number) => spots.map((spot) => ({ spot, seconds }));
  const [shoot, grab] = [stop(score, 1.5), stop(pickup, 1)];
  const names = (r: Route) => r.stops.map((s) => s.spot.name);

  // every way through, from the same legs the search used
  function byHand(once: boolean): number {
    const cycles = findCycles(score, pickup, setup).cycles;
    const leg = (a: string, b: string) => {
      const out = cycles.find((c) => c.score.name === a && c.pickup.name === b);
      return out ? out.out.run.arriveSeconds : cycles.find((c) => c.pickup.name === a && c.score.name === b)!.back.run.arriveSeconds;
    };
    const s = score.map((q) => q.name);
    const p = pickup.map((q) => q.name);
    let best = Infinity;
    for (const a of s) for (const b of p) for (const c of s) for (const d of p) for (const e of s) if (!once || b !== d) best = Math.min(best, leg(a, b) + leg(b, c) + leg(c, d) + leg(d, e));
    return best;
  }

  it("are the quickest of every way through the stops, with and without going back to a pickup", () => {
    for (const once of [false, true]) {
      const { routes, failed } = findRoutes([shoot, grab, shoot, grab, shoot], setup, once);
      expect(failed).toEqual([]);
      expect(routes).toHaveLength(score.length);
      expect(routes[0]!.driveSeconds).toBeCloseTo(byHand(once), 6);
      expect(routes[0]!.seconds).toBeCloseTo(routes[0]!.driveSeconds + 3 * 1.5 + 2, 9);
      if (once) for (const r of routes) expect(names(r)[1]).not.toBe(names(r)[3]);
      for (const r of routes) r.legs.forEach((l, i) => expect([l.from, l.to]).toEqual([r.stops[i]!.spot, r.stops[i + 1]!.spot]));
    }
  });

  it("say when there is no way: two stops at the same place, or one with no room", () => {
    const one = stop([pickup[0]!], 0);
    expect(findRoutes([one, one], setup)).toMatchObject({ routes: [], failed: [expect.stringMatching(/no clear way/)] });
    const inHub = stop([{ name: "hub", kind: "point", x: 3.645, y: 0, heading: 0 }], 0);
    expect(findRoutes([one, inHub], setup).failed[0]).toMatch(/"hub": the robot would be inside/);
  });
});

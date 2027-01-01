// Planning round partners. The legs here are straight lines at 2 m/s, so the right answer is known without the planner.

import { describe, expect, it } from "vitest";
import mason from "./fixtures/partners_mason.json" with { type: "json" };
import { DEFAULT_FIELD, DEFAULT_PATH_DEFAULTS, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS } from "../src/model/project.ts";
import { aroundWith, type Around, type Goal, type Ways } from "../src/plan/around.ts";
import { meetingsOf } from "../src/plan/conflicts.ts";
import { autoThrough, poseOf, type Leg, type Route, type Setup } from "../src/plan/cycles.ts";
import { fuelOf, loadsOf } from "../src/plan/fuel.ts";
import { FIELD_SPOTS } from "../src/model/fieldPoints.ts";
import { partnerName, readPartners, type GivenPartner } from "../src/plan/partners.ts";
import type { Spot, SpotKind } from "../src/plan/spots.ts";
import { startsOnLine } from "../src/plan/startLine.ts";

const ROBOT = DEFAULT_ROBOT_SETTINGS;
const SETUP: Setup = { robot: ROBOT, field: DEFAULT_FIELD, defaults: DEFAULT_PATH_DEFAULTS, sim: DEFAULT_SETTINGS.simPreview };
const SPEED = 2;

/** Straight through the points at 2 m/s. */
function lineLeg(from: Spot, to: Spot, via: readonly (readonly [number, number])[] = []): Leg {
  const points = [[from.x, from.y] as const, ...via, [to.x, to.y] as const];
  const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1]));
  const arriveSeconds = lengths.reduce((a, b) => a + b, 0) / SPEED;
  const t = Array.from({ length: Math.ceil(arriveSeconds / 0.02) + 1 }, (_, i) => i * 0.02);
  const at = t.map((s) => {
    let left = Math.min(s, arriveSeconds) * SPEED;
    let i = 0;
    while (i < lengths.length - 1 && left > lengths[i]!) left -= lengths[i++]!;
    const k = Math.min(1, left / lengths[i]!);
    return [points[i]![0] + k * (points[i + 1]![0] - points[i]![0]), points[i]![1] + k * (points[i + 1]![1] - points[i]![1])] as const;
  });
  return { from, to, run: { t, x: at.map((p) => p[0]), y: at.map((p) => p[1]), heading: t.map(() => 0), bump: null, arriveSeconds } } as unknown as Leg;
}

/** `round`: also a slower way between any two, through this point. */
function plan(round?: readonly [number, number]): Ways {
  const legs = new Map<string, Leg[]>();
  const ways = (a: Spot, b: Spot) => {
    const key = `${poseOf(a)} ${poseOf(b)}`;
    if (!legs.has(key)) legs.set(key, [lineLeg(a, b), ...(round ? [lineLeg(a, b, [round])] : [])]);
    return legs.get(key)!;
  };
  return { fits: () => true, failed: [], ways, leg: (a, b) => ways(a, b)[0]! };
}

const spot = (name: string, x: number, y: number, kind: SpotKind = "point"): Spot => ({ name, kind, x, y, heading: 0 });
const start = startsOnLine(ROBOT, DEFAULT_FIELD).find((s) => s.name === "upper bump start")!;
const stops = (...places: readonly (readonly [Spot | readonly Spot[], number])[]): Goal => ({ kind: "stops", stops: places.map(([at, seconds]) => [at].flat().map((s) => ({ spot: s as Spot, seconds }))) });
const read = (...given: GivenPartner[]) => readPartners(given, ROBOT, DEFAULT_FIELD, -4.267);
const names = (r: Around["alone"]) => r.stops.map((s) => s.spot.name);
const waits = (r: Around["alone"]) => r.stops.reduce((sum, s) => sum + (s.wait ?? 0), 0);

/** Comes in from the line at the top, then down across x = -6.2 at 2 m/s from `t` on, and away. */
const crossing = (t: number): GivenPartner => ({
  name: "1",
  path: [[0, -4.6, 3.5, 0.1], [0.5, -5.4, 3.5, 0.1], [1, -6.2, 3.5, 0.1], ...Array.from({ length: Math.ceil(t) }, (_, i) => [1 + ((i + 1) * (t - 1 || 0.01)) / Math.ceil(t), -6.2, 3.5, 0.1]), ...[1, 2, 3].map((k) => [t + k, -6.2, 3.5 - 2 * k, 0.1]), [t + 3.5, -6.2, -3.5, 0.1]],
});

describe("a route round partners", () => {
  it("is the quickest there is when they are in nobody's way", () => {
    const p = plan();
    const far = read({ name: "1", path: [[0, -4.6, -3.5, 0.3], [1, -4.6, -3.5, 0.3]] });
    const r = aroundWith(p, stops([start, 0], [spot("a", -7, 1.3), 1]), far, SETUP, false);
    expect(r.mixes[0]!.best.route).toBe(r.alone);
    expect(r.mixes[0]!.other).toBeNull();
    expect(r.addedStart).toBe(false);
  });

  it("waits for one to cross, and no longer than it has to", () => {
    // past x = -6.2 at 2.25 s, as the partner gets there
    const goal = stops([start, 1.5], [spot("a", -7.7, 1.3), 1]);
    const partners = read(crossing(1.2));
    const { mixes: [mix], alone } = aroundWith(plan(), goal, partners, SETUP, false);
    const met = meetingsOf(alone, ROBOT, partners)[0]!;
    expect(met.touches.length).toBeGreaterThan(0);
    const { route, near, touching } = mix!.best;
    expect([near, touching]).toEqual([0, 0]);
    expect(route.seconds).toBeCloseTo(alone.seconds + waits(route), 6);
    expect(waits(route)).toBeGreaterThan(0.5);
    const sooner = { ...route, stops: route.stops.map((s) => (s.wait ? { ...s, wait: s.wait - 0.1 } : s)), seconds: route.seconds - 0.1 };
    expect(meetingsOf(sooner, ROBOT, partners)[0]!.touches.length).toBeGreaterThan(0);
  });

  it("doesn't get to a stop first only to be hit standing there", () => {
    // in and out by 3 s would do, but for the 2 s it stands in the way
    const goal = stops([start, 0], [spot("in the way", -6.2, 1.3), 2], [spot("home", -7.7, 1.3), 0]);
    const { mixes: [mix], alone } = aroundWith(plan(), goal, read(crossing(2)), SETUP, false);
    expect(meetingsOf(alone, ROBOT, read(crossing(2)))[0]!.touches.some((t) => t.sure)).toBe(true);
    expect(mix!.best.near + mix!.best.touching).toBe(0);
    expect(mix!.best.route.stops[0]!.wait).toBeGreaterThan(1);
  });

  it("is safe where it ends too, until they are done", () => {
    const goal = stops([start, 0], [[spot("near", -6.2, 1.3), spot("far", -7.7, 0.3)], 0]);
    const { mixes: [mix], alone } = aroundWith(plan(), goal, read(crossing(9)), SETUP, false);
    expect(names(alone)).toEqual(["upper bump start", "near"]);
    expect(names(mix!.best.route)).toEqual(["upper bump start", "far"]);
    expect(waits(mix!.best.route)).toBe(0);
  });

  it("takes a slower way, or another spot, where waiting wouldn't help", () => {
    // parked between the two for good
    const parked = read({ name: "1", path: [[0, -4.6, 3.5, 0.05], [1, -6.2, 3.2, 0.05], [1.5, -6.2, 2.4, 0.05], [2, -6.2, 1.3, 0.05]] });
    const goal = stops([start, 0], [spot("a", -7.7, 1.3), 0]);
    const { mixes: [mix] } = aroundWith(plan([-6.2, -1.2]), goal, parked, SETUP, false);
    expect(mix!.best.near + mix!.best.touching).toBe(0);
    expect(mix!.best.route.driveSeconds).toBeGreaterThan(lineLeg(start, spot("a", -7.7, 1.3)).run.arriveSeconds + 0.5);
  });

  it("gives the least bad, and says so, when there is no way to miss one", () => {
    const parked = read({ name: "1", path: [[0, -4.6, 3.5, 0.1], [1, -6.2, 3, 0.1], [2, -6.2, 1.3, 0.1]] });
    const { mixes: [mix] } = aroundWith(plan(), stops([start, 0], [spot("a", -6.3, 1.3), 1]), parked, SETUP, false);
    expect(mix!.best.touching).toBeGreaterThan(0);
    expect(mix!.other).toBeNull();
  });

  it("starts on the line where no partner does, and drives to a first stop that isn't on it", () => {
    const r = aroundWith(plan(), stops([spot("upper shot", -5.6, 1.8, "score"), 1.5], [spot("a", -7, 0), 1]), read({ name: "1", path: [[0, -4.6, 1.3, 0.3], [1, -4.6, 1.3, 0.3]] }), SETUP, false);
    expect(r.addedStart).toBe(true);
    expect(names(r.mixes[0]!.best.route)[0]).not.toBe("upper bump start");
    expect(names(r.mixes[0]!.best.route).slice(1)).toEqual(["upper shot", "a"]);
  });

  it("fits an auto in the time, and gets the most fuel where they only could touch", () => {
    const goal: Goal = { kind: "auto", score: [spot("shot", -5.6, 1.3, "score")], pickup: [spot("pile", -7.6, 0, "pickup")], seconds: { score: 1, pickup: 1 }, limit: 15 };
    // by the pile for a while in the middle of auto, nearly near enough to touch
    const near = read({ name: "1", path: [[0, -4.6, 3.5, 0.1], [1, -5.5, 3.5, 0.1], [2, -6.6, 3.5, 0.1], [3, -7.6, 1.4, 0.3], [4, -7.6, 1.2, 0.3], [5.5, -7.6, 1.2, 0.3], [7, -7.6, 1.2, 0.3], [8, -6.5, 3.5, 0.1], [9, -5, 3.5, 0.1]] });
    const { mixes: [mix], alone } = aroundWith(plan(), goal, near, SETUP, false);
    expect(alone.seconds).toBeLessThanOrEqual(15);
    // points first: the most fuel is the best one, and the other is sure to keep clear
    expect(mix!.best.route.seconds).toBeLessThanOrEqual(15);
    expect(mix!.best.touching).toBe(0);
    expect(mix!.best.near).toBeGreaterThan(0);
    expect(mix!.other).toMatchObject({ near: 0, touching: 0 });
    expect(mix!.best.pickups).toBeGreaterThan(mix!.other!.pickups);
  });

  describe("to the middle first", () => {
    const [shot, pile, middle] = [spot("shot", -5.6, 1.3, "score"), spot("pile", -7.6, 0, "pickup"), spot("middle", 0, 1.3, "pickup")];
    const goal: Goal = { kind: "auto", score: [shot], pickup: [pile, middle], seconds: { score: 1, pickup: 1 }, limit: 15 };
    const depot = { ...FIELD_SPOTS.find((s) => s.name === "depot")! };
    const middleOnly: Goal = { ...goal, pickup: [middle] };
    /** Stands in the middle until `t`, then goes. */
    const inTheWay = (t: number) => read({ name: "1", path: [[0, -4.6, 3.5, 0.05], [1, -2, 3.5, 0.05], [2, 0, 1.3, 0.05], ...Array.from({ length: Math.ceil(t) - 2 }, (_, i) => [2 + ((i + 1) * (t - 2)) / (Math.ceil(t) - 2), 0, 1.3, 0.05]), [t + 1, 0, -3.5, 0.05]] });

    it("though another pickup is nearer, unless told it can be any, or there is no time", () => {
      const auto = (limit: number, anyFirst?: boolean) => names(autoThrough(plan(), [shot], [pile, middle], { score: 1, pickup: 1 }, limit, false, [{ spot: start, seconds: 0 }], anyFirst).routes[0]!);
      // the middle first takes longer, but there is time to empty a small pile and that part of the middle either way
      const small = (limit: number, anyFirst?: boolean) => names(autoThrough(plan(), [shot], [depot, middle], { score: 1, pickup: 1 }, limit, false, [{ spot: start, seconds: 0 }], anyFirst, 120).routes[0]!);
      expect(small(17).slice(0, 5)).toEqual([start.name, "middle", "shot", "depot", "shot"]);
      expect(auto(17, true)[1]).toBe("pile");
      expect(auto(5)).toEqual([start.name, "pile", "shot"]);
    });

    it("unless another first gets more fuel", () => {
      const of = (limit: number, anyFirst = false) => autoThrough(plan(), [shot], [pile, middle], { score: 1, pickup: 1 }, limit, false, [{ spot: start, seconds: 0 }], anyFirst).routes[0]!;
      const limits = Array.from({ length: 24 }, (_, i) => 8 + i * 0.5).map((limit) => ({ first: names(of(limit))[1], fuel: fuelOf(of(limit), 60), most: fuelOf(of(limit, true), 60) }));
      expect(limits.every((l) => l.fuel >= l.most - 2)).toBe(true);
      expect(new Set(limits.map((l) => l.first))).toEqual(new Set(["pile", "middle"]));
    });

    it("takes less time for less fuel, and cuts the last load to what there is time to score", () => {
      // 10 a second in, 5 a second out
      const times = { pickup: 3, score: 6 };
      const auto = (pickup: Spot[], limit: number, preload = 0, hopper = 30) => autoThrough(plan(), [shot], pickup, { pickup: (times.pickup * hopper) / 30, score: (times.score * hopper) / 30 }, limit, false, [{ spot: start, seconds: 0 }], true, hopper, preload).routes[0]!;
      const seconds = (r: Route) => r.stops.slice(1).map((s) => Number(s.seconds.toFixed(6)));
      // the depot has 24: 2.4 s and 4.8 s, not 3 and 6
      expect(seconds(auto([depot], 30))).toEqual([2.4, 4.8]);
      // nearly empty by the third time: the last 4
      expect(seconds(auto([depot], 30, 0, 10))).toEqual([1, 2, 1, 2, 0.4, 0.8]);
      // with 8 in it there is only room for 22: with the time, it shoots those first, 1.6 s, and then fills up
      const full = auto([pile], 14, 8);
      expect(names(full).slice(0, 4)).toEqual([start.name, "shot", "pile", "shot"]);
      expect(seconds(full).slice(0, 3)).toEqual([1.6, 3, 6]);
      // no time for a whole one
      const cut = auto([pile], 8);
      const [got] = loadsOf(cut, 30);
      expect(got).toBeGreaterThan(5);
      expect(got).toBeLessThan(30);
      expect(seconds(cut)).toEqual([got! / 10, got! / 5]);
      expect(cut.seconds).toBeLessThanOrEqual(8);
      expect(cut.seconds).toBeGreaterThan(8 - 0.3 - 1e-9);
      // beside a partner that is nowhere near but for a moment at our start's side, the same
      const far = read({ name: "1", path: [[0, -4.6, 3.5, 0.05], [1, -5.6, 1.3, 0.05], [2, -5.6, 3.5, 0.05]] });
      const goal: Goal = { kind: "auto", score: [shot], pickup: [pile], seconds: times, limit: 10, hopper: 30 };
      const beside = aroundWith(plan(), goal, far, SETUP, false).mixes[0]!.best;
      expect(beside.route.seconds).toBeLessThanOrEqual(10);
      expect(beside.fuel).toBe(loadsOf(beside.route, 30)[0]);
      const [, grabs, shoots] = beside.route.stops;
      expect([grabs!.seconds, shoots!.seconds]).toEqual([expect.closeTo(beside.fuel / 10, 6), expect.closeTo(beside.fuel / 5, 6)]);
    });

    it("goes to the depot once, as it is empty then, and as often as it takes with a small hopper", () => {
      const auto = (hopper: number, pickup: Spot[], limit = 20) => autoThrough(plan(), [shot], pickup, { score: 1, pickup: 1 }, limit, false, [{ spot: start, seconds: 0 }], false, hopper).routes[0]!;
      expect(loadsOf(auto(60, [depot]), 60)).toEqual([24]);
      expect(loadsOf(auto(10, [depot]), 10)).toEqual([10, 10, 4]);
      // further, and worth it: a load there is more than twice the depot's
      const both = auto(60, [depot, middle]);
      expect(names(both).filter((n) => n === "depot").length).toBeLessThanOrEqual(1);
      expect(loadsOf(both, 60).filter((n) => n === 60).length).toBeGreaterThanOrEqual(2);
      // beside a partner too
      const far = read({ name: "1", path: [[0, -4.6, 3.5, 0.05], [1, -5.6, 1.3, 0.05], [2, -5.6, 3.5, 0.05]] });
      const beside = aroundWith(plan(), { ...goal, pickup: [depot], limit: 20 }, far, SETUP, false).mixes[0]!.best;
      expect([beside.fuel, beside.pickups]).toEqual([24, 1]);
    });

    it("leaves the depot to a partner that picks up there", () => {
      // there and gone before we could be in its way
      const first = read({ name: "1", path: [[0, -4.6, 3.5, 0.05], [1, -7.4, 2.6, 0.05], [1.6, -7.4, 2.6, 0.05], [2.2, -7.4, 2.6, 0.05], [3, -7.4, 3.7, 0.05], [4, -5, 3.7, 0.05]] });
      const both: Goal = { ...goal, pickup: [depot, pile], hopper: 20, limit: 12 };
      const { mixes: [mix], alone } = aroundWith(plan(), both, first, SETUP, false);
      expect(names(alone)).toContain("depot");
      expect(names(mix!.best.route)).not.toContain("depot");
      expect(mix!.best.fuel).toBeGreaterThan(0);
    });

    it("scores what it starts with in a wait it has anyway, and is there no later for it", () => {
      const partners = inTheWay(5);
      const { route, near, touching } = aroundWith(plan(), middleOnly, partners, SETUP, false).mixes[0]!.best;
      expect([near, touching]).toEqual([0, 0]);
      expect(names(route).slice(1, 3)).toEqual(["shot", "middle"]);
      const there = (r: typeof route) => r.stops.slice(0, names(r).indexOf("middle")).reduce((t, s, i) => t + s.seconds + (s.wait ?? 0) + r.legs[i]!.run.arriveSeconds, 0);
      const straight = aroundWith(plan(), { kind: "stops", stops: [[{ spot: start, seconds: 0 }], [{ spot: middle, seconds: 1 }]] }, partners, SETUP, false).mixes[0]!.best.route;
      expect(waits(straight)).toBeGreaterThan(2);
      expect(there(route)).toBeLessThanOrEqual(there(straight) + 0.1);
    });

    it("only waits when there is no time to score", () => {
      // a second to shoot 8, and room for all there is either way
      const slow: Goal = { ...middleOnly, seconds: { score: 25, pickup: 1 }, hopper: 200, preload: 8, limit: 40 };
      const { route } = aroundWith(plan(), slow, inTheWay(2.5), SETUP, false).mixes[0]!.best;
      expect(names(route)[1]).toBe("middle");
      expect(waits(route)).toBeGreaterThan(0);
    });

    it("goes elsewhere first when it can't get to the middle clear of them", () => {
      const parked = read({ name: "1", path: [[0, -4.6, 3.5, 0.05], [1, -2, 3.5, 0.05], [2, 0, 1.3, 0.05]] });
      const { best, other } = aroundWith(plan(), goal, parked, SETUP, false).mixes[0]!;
      expect([best.near, best.touching]).toEqual([0, 0]);
      expect(names(best.route)[1]).toBe("pile");
      expect(other).toBeNull();
    });
  });

  it("ranks every mix of mirrored and not, with partners that hit each other last", () => {
    const partners = read(...mason.partners.filter((p) => p.name !== "5712"));
    const { mixes } = aroundWith(plan(), stops([start, 0], [spot("a", -5.6, 1.3), 1]), partners, SETUP, false, true);
    const said = mixes.map((m) => m.partners.map(partnerName).join(", "));
    expect([...said].sort()).toEqual(["7166 (mirrored), 8608", "7166 (mirrored), 8608 (mirrored)", "7166, 8608", "7166, 8608 (mirrored)"]);
    // on the same side the two hit each other, whichever side it is
    expect(said.slice(2).sort()).toEqual(["7166 (mirrored), 8608 (mirrored)", "7166, 8608"]);
  });
});

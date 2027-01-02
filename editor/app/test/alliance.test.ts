// A whole alliance planned together. The legs are straight lines at 2 m/s but for the last test, which uses the planner.

import { describe, expect, it } from "vitest";
import { DEFAULT_FIELD, DEFAULT_PATH_DEFAULTS, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS } from "../src/model/project.ts";
import { FIELD_SPOTS } from "../src/model/fieldPoints.ts";
import { Able, planAlliance, planTogether, unsureOf, type Member, type Together } from "../src/plan/alliance.ts";
import type { Ways } from "../src/plan/around.ts";
import { routePose } from "../src/plan/conflicts.ts";
import { poseOf, type Leg, type Setup } from "../src/plan/cycles.ts";
import { keepsRule } from "../src/plan/bumpRule.ts";
import { robotFrom } from "../src/plan/robot.ts";
import { stopsOf, waypointsOf } from "../src/plan/handout.ts";
import { partnerAt, readPartners } from "../src/plan/partners.ts";
import { TIMES_AS_LONG } from "../src/plan/pathTools.ts";
import type { Spot } from "../src/plan/spots.ts";

const ROBOT = DEFAULT_ROBOT_SETTINGS;
const SETUP: Setup = { robot: ROBOT, field: DEFAULT_FIELD, defaults: DEFAULT_PATH_DEFAULTS, sim: DEFAULT_SETTINGS.simPreview };
const LINE = -3.645;

/** At 2 m/s through the points; by the trench where it crosses the hub line as far out as that. */
function line(from: Spot, to: Spot, via: readonly (readonly [number, number])[] = []): Leg {
  const points = [[from.x, from.y] as const, ...via, [to.x, to.y] as const];
  const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1]));
  const arriveSeconds = lengths.reduce((a, b) => a + b, 0) / 2;
  const t = Array.from({ length: Math.ceil(arriveSeconds / 0.02) + 1 }, (_, i) => i * 0.02);
  const at = t.map((s) => {
    let [left, i] = [Math.min(s, arriveSeconds) * 2, 0];
    while (i < lengths.length - 1 && left > lengths[i]!) left -= lengths[i++]!;
    const k = Math.min(1, left / lengths[i]!);
    return [points[i]![0] + k * (points[i + 1]![0] - points[i]![0]), points[i]![1] + k * (points[i + 1]![1] - points[i]![1])] as const;
  });
  const over = at.find((p, i) => i > 0 && at[i - 1]![0] < LINE !== p[0] < LINE);
  const crosses = over ? [Math.abs(over[1]) < 2.6 ? "bump" : "trench"] : [];
  return { from, to, crosses, run: { t, x: at.map((p) => p[0]), y: at.map((p) => p[1]), heading: t.map(() => 0), bump: null, arriveSeconds } } as unknown as Leg;
}

/** Straight there, and by way of a bump and a trench when that crosses the hub line. */
function field(): Ways {
  const legs = new Map<string, Leg[]>();
  const ways = (a: Spot, b: Spot) => {
    const key = `${poseOf(a)} ${poseOf(b)}`;
    const side = Math.sign(a.y + b.y || 1);
    if (!legs.has(key)) legs.set(key, [line(a, b), ...(a.x < LINE !== b.x < LINE ? [line(a, b, [[LINE, side * 1.5]]), line(a, b, [[LINE, side * 3.4]])] : [])]);
    return legs.get(key)!;
  };
  return { fits: () => true, failed: [], ways, leg: (a, b) => ways(a, b)[0]! };
}

const named = (...names: string[]) => names.map((n) => FIELD_SPOTS.find((s) => s.name === n)! as Spot);
const member = (name: string, more: Partial<Member> = {}): Member => ({
  name, setup: SETUP, tool: "pathplanner", trench: "yes", bump: "yes", hopper: 30, preload: 8, seconds: { score: 1, pickup: 1 },
  score: named("upper shot", "lower shot", "front shot"), pickup: named("depot", "outpost", "upper middle", "middle", "lower middle"), ...more,
});
const plan = (members: Member[], fixed: Parameters<typeof planTogether>[1] = [], keepClear = false, mostSeconds?: number, limit = 16) => {
  const ways = field();
  return planTogether(members, fixed, limit, () => ways, keepClear, mostSeconds);
};

/** The nearest any two of them come, by their poses and nothing of conflicts.ts's: under a robot's width they touch. */
function nearest({ planned }: Together, fixed: Parameters<typeof planTogether>[1] = []): number {
  const at = [...planned.map((p) => routePose(p.route)), ...fixed.map((p) => (t: number) => partnerAt(p, t))];
  let least = Infinity;
  for (let t = 0; t < 20; t += 0.02) at.forEach((a, i) => at.slice(i + 1).forEach((b) => (least = Math.min(least, Math.hypot(a(t).x - b(t).x, a(t).y - b(t).y)))));
  return least;
}

/** What they all take from a place. */
const took = ({ planned }: Together, place: string) => planned.reduce((n, p) => n + (p.robot.takes![place] ?? 0), 0);

describe("an alliance's autos", () => {
  it("keeps all three planned robots apart, from their starts on", () => {
    const made = plan([member("1"), member("2"), member("3")]);
    expect(made.touching).toBe(0);
    expect(nearest(made)).toBeGreaterThan(ROBOT.bumperWidthMeters);
    expect(new Set(made.planned.map((p) => p.route.stops[0]!.spot.name)).size).toBe(3);
    expect(made.meetings.map((m) => m.with)).toEqual(["1 and 2", "1 and 3", "2 and 3"]);
    expect(made.planned.every((p) => p.route.seconds <= 16)).toBe(true);
    expect(made.fuel).toBe(made.planned.reduce((n, p) => n + p.fuel, 0));
    expect(made.orders).toEqual({ tried: 6, of: 6 });
  }, 60_000);

  it("shares a depot between three, and no more than it has", () => {
    const only = { pickup: named("depot"), hopper: 10 };
    const made = plan([member("1", only), member("2", only), member("3", { pickup: named("depot", "outpost"), hopper: 10 })], [], false, undefined, 20);
    expect(took(made, "depot")).toBe(24);
    expect(took(made, "outpost")).toBeLessThanOrEqual(24);
    expect(made.fuel).toBe(3 * 8 + took(made, "depot") + took(made, "outpost"));
    expect(made.touching).toBe(0);
    // with it empty, one is left with what it starts with
    const last = plan([member("1", { ...only, hopper: 24 }), member("2", { ...only, hopper: 24 })], [], false, undefined, 20);
    expect(last.planned.map((p) => p.fuel).sort()).toEqual([32, 8]);
  }, 60_000);

  it("counts no fuel that is scored after the time: with none for a pickup, it scores what it starts with", () => {
    const far = { pickup: named("upper middle", "lower middle") };
    const made = plan([member("1", far), member("2", far)], [], false, undefined, 4);
    expect(made.planned.map((p) => [p.fuel, p.late, p.route.seconds <= 4])).toEqual([[8, false, true], [8, false, true]]);
    expect(made.fuel).toBe(16);
    const [never] = plan([member("1")], [], false, undefined, 0.1).planned;
    expect(never).toMatchObject({ fuel: 0, late: true });
  }, 60_000);

  it("plans two round one that keeps its auto, which takes what it takes", () => {
    const fixed = readPartners([{ name: "3", path: [[0, -4.6, -3.4, 0.2], [1.2, -6.2, -3.3, 0.2], [2.4, -7.6, -3.3, 0.2], [3.6, -7.6, -3.3, 0.2], [4.8, -7.6, -3.3, 0.2]], fuel: [{ from: 1, to: 2, scored: 12, low: 9, high: 15, runs: 4 }] }], ROBOT, DEFAULT_FIELD, -4.267);
    const made = plan([member("1"), member("2")], fixed);
    expect(made.touching).toBe(0);
    expect(nearest(made, fixed)).toBeGreaterThan(ROBOT.bumperWidthMeters);
    expect(took(made, "outpost")).toBe(0);
    expect(made.planned.map((p) => p.route.stops[0]!.spot.name)).not.toContain("lower trench start");
    expect(made.meetings.map((m) => m.with)).toEqual(["1 and 2", "1 and 3", "2 and 3"]);
  }, 60_000);

  it("never sends a robot a way it can't go, and says which nobody is sure of", () => {
    const crossed = (made: Together) => new Set(made.planned.flatMap((p) => p.route.legs.flatMap((l) => l.crosses)));
    expect(crossed(plan([member("1", { trench: "no" })]))).toEqual(new Set(["bump"]));
    expect(crossed(plan([member("1", { bump: "no" })]))).toEqual(new Set(["trench"]));
    const home = plan([member("1", { bump: "no", trench: "no" })]);
    expect(crossed(home)).toEqual(new Set());
    expect(home.fuel).toBeGreaterThan(8);
    const [unsure] = plan([member("1", { trench: "no", bump: "unsure" })]).planned;
    expect(unsureOf(unsure!)).toEqual(["bump"]);
  }, 60_000);

  it("takes longer to drive with another path tool", () => {
    const [a, b] = named("upper shot", "depot");
    const drive = (tool: Member["tool"]) => new Able(field(), { trench: "yes", bump: "yes", tool }).leg(a!, b!)!.run;
    expect(drive("pathplanner").arriveSeconds / drive("myelin").arriveSeconds).toBeCloseTo(TIMES_AS_LONG.pathplanner, 6);
    expect(drive("pathplanner").t.at(-1)! / drive("myelin").t.at(-1)!).toBeCloseTo(TIMES_AS_LONG.pathplanner, 6);
    expect(TIMES_AS_LONG.choreo).toBeGreaterThan(1);
    expect(TIMES_AS_LONG.choreo).toBeLessThan(TIMES_AS_LONG.pathplanner);
  });

  it("comes near no other when asked to keep clear, and stops early when it is late", () => {
    const clear = plan([member("1"), member("2")], [], true);
    expect(clear.near).toBe(0);
    const late = plan([member("1"), member("2")], [], false, 0);
    expect(late.orders).toEqual({ tried: 1, of: 2 });
    expect(late.planned).toHaveLength(2);
  }, 60_000);

  it("lets one robot have its own way over the bump, and the other none", () => {
    const ruled = { ...SETUP, robot: robotFrom({ bumpCornerFirst: true, bumpMetersPerSecond: 2.5 }) };
    const only = { pickup: named("upper middle", "lower middle"), score: named("upper shot", "lower shot"), trench: "no" } as const;
    const made = planAlliance([member("1", { ...only, setup: ruled }), member("2", only)], [], 12);
    const [ours, theirs] = made.planned.map((p) => p.route.legs);
    expect(ours!.length).toBeGreaterThan(1);
    expect(ours!.some((l) => l.crosses.length > 0)).toBe(true);
    for (const l of ours!) {
      expect(l.crosses).not.toContain("trench");
      if (l.crosses.length === 0) continue;
      expect(l.bumpLimit).toBeLessThanOrEqual(2.5);
      expect(keepsRule(l.run, ruled.robot, DEFAULT_FIELD, true)).toBe(true);
    }
    expect(theirs!.some((l) => !keepsRule(l.run, ruled.robot, DEFAULT_FIELD, true))).toBe(true);
  }, 60_000);

  it("gives times and waypoints to type in, and keeps to what a robot can with the real planner", () => {
    const { planned: [p] } = planAlliance([member("1", { trench: "no", pickup: named("upper middle"), score: named("upper shot") })], [], 12);
    for (const l of p!.route.legs) {
      expect(l.crosses).not.toContain("trench");
      const { x, y } = l.analysis.stations;
      x.forEach((v, i) => i > 0 && x[i - 1]! < LINE !== v < LINE && expect(Math.abs(y[i]!)).toBeLessThan(2.6));
      const typed = waypointsOf(l);
      expect(typed).toHaveLength(l.spec.waypoints.length);
      expect([typed[0]!.x, typed.at(-1)!.x]).toEqual([l.from.x, l.to.x]);
      expect(typed.every((w) => [w.x, w.y, w.direction, w.heading].every(Number.isFinite))).toBe(true);
    }
    const stops = stopsOf(p!.route);
    expect(stops[0]).toMatchObject({ does: "start", from: 0 });
    expect(stops[1]!.from).toBeCloseTo(stops[0]!.to + p!.route.legs[0]!.run.arriveSeconds, 9);
    expect(stops.at(-1)!.to).toBeCloseTo(p!.route.seconds, 9);
  }, 60_000);
});

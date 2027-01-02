// A robot that has to take the bump corner first with its intake behind, held to a speed there, planned and driven for real.

import { afterAll, describe, expect, it } from "vitest";
import { FIELD_SPOTS } from "../src/model/fieldPoints.ts";
import { DEFAULT_FIELD, DEFAULT_PATH_DEFAULTS, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS, type RobotSettings } from "../src/model/project.ts";
import { counted, FITS_SECONDS, headingsOver, NEAR_TIE_SECONDS, SIDES, type Side } from "../src/plan/bumpRule.ts";
import { countsAs, Planning, type Leg } from "../src/plan/cycles.ts";
import { turnsOf } from "../src/plan/handout.ts";
import { robotFrom, robotInWords } from "../src/plan/robot.ts";
import type { Spot } from "../src/plan/spots.ts";
import { mayStartAt, startsOnLine } from "../src/plan/startLine.ts";
import { readAnswers } from "../src/plan/whatIf.ts";
import { bumpsOf } from "../src/sim/bump.ts";

const plans: Planning[] = [];
afterAll(() => plans.forEach((p) => p.close()));
const planFor = (robot: RobotSettings, fitsTrench?: boolean) => {
  const p = new Planning({ robot, field: DEFAULT_FIELD, defaults: DEFAULT_PATH_DEFAULTS, sim: DEFAULT_SETTINGS.simPreview, fitsTrench });
  plans.push(p);
  return p;
};
const spot = (name: string) => FIELD_SPOTS.find((s) => s.name === name)! as Spot;
const overBump = (legs: readonly Leg[]) => legs.filter((l) => l.crosses.includes("bump"));
const DEGREES = 180 / Math.PI;

/** Each moment of the simulated run with a wheel on a ramp, by the four wheels' own places and nothing of bumpRule.ts's. */
function onRamp(l: Leg, robot: RobotSettings) {
  const { x, y, heading } = l.run;
  const wheels = [45, 135, 225, 315].map((d) => d / DEGREES);
  return x.flatMap((_, i) => {
    const on = wheels.some((w) => {
      const [wx, wy] = [x[i]! + robot.config.moduleRadiusMeters * Math.cos(heading[i]! + w), y[i]! + robot.config.moduleRadiusMeters * Math.sin(heading[i]! + w)];
      return bumpsOf(DEFAULT_FIELD).some((b) => Math.abs(wx - b.x) < b.halfLengthMeters && Math.abs(wy - b.y) < b.halfWidthMeters);
    });
    return on ? [{ heading: heading[i]!, speed: i > 0 ? Math.hypot(x[i]! - x[i - 1]!, y[i]! - y[i - 1]!) / (l.run.t[i]! - l.run.t[i - 1]!) : 0 }] : [];
  });
}

/** How far the intake's side is from pointing straight back along the drive, degrees: 45 is corner first. */
function intakeFromBehind(heading: number, side: Side, way: number): number {
  const points = heading + { front: 0, left: 90, back: 180, right: -90 }[side] / DEGREES;
  return Math.acos(-way * Math.cos(points)) * DEGREES;
}

describe("a robot that has to take the bump corner first", () => {
  for (const side of ["front", "left"] as const) {
    it(`goes over turned 45 degrees with its intake (${side}) behind, out and back`, () => {
      const robot = robotFrom({ bumpCornerFirst: true, intakeSide: side });
      const plan = planFor(robot);
      for (const [from, to, way] of [["lower shot", "middle", 1], ["upper shot", "upper middle", 1], ["middle", "lower shot", -1], ["upper middle", "upper shot", -1]] as const) {
        const legs = overBump(plan.ways(spot(from), spot(to)));
        expect(legs.length).toBeGreaterThan(0);
        for (const l of legs) {
          const on = onRamp(l, robot);
          expect(on.length).toBeGreaterThan(5);
          for (const { heading } of on) expect(Math.abs(intakeFromBehind(heading, side, way) - 45)).toBeLessThan(3);
          // and a partner is told where to turn
          expect(turnsOf(l).length).toBeGreaterThanOrEqual(2);
        }
      }
    }, 60_000);
  }

  it("turns the way that is less far", () => {
    // both 45 and -45 would do on the way back, and it faces 45 as it picks up there
    const [leg] = overBump(planFor(robotFrom({ bumpCornerFirst: true })).ways(spot("upper middle"), spot("upper shot")));
    for (const { heading } of onRamp(leg!, DEFAULT_ROBOT_SETTINGS)) expect(heading * DEGREES).toBeCloseTo(45, 0);
  }, 60_000);

  it("counts the time it takes to turn", () => {
    const quickest = (robot: RobotSettings) => overBump(planFor(robot).ways(spot("upper shot"), spot("upper middle")))[0]!.run.arriveSeconds;
    expect(quickest(robotFrom({ bumpCornerFirst: true }))).toBeGreaterThan(quickest(DEFAULT_ROBOT_SETTINGS) + 0.2);
  }, 60_000);

  it("keeps to the speed given for the bump, with the heading or without", () => {
    for (const bumpCornerFirst of [true, false]) {
      const robot = robotFrom({ bumpCornerFirst, bumpMetersPerSecond: 2 });
      const plan = planFor(robot);
      for (const l of overBump([...plan.ways(spot("lower shot"), spot("middle")), ...plan.ways(spot("middle"), spot("lower shot"))])) {
        expect(l.bumpLimit).toBeLessThanOrEqual(2);
        expect(Math.max(...onRamp(l, robot).map((o) => o.speed))).toBeLessThan(2.15);
      }
    }
  }, 60_000);

  it("is never flat out over the bump with no speed given", () => {
    const plan = planFor(robotFrom({ bumpCornerFirst: true }));
    for (const l of overBump(plan.ways(spot("middle"), spot("front shot")))) expect(l.bumpLimit).not.toBeNull();
  }, 60_000);

  it("goes by the trench in a near tie, and over the bump where that is really quicker or the trench is too low", () => {
    const robot = robotFrom({ bumpCornerFirst: true });
    const driven = (arriveSeconds: number, by: "bump" | "trench") => ({ run: { arriveSeconds }, crosses: [by] }) as unknown as Leg;
    const nearer = (bump: number, trench: number, r: RobotSettings) => (countsAs(driven(bump, "bump"), { robot: r }) < countsAs(driven(trench, "trench"), { robot: r }) ? "bump" : "trench");
    expect(nearer(2, 2 + NEAR_TIE_SECONDS * 0.9, robot)).toBe("trench");
    expect(nearer(2, 2 + NEAR_TIE_SECONDS * 1.1, robot)).toBe("bump");
    // others just take the quicker
    expect(nearer(2, 2.05, DEFAULT_ROBOT_SETTINGS)).toBe("bump");
    expect(counted(["bump", "bump"], { robot })).toBeCloseTo(2 * NEAR_TIE_SECONDS, 9);
    // a team that says it fits goes by the trench for more than a near tie
    expect(counted(["bump", "trench"], { robot, fitsTrench: true })).toBe(FITS_SECONDS);

    expect(planFor(robot).leg(spot("upper shot"), spot("upper middle"))!.crosses).toEqual(["trench"]);
    expect(planFor(robot).leg(spot("middle"), spot("lower shot"))!.crosses).toEqual(["bump"]);
    const tall = planFor(robot, false).leg(spot("upper shot"), spot("upper middle"))!;
    expect(tall.crosses).toEqual(["bump"]);
    for (const { heading } of onRamp(tall, robot)) expect(Math.abs(intakeFromBehind(heading, "front", 1) - 45)).toBeLessThan(3);
  }, 60_000);

  it("starts turned for the bump, over the line and off the bump", () => {
    const robot = robotFrom({ bumpCornerFirst: true });
    const starts = startsOnLine(robot, DEFAULT_FIELD);
    expect(starts.every((s) => mayStartAt(s, robot, DEFAULT_FIELD))).toBe(true);
    for (const s of starts) {
      if (s.name.includes("trench")) expect(s.heading).toBe(0);
      else expect(intakeFromBehind(s.heading, "front", 1)).toBeCloseTo(45, 6);
    }
    expect(startsOnLine(DEFAULT_ROBOT_SETTINGS, DEFAULT_FIELD).every((s) => s.heading === 0)).toBe(true);
  });
});

describe("the rule for the bump", () => {
  it("has the intake 45 degrees from straight behind, whichever side it is on", () => {
    for (const side of SIDES) for (const way of [1, -1]) for (const h of headingsOver(side, way)) expect(intakeFromBehind(h, side, way)).toBeCloseTo(45, 6);
    expect(headingsOver("front", 1).map((h) => Math.round(h * DEGREES)).sort()).toEqual([-135, 135]);
    expect(headingsOver("front", -1).map((h) => Math.round(h * DEGREES)).sort()).toEqual([-45, 45]);
  });

  it("is each robot's own, kept when another answer changes, and said", () => {
    const ours = robotFrom({ bumpCornerFirst: true, intakeSide: "back", bumpMetersPerSecond: 2.5 });
    expect(robotFrom({ weightPounds: 120 }, ours).bump).toEqual({ cornerFirst: "back", maxMetersPerSecond: 2.5 });
    expect(robotFrom({ bumpCornerFirst: false }, ours).bump).toEqual({ cornerFirst: undefined, maxMetersPerSecond: 2.5 });
    expect(robotFrom({})).not.toHaveProperty("bump");
    expect(robotInWords(ours)).toMatch(/corner first, with its intake \(back\) behind, at most 2.5 m\/s over the bump/);
    expect(readAnswers({ bumpCornerFirst: true, intakeSide: "left", bumpMetersPerSecond: 2 })).toEqual({ bumpCornerFirst: true, intakeSide: "left", bumpMetersPerSecond: 2 });
    expect(readAnswers({ bumpCornerFirst: "yes", intakeSide: "top", bumpMetersPerSecond: -1 })).toEqual({});
  });
});

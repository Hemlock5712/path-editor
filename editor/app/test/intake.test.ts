// A robot that is longer with its intake out: its whole outline keeps clear, it backs off a spot by the wall, and starts legal.

import { afterAll, describe, expect, it } from "vitest";
import { BUMPERS } from "../../core/src/index.ts";
import { FIELD_SPOTS } from "../src/model/fieldPoints.ts";
import { DEFAULT_FIELD, DEFAULT_PATH_DEFAULTS, DEFAULT_SETTINGS } from "../src/model/project.ts";
import { meetingsOf } from "../src/plan/conflicts.ts";
import { Planning } from "../src/plan/cycles.ts";
import type { Partner } from "../src/plan/partners.ts";
import { othersOf, robotFrom, sheetOf } from "../src/plan/robot.ts";
import type { Spot } from "../src/plan/spots.ts";
import { mayStartAt, startsOnLine } from "../src/plan/startLine.ts";

const EIGHT = 8 * 0.0254;
const plain = robotFrom({});
const long = robotFrom({ intakeOutInches: 8 });
const plans: Planning[] = [];
afterAll(() => plans.forEach((p) => p.close()));
const planFor = (robot: typeof plain) => {
  const p = new Planning({ robot, field: DEFAULT_FIELD, defaults: DEFAULT_PATH_DEFAULTS, sim: DEFAULT_SETTINGS.simPreview });
  plans.push(p);
  return p;
};
const spot = (name: string) => FIELD_SPOTS.find((s) => s.name === name)! as Spot;

describe("the intake out", () => {
  it("is at the front unless they say, and 0 is none", () => {
    expect(long.intakeOut).toEqual({ side: "front", meters: EIGHT });
    expect(robotFrom({ intakeOutInches: 8, intakeSide: "back" }).intakeOut!.side).toBe("back");
    expect(robotFrom({ intakeOutInches: 0 }, long).intakeOut).toBeUndefined();
    expect(robotFrom({}, long).intakeOut).toEqual(long.intakeOut);
  });

  it("keeps its whole outline off everything, all the way", () => {
    const plan = planFor(long);
    const start = startsOnLine(long, DEFAULT_FIELD)[0]!;
    expect(mayStartAt(start, long, DEFAULT_FIELD)).toBe(true);
    const legs = [[start, spot("upper middle")], [spot("upper middle"), spot("upper shot")], [spot("upper shot"), spot("depot")]].map(([a, b]) => plan.leg(a!, b!)!);
    const boxes = DEFAULT_FIELD.obstacles.map(({ polygon }) => [Math.min(...polygon.map((p) => p[0])), Math.max(...polygon.map((p) => p[0])), Math.min(...polygon.map((p) => p[1])), Math.max(...polygon.map((p) => p[1]))] as const);
    for (const { analysis: { stations: s }, spec } of legs) {
      // the robot project has no such outline
      expect(spec.startFootprint).toBe(BUMPERS);
      for (let i = 0; i < s.s.length; i++) {
        const [c, d] = [Math.cos(s.heading[i]!), Math.sin(s.heading[i]!)];
        for (let u = -0.425; u <= 0.425 + EIGHT + 1e-9; u += (0.85 + EIGHT) / 20) {
          for (const v of [-0.425, 0, 0.425]) {
            const [x, y] = [s.x[i]! + u * c - v * d, s.y[i]! + u * d + v * c];
            expect(Math.abs(x) < 8.27 && Math.abs(y) < 4.035 && !boxes.some(([x0, x1, y0, y1]) => x > x0 && x < x1 && y > y0 && y < y1)).toBe(true);
          }
        }
      }
    }
    // the depot's spot leaves 4 cm in front of the intake, and the least is 5
    expect(legs[2]!.to.x).toBeCloseTo(-7.59, 5);
    expect(planFor(plain).leg(spot("upper shot"), spot("depot"))!.to.x).toBe(-7.6);
  }, 60_000);

  it("reaches a partner the bumpers don't", () => {
    const at = (x: number): Partner => ({ name: "1", mirrored: false, path: Array.from({ length: 21 }, (_, i) => ({ t: i / 10, x, y: 0, off: 0 })), lengthMeters: 0.8, widthMeters: 0.8, fuel: [] }) as unknown as Partner;
    const leg = planFor(plain).leg(spot("upper shot"), spot("depot"))!;
    const still = { ...leg, run: { ...leg.run, arriveSeconds: 0 } };
    const route = { stops: [{ spot: spot("upper shot"), seconds: 1 }, { spot: spot("depot"), seconds: 0 }], legs: [still], seconds: 1 } as never;
    const { x, y, heading } = spot("upper shot");
    const ahead = (m: number) => { const p = at(0); return { ...p, path: p.path.map((q) => ({ ...q, x: x + m * Math.cos(heading), y: y + m * Math.sin(heading) })) }; };
    const sure = (robot: typeof plain, m: number) => meetingsOf(route, robot, [ahead(m)])[0]!.touches.some((t) => t.sure && t.from < 0.5);
    expect([sure(plain, 0.95), sure(long, 0.95), sure(long, -0.95)]).toEqual([false, true, false]);
  });

  it("is one of the game's answers, which are kept apart from the rest", () => {
    const answers = { holds: 30, fitsTrench: true, intakeOutInches: 8, weightPounds: 100 };
    expect(sheetOf(answers)).toEqual({ holds: 30, fitsTrench: true, intakeOutInches: 8 });
    expect(othersOf(answers)).toEqual({ weightPounds: 100 });
  });
});

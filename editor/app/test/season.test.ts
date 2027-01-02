// A new game is one file: a made-up one, unlike 2026's in every way the planner asks about, plans with nothing else changed.

import "../../core/src/rustInNode.ts";
import { describe, expect, it, vi } from "vitest";
import type { FieldDoc } from "../src/model/project.ts";
import type { Season } from "../src/season/season.ts";

const MADE_UP = vi.hoisted(
  (): Season => ({
    year: 2099,
    game: "MADE UP",
    lengthMeters: 14,
    widthMeters: 7,
    obstacles: [{ name: "pillar", polygon: [[-1.5, -0.5], [-0.5, -0.5], [-0.5, 0.5], [-1.5, 0.5]] }],
    spots: [
      { name: "goal", kind: "score", x: -5, y: 1, heading: 0 },
      { name: "rack", kind: "pickup", x: -5, y: -2, heading: 0 },
      { name: "pile", kind: "pickup", x: 1, y: 2, heading: 0 },
    ],
    farSpots: [],
    bumps: [],
    roofs: [],
    crossing: null,
    startLine: { from: -4.1, to: -4, places: [{ name: "left start", y: 2, atBump: false }, { name: "right start", y: -2, atBump: false }] },
    pieces: { stores: { rack: 5 }, middle: { reach: 2, parts: [{ name: "pile", above: -Infinity, holds: 9 }] }, inWords: "", mostPreload: 1, pickupPerSecond: 2, middleFirstWorth: 0 },
    robot: { holds: { ask: "", usual: 4 }, scoresPerSecond: { ask: "", usual: 2 }, fitsTrench: { ask: "", usual: true }, intakeOutInches: { ask: "", usual: 0 } },
  }),
);
vi.mock("../src/season/current.ts", () => ({
  SEASON: MADE_UP,
  seasonOf: (f: Pick<FieldDoc, "lengthMeters" | "widthMeters">) => (f.lengthMeters === MADE_UP.lengthMeters && f.widthMeters === MADE_UP.widthMeters ? MADE_UP : null),
}));

const { FIELD_POINTS, FIELD_SPOTS } = await import("../src/model/fieldPoints.ts");
const { DEFAULT_FIELD, DEFAULT_PATH_DEFAULTS, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS } = await import("../src/model/project.ts");
const { findAuto, findCycles } = await import("../src/plan/cycles.ts");
const { gapsOf, withArms } = await import("../src/plan/field.ts");
const { leftAt, loadsOf, NO_LOADS } = await import("../src/plan/fuel.ts");
const { mayStartAt, startsOnLine } = await import("../src/plan/startLine.ts");
const { bumpsOf } = await import("../src/sim/bump.ts");

const setup = { robot: DEFAULT_ROBOT_SETTINGS, field: DEFAULT_FIELD, defaults: DEFAULT_PATH_DEFAULTS, sim: DEFAULT_SETTINGS.simPreview };
const of = (kind: string) => FIELD_SPOTS.filter((s) => s.kind === kind);

describe("another game", () => {
  it("is the field a new project starts with, its places and its starting line", () => {
    expect([DEFAULT_FIELD.lengthMeters, DEFAULT_FIELD.obstacles.map((o) => o.name)]).toEqual([14, ["pillar"]]);
    expect(FIELD_POINTS.map((p) => p.id)).toEqual(["field-goal", "field-rack", "field-pile"]);
    const starts = startsOnLine(setup.robot, DEFAULT_FIELD);
    expect(starts.map((s) => s.name)).toEqual(["left start", "right start"]);
    for (const s of starts) expect(mayStartAt(s, setup.robot, DEFAULT_FIELD)).toBe(true);
    expect(bumpsOf(DEFAULT_FIELD)).toEqual([]);
    expect(withArms(DEFAULT_FIELD)).toBe(DEFAULT_FIELD);
    expect(gapsOf(DEFAULT_FIELD, 4).every((g) => g.roof === null && g.bump === null)).toBe(true);
  });

  it("has its cycles planned, round what stands on it and over nothing", () => {
    const { cycles, failed } = findCycles(of("score"), of("pickup"), { ...setup, fitsTrench: false });
    expect(failed).toEqual([]);
    expect(cycles.map((c) => c.pickup.name).sort()).toEqual(["pile", "rack"]);
    for (const c of cycles) for (const leg of [c.out, c.back]) expect([leg.crosses, leg.run.ok]).toEqual([[], true]);
  });

  it("has its best auto, with no more than its own places hold", () => {
    const { routes } = findAuto(of("score"), of("pickup"), { score: 2, pickup: 2 }, 15, setup, false, false, 4, 1);
    const best = routes[0]!;
    expect(best.stops[0]!.spot.name).toMatch(/ start$/);
    expect(best.stops[1]!.spot.name).toBe("pile");
    expect(best.seconds).toBeLessThanOrEqual(15);
    expect([leftAt(NO_LOADS, "rack"), leftAt(NO_LOADS, "pile"), leftAt(NO_LOADS, "depot")]).toEqual([5, 9, 0]);
    const trips = { stops: ["goal", "rack", "goal", "rack", "goal"].map((n) => ({ spot: FIELD_SPOTS.find((s) => s.name === n)!, seconds: 0 })), legs: [] };
    expect(loadsOf(trips as never, 4)).toEqual([4, 1]);
  });
});

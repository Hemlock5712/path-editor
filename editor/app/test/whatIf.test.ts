// What-ifs: what the field has in the way, and what comparing them says.

import { beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_FIELD, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS } from "../src/model/project.ts";
import { MOST_PRELOAD } from "../src/plan/fuel.ts";
import { casesOf, compare, type Compared, type Job } from "../src/plan/compare.ts";
import type { Setup } from "../src/plan/cycles.ts";
import { gapsOf } from "../src/plan/field.ts";
import { whatIfItems } from "../src/plan/items.ts";
import { FIELD_SPOTS } from "../src/model/fieldPoints.ts";
import { mayStartAt } from "../src/plan/startLine.ts";
import { NOTHING_CHANGED, readWhatIfs, setupOf, type WhatIf } from "../src/plan/whatIf.ts";

const BASE: Setup = { robot: DEFAULT_ROBOT_SETTINGS, field: DEFAULT_FIELD, defaults: DEFAULT_SETTINGS.pathDefaults, sim: DEFAULT_SETTINGS.simPreview };
const SECONDS = { score: 1.5, pickup: 1 };
const spots = (...names: string[]) => FIELD_SPOTS.filter((s) => names.includes(s.name));
const what = (name: string, part: Partial<WhatIf>): WhatIf => ({ ...NOTHING_CHANGED, name, ...part });
const cases = (whatIfs: readonly WhatIf[], withCurrent = true, pickup = spots("upper middle")) => casesOf(whatIfs, withCurrent, BASE, { all: FIELD_SPOTS, score: spots("upper shot", "lower shot"), pickup }, SECONDS);
const run = (whatIfs: readonly WhatIf[], job: Job = { kind: "pickups" }, withCurrent = true, pickup = spots("upper middle")) => compare(cases(whatIfs, withCurrent, pickup), job);

it("finds the ways through from the field's shapes", () => {
  const gaps = gapsOf(DEFAULT_FIELD, 2.5);
  expect(gaps.map((g) => g.name).sort()).toEqual(["blue lower bump", "blue lower trench", "blue upper bump", "blue upper trench", "lower bump", "lower trench", "upper bump", "upper trench"]);
  const trench = gaps.find((g) => g.name === "upper trench")!;
  expect(trench.widthMeters / 0.0254).toBeCloseTo(50.34, 1);
  expect(trench.roof!.heightMeters / 0.0254).toBeCloseTo(22.25, 2);
  expect(trench.bump).toBeNull();
  // the wall runs on past a trench, but the gap is where the arm is
  expect(trench.x).toBeCloseTo(-3.645, 2);
  expect(gaps.find((g) => g.name === "lower bump")).toMatchObject({ roof: null, bump: { heightMeters: 0.1651 } });
  // a field with nothing on it has none
  expect(gapsOf({ ...DEFAULT_FIELD, obstacles: [] }, 2.5)).toEqual([]);
});

it("doesn't let an auto that isn't done in the time win on fuel", () => {
  const slow = what("Slow", { maxMetersPerSecond: 1 });
  const auto = (limit: number): Job => ({ kind: "auto", limit, once: false, anyFirst: false });
  const { comparison: one } = run([slow], auto(5));
  const [asItIs, late] = one.rows[0]!.cells;
  expect(asItIs!.seconds).toBeLessThanOrEqual(5);
  expect(asItIs!.fuel).toBeGreaterThan(0);
  expect(late!.seconds).toBeGreaterThan(5);
  expect(late).toMatchObject({ fuel: 0, late: true });
  expect(one.best).toBe("Most fuel: As it is.");
  expect(one.findings[0]).toMatch(/less fuel than "As it is"\. It takes longer than there is/);
  const { comparison: none } = run([slow], auto(2));
  expect(none.best).toBe("No auto is done in the time. Quickest: As it is.");
}, 60_000);

describe("ways blocked", () => {
  const tall = { heightInches: 30 };
  let made: Compared;
  beforeAll(() => {
    made = run([
      what("Bump blocked", { blocked: ["upper bump"] }),
      what("Too tall", { robot: tall }),
      what("Both", { robot: tall, blocked: ["Upper bump"] }),
      what("Shut in", { robot: tall, blocked: ["upper bump", "lower bump"] }),
    ], { kind: "pickups" }, true, spots("upper middle", "depot"));
  }, 60_000);

  it("goes round, says how, and never gets quicker for something in the way", () => {
    const [open, blocked, high, both, shut] = made.comparison.rows.find((r) => r.label === "upper middle")!.cells.map((c) => c!);
    expect(open!.why).toEqual([]);
    expect(blocked!.why[0]).toBe("goes by the upper trench, not the upper bump");
    expect(blocked!.seconds!).toBeGreaterThan(open!.seconds!);
    // nothing it did went under the arm
    expect(high).toMatchObject({ seconds: open!.seconds, why: [] });
    expect(both!.why[0]).toBe("goes by the lower bump, not the upper bump");
    expect(both!.seconds!).toBeGreaterThan(blocked!.seconds!);
    expect(shut!.seconds).toBeNull();
    expect(made.comparison.columns.map((c) => c.cutOff)).toEqual([0, 0, 0, 0, 1]);
  });

  it("says so in words, and has each to play with who is parked there", () => {
    const { findings } = made.comparison;
    expect(findings).toHaveLength(4);
    // one that can't do a trip doesn't hide what the others lose on it
    expect(findings[0]).toMatch(/^Bump blocked: 0\.\d+ s slower than "As it is" over 2 trips\. Most at upper middle/);
    expect(findings[3]).toBe('Shut in: can\'t get to upper middle. About the same as "As it is" over the other trip.');
    expect(made.comparison.columns.map((c) => c.total === null)).toEqual([false, false, false, false, true]);
    const items = whatIfItems(made);
    const middle = items.filter((i) => i.title.endsWith("upper middle"));
    expect(middle.map((i) => i.title)).toEqual(["As it is, upper middle", "Bump blocked, upper middle", "Too tall, upper middle", "Both, upper middle"]);
    expect(middle.map((i) => i.whatIf!.parked.length)).toEqual([0, 1, 0, 1]);
    expect(items[0]!.legs.every((l) => l.save === null)).toBe(true);
  });
});

it("doesn't let a slower robot win by a luckier path, and says why it is slower", () => {
  const { comparison } = run([what("Slow", { maxMetersPerSecond: 2.5 }), what("Heavy", { robot: { weightPounds: 170 } }), what("The same", {})]);
  const [is, slow, heavy, same] = comparison.columns.map((c) => c.total!);
  expect(slow).toBeGreaterThan(is! + 0.3);
  expect(heavy).toBeGreaterThan(is! - 0.05); // the tyres are the limit, so weight hardly shows
  expect(same).toBe(is);
  expect(comparison.rows[0]!.cells[1]!.why.join()).toMatch(/reaches 2\.\d m\/s, not/);
  expect(comparison.findings[0]).toMatch(/^Slow: [\d.]+ s slower than "As it is"/);
  expect(comparison.findings[2]).toMatch(/^The same: about the same as "As it is"/);
}, 60_000);

it("compares autos and given stops, with no robot of the user's when there is none yet", () => {
  const two = [what("Quick intake", { pickupSeconds: 0.5 }), what("Slow intake", { pickupSeconds: 4 })];
  const made = run(two, { kind: "auto", limit: 16, once: false }, false);
  const auto = made.comparison;
  expect(auto.columns.map((c) => c.name)).toEqual(["Quick intake", "Slow intake"]);
  const [quick, slow] = auto.rows[0]!.cells;
  expect(quick!.pickups).toBeGreaterThan(slow!.pickups);
  // from the line, which isn't a pickup: a pickup and a score for each trip
  for (const { route } of made.played) {
    expect(mayStartAt(route.stops[0]!.spot, BASE.robot, DEFAULT_FIELD)).toBe(true);
    expect(route.stops.slice(1).map((s) => s.spot.kind)).toEqual(Array.from({ length: (route.stops.length - 1) / 2 }, () => ["pickup", "score"]).flat());
  }
  expect(quick!.pickups).toBe((made.played[0]!.route.stops.length - 1) / 2);
  // whole loads, but for a last one there is no time for all of
  expect(quick!.fuel).toBeGreaterThan(60 * (quick!.pickups - 1) - MOST_PRELOAD);
  expect(quick!.fuel).toBeLessThanOrEqual(60 * quick!.pickups);
  expect(quick!.fuel).toBeGreaterThan(slow!.fuel);
  const sizes = run([what("Small", { hopper: 40 }), what("Big", { hopper: 80 })], { kind: "auto", limit: 9, once: false }, false).comparison;
  expect(sizes.best).toBe("Most fuel: Big.");
  expect(sizes.columns[1]!.changes).toEqual(["holds 80 fuel"]);
  expect(auto.findings).toEqual([expect.stringMatching(/^Slow intake: \d+ less fuel than "Quick intake"/)]);
  const stops = ["upper shot", "upper middle"].map((n) => spots(n).map((spot) => ({ spot, seconds: 0 })));
  expect(run([what("Tired", { tired: true })], { kind: "stops", stops, once: false }).comparison.rows[0]!.cells[1]!.seconds).toBeGreaterThan(1);
}, 60_000);

it("changes only what a what-if says, and parks robots of the user's own size", () => {
  const small = setupOf(what("Small", { robot: { lengthInches: 26 }, blocked: ["depot", { x: 1, y: 0 }] }), BASE, FIELD_SPOTS);
  expect(small.robot.bumperWidthMeters).toBeCloseTo(26 * 0.0254);
  expect(small.robot.config.driveGearRatio).toBe(BASE.robot.config.driveGearRatio);
  const [, at] = small.field.obstacles.slice(-2);
  expect(at!.polygon[1]![0] - at!.polygon[0]![0]).toBeCloseTo(BASE.robot.bumperLengthMeters);
  expect(() => cases([what("Where", { blocked: ["moon"] })])).toThrow(/nowhere called "moon".*"upper bump"/);
  expect(() => cases([what("Where", { pickup: ["moon"] })])).toThrow(/no spot called "moon"/);
});

it("reads what-ifs from the other side, leaving out what isn't right", () => {
  const [w] = readWhatIfs([{ name: "  A  ", robot: { weightPounds: 90, heightInches: "tall", motor: "steam" }, blocked: ["upper bump", 4, { x: 1, y: 2 }], pickupSeconds: 900, tired: "yes" }, 3]);
  expect(w).toEqual({ name: "A", robot: { weightPounds: 90 }, tired: false, blocked: ["upper bump", { x: 1, y: 2 }] });
});

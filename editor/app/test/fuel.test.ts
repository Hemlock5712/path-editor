// What an auto scores, and what other robots leave.

import { describe, expect, it } from "vitest";
import mason from "./fixtures/partners_mason.json" with { type: "json" };
import { DEFAULT_FIELD, DEFAULT_ROBOT_SETTINGS } from "../src/model/project.ts";
import { FIELD_SPOTS } from "../src/model/fieldPoints.ts";
import { fuelOf, goneTo, leftAt, loadsOf, NO_LOADS, scoredBy, shootsPerSecond, takesOf } from "../src/plan/fuel.ts";
import type { Route } from "../src/plan/cycles.ts";
import { mirrorPartner, readPartners, type Burst, type GivenPartner } from "../src/plan/partners.ts";

const read = (...given: GivenPartner[]) => readPartners(given, DEFAULT_ROBOT_SETTINGS, DEFAULT_FIELD, -4.267);
const route = (...names: string[]) => ({ stops: names.map((n) => ({ spot: FIELD_SPOTS.find((s) => s.name === n)!, seconds: 1 })), legs: [] }) as unknown as Route;
const burst = (scored: number, more: Partial<Burst> = {}): Burst => ({ from: 5, to: 7, scored, low: scored - 5, high: scored + 9, runs: 6, ...more });
/** From the line to a place, there for a while, and off it. */
const goesTo = (x: number, y: number, seconds = 2): GivenPartner => ({ name: "1", path: [[0, -4.6, y, 0.2], [1, x, y, 0.2], [1 + seconds / 2, x, y, 0.2], [1 + seconds, x, y, 0.2], [2 + seconds, -5, y, 0.2]] });

describe("fuel", () => {
  it("has room for less while it holds what it starts with, until it scores that", () => {
    const from = { spot: { name: "start", kind: "point", x: -4.7, y: 1.3, heading: 0 }, seconds: 0 };
    const first = { stops: [from, ...route("upper middle", "upper shot", "upper middle", "upper shot").stops], legs: [] } as unknown as Route;
    expect(loadsOf(first, 30, NO_LOADS, 8)).toEqual([22, 30]);
    expect(loadsOf(route("upper shot", "upper middle", "upper shot"), 30, NO_LOADS, 8)).toEqual([30]);
  });

  it("reads how fast a robot shoots from its bursts", () => {
    expect(shootsPerSecond([{ from: 4, to: 8, scored: 20 }, { from: 15, to: 17, scored: 10 }])).toBeCloseTo(5, 9);
    expect(shootsPerSecond([])).toBeNull();
    expect(shootsPerSecond([{ from: 4, to: 4, scored: 20 }])).toBeNull();
  });

  it("runs out at the depot and outpost, and in each part of the middle", () => {
    expect(loadsOf(route("upper shot", "depot", "upper shot", "depot", "upper shot"), 60)).toEqual([24, 0]);
    expect(loadsOf(route("upper shot", "depot", "upper shot", "depot", "upper shot"), 20)).toEqual([20, 4]);
    expect(loadsOf(route("upper shot", "upper middle", "upper shot", "upper middle", "upper shot", "upper middle", "upper shot", "middle", "upper shot"), 50)).toEqual([50, 50, 20, 50]);
  });

  it("isn't scored when the route ends with it aboard", () => {
    expect(fuelOf(route("upper shot", "depot", "upper shot", "upper middle"), 60)).toBe(24);
  });

  it("is gone where a partner stops to pick up, and not where it only drives by", () => {
    const [stops] = read(goesTo(-7.6, -3.3));
    expect(takesOf(stops!)).toEqual({ from: { outpost: 24 }, unsure: [] });
    expect(loadsOf(route("upper shot", "outpost", "lower shot"), 60, goneTo([stops!]))).toEqual([0]);
    expect(Object.keys(takesOf(mirrorPartner(read(goesTo(-7.6, -1.93))[0]!)).from)).toEqual(["depot"]);
    expect(takesOf(read(goesTo(-5.9, 1.93))[0]!).from).toEqual({});
  });

  it("is less in the middle by what a partner scores from there, or a usual load with no shots tracked", () => {
    const sweeps = goesTo(0, -2.5);
    const left = (fuel?: readonly Burst[] | null) => leftAt(goneTo(read({ ...sweeps, fuel })), "lower middle");
    expect(left([burst(30), burst(18)])).toBe(120 - (48 - 8));
    expect([left(), left([]), left(null)]).toEqual([60, 60, 60]);
    // no more than there is, by however many
    expect(leftAt(goneTo([...read({ ...sweeps, fuel: [burst(100)] }), ...read({ ...sweeps, fuel: [burst(100)] })]), "lower middle")).toBe(0);
    expect(goneTo([])).toEqual(NO_LOADS);
  });

  it("isn't taken as gone from where nobody saw, but that is said", () => {
    const [p] = read({ name: "1", path: [[0, -4.6, -3, 0.2], [1, -5.6, -3, 0.2], [4, -5.6, -3, 0.2]] });
    expect(takesOf(p!)).toEqual({ from: {}, unsure: ["outpost"] });
  });

  it("finds where the Mason partners pick up", () => {
    const [a, b] = read(...mason.partners.filter((p) => p.name !== "5712"));
    expect(takesOf(a!).from).not.toHaveProperty("outpost");
    expect(takesOf(b!).from).toMatchObject({ outpost: 24 });
  });

  it("adds up a partner's bursts, and doesn't make any up", () => {
    const [p, none] = read({ ...goesTo(0, 0), fuel: [burst(23), burst(10)] }, { ...goesTo(0, 2), name: "2" });
    expect(scoredBy(p!)).toEqual({ scored: 33, low: 23, high: 51 });
    expect(scoredBy(none!)).toBeNull();
    expect(() => read({ ...goesTo(0, 0), fuel: [burst(-1)] })).toThrow(/"1", fuel 1: .*0 or more/);
    expect(() => read({ ...goesTo(0, 0), fuel: [burst(9, { to: 1 })] })).toThrow(/ends at 1 s, before it starts at 5 s/);
  });
});

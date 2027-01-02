// Autos run together. The paths here are made up, so who meets whom is known.

import { describe, expect, it } from "vitest";
import type { Partner } from "../src/plan/partners.ts";
import { filledIn, later, meetingsIn, otherSide, runTogether, sharedIn, together, troubleIn, type Asked, type RunAuto } from "../src/plan/together.ts";
import { FIELD_SPOTS } from "../src/model/fieldPoints.ts";

const auto = (team: string, id: string, points: readonly (readonly [number, number, number])[], fuel: number | null = 20, runs = 3): RunAuto => {
  const robot: Partner = { name: team, mirrored: false, path: filledIn(points).map(([t, x, y]) => ({ t: t!, x: x!, y: y!, off: 0.4 })), lengthMeters: 0.85, widthMeters: 0.85, fuel: fuel === null ? [] : [{ from: 14, to: 18, scored: fuel, low: fuel, high: fuel, runs: 1 }] };
  return { id, team, robot, runs, scored: fuel === null ? null : { mid: fuel, low: fuel / 2, high: 2 * fuel }, wait: 0 };
};
/** Stands still all auto. */
const stands = (team: string, x: number, y: number, fuel = 20, id = `${team} ${x} ${y}`) => auto(team, id, [[0, x, y], [20, x, y]], fuel);
/** Crosses y = 0 at x, 3 s in. */
const crosses = (team: string, x: number, fuel = 20) => auto(team, `${team} crosses`, [[0, x, 3], [1, x, 2], [2, x, 1], [3, x, 0], [4, x, -1], [5, x, -2], [6, x, -3]], fuel);
const ask = (robots: Asked["robots"], more: Partial<Asked> = {}) => runTogether({ robots, rankBy: "fuel", allow: "close", oneEach: false, most: 10, ...more });
const teams = (a: ReturnType<typeof ask>) => a.sets.map((s) => s.autos.map((x) => x.team).join(" "));

describe("autos run together", () => {
  it("tells colliding, corners that could touch, and clear apart, and says when and where", () => {
    const at = (y: number) => together([stands("1", -6, 0), stands("2", -6, y)]);
    expect([at(0.5), at(1), at(1.5)].map((t) => t.verdict)).toEqual(["collides", "close", "clear"]);
    const t = together([crosses("1", -6), stands("2", -6, 0)]);
    // 0.85 m before it is there, at 1 m/s
    expect(t.pairs[0]!.from).toBeCloseTo(2.2, 1);
    expect(t.pairs[0]!.collides).toBeCloseTo(1.7, 1);
    expect(troubleIn(t)[0]).toMatch(/^1 and 2 collide at 2\.2 s, .*for 1\.[67] s\.$/);
    const [m] = meetingsIn(t);
    expect(m!.of).toEqual([0, 1]);
    expect(m!.touches.some((x) => x.sure && x.from > 2 && x.to < 4)).toBe(true);
  });

  it("says who mustn't be late", () => {
    // 2 is out of the way just before 1 gets there
    const away = auto("2", "away", [[0, -6, 0], [1.8, -6, 0], [2.8, -4, 0], [20, -4, 0]]);
    const t = together([crosses("1", -6), away]);
    expect(t.verdict).not.toBe("collides");
    expect(troubleIn(t)[0]).toMatch(/they collide if 2 is half a second late/);
  });

  it("ranks the sets that keep clear by what they score, and leaves the others out", () => {
    const [low, high] = [stands("3", 0, 3, 5, "low"), stands("3", -6, 0.2, 50, "high")];
    const a = ask([[stands("1", -6, 0)], [stands("2", 0, 0)], [low, high]]);
    expect(a.counts).toEqual({ clear: 1, close: 0, collides: 1 });
    expect(a.sets.map((s) => s.autos[2]!.id)).toEqual(["low"]);
    expect(a.sets[0]!.fuel).toBe(45);
    expect(ask([[stands("1", -6, 0)], [stands("2", 0, 0)], [low, high]], { allow: "collides" }).sets[0]!.autos[2]!.id).toBe("high");
  });

  it("takes any team in an open place, each set of teams once, and no team twice", () => {
    const ours = [stands("1", -6, 0), stands("1", -6, 3, 10)];
    const all = [...ours, stands("2", 0, 0, 30), stands("3", 0, 3, 40), stands("3", 0, 0, 90), stands("4", -6, 0.1, 99)];
    expect(teams(ask([ours, all], { oneEach: true }))).toEqual(["1 3", "1 4", "1 2"]);
    const two = ask([ours, all, all], { oneEach: true });
    expect(new Set(teams(two).map((s) => s.split(" ").sort().join(" "))).size).toBe(two.sets.length);
    expect(two.sets.every((s) => new Set(s.autos.map((x) => x.team)).size === 3)).toBe(true);
  });

  it("ranks by other things too", () => {
    const [near, far] = [auto("2", "near", [[0, -6, 1.5], [20, -6, 1.5]], 40, 1), auto("2", "far", [[0, 0, 3], [20, 0, 3]], 20, 9)];
    const first = (rankBy: Asked["rankBy"]) => ask([[stands("1", -6, 0)], [near, far]], { rankBy }).sets[0]!.autos[1]!.id;
    expect([first("fuel"), first("low"), first("room"), first("runs")]).toEqual(["near", "near", "far", "far"]);
  });

  it("counts a depot once", () => {
    const depot = FIELD_SPOTS.find((s) => s.name === "depot")!;
    const t = together([stands("1", depot.x, depot.y - 0.6, 24), stands("2", depot.x, depot.y + 0.6, 24)]);
    expect([t.shared, t.fuel]).toEqual([24, 24]);
    expect(sharedIn(t)).toEqual(["1 and 2 both pick up at the depot, which has 24: 24 fewer counted."]);
  });

  it("finds the least change that frees a set that would score more", () => {
    const leaves = auto("2", "leaves", [[0, -6, 0], [3, -6, 0], [4, -4, 0], [20, -4, 0]], 60);
    const { fixes, sets } = ask([[crosses("1", -6)], [leaves]]);
    expect(sets).toEqual([]);
    expect(fixes[0]).toMatchObject({ who: 0, mirrored: false });
    expect(fixes[0]!.wait).toBeGreaterThan(0);
    expect(fixes[0]!.after.verdict).not.toBe("collides");
    // one that is in the way from the start: no wait helps
    expect(ask([[stands("1", -6, 0)], [stands("2", -6, 0.2)]]).fixes).toEqual([]);
  });

  it("starts later with less scored, and runs from the other side", () => {
    const a = crosses("1", -6);
    // shoots 14 to 18 s: 4 s later it has 2 of its 4 s left
    expect(later(a, 4).scored!.mid).toBeCloseTo(10, 6);
    expect(later(a, 1).scored!.mid).toBe(20);
    expect(later(a, 1).robot.path.slice(0, 2)).toMatchObject([{ t: 0, y: 3 }, { t: 1, y: 3 }]);
    expect(otherSide(a).robot).toMatchObject({ mirrored: true, path: [{ y: -3 }, {}, {}, {}, {}, {}, {}] });
  });
});

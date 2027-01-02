import { describe, expect, it } from "vitest";
import { DEFAULT_FIELD as FIELD } from "../src/model/project.ts";
import { autosOf } from "../src/plan/scoutedAutos.ts";
import { fetchEvent, matchIn, resultsIn, type Frames, type Meta } from "../src/plan/visionScout.ts";
import { EVENT_ZIP, match, MATCHES, through } from "./madeUpEvent.ts";

/** The autos in a match. */
const runsIn = (m: Meta, f: Frames) => {
  const found = matchIn(m, f, FIELD);
  return typeof found === "string" ? found : found.runs;
};

describe("FRC Vision Scout's matches", () => {
  it("come out in the robot's own frame, whichever side it was on, by the clock on screen", () => {
    const runs = [MATCHES[0]!, MATCHES[1]!].map(([m, f]) => (runsIn(m, f) as Exclude<ReturnType<typeof runsIn>, string>)[0]!);
    for (const r of runs) {
      expect(r.path[0]).toEqual([0, -4.7, 3.4, 0.4]);
      for (const [t, x, y] of r.path) expect(Math.hypot(x - through(1)(t)[0], y - through(1)(t)[1])).toBeLessThan(0.06);
      expect([r.trench, r.bump]).toEqual([2, 0]);
      // 20 over four shots, in two goes
      expect(r.fuel).toEqual([[13.5, 14.5, 15, 7.5, 22.5], [18, 18, 5, 2.5, 7.5]]);
    }
  });

  it("leave out robots nobody is sure of, and a field that runs the other way", () => {
    const [m, f] = match("qm9", [{ team: "99904", red: true, auto: through(1), id: "U" }, { team: null, red: false, auto: through(1) }, { team: "99905", red: false, auto: through(1), seen: (t) => t < 5 }]);
    expect(runsIn(m, f)).toEqual([]);
    expect(runsIn(...match("qm9", [{ team: "99904", red: true, auto: through(1) }], { flipped: true }))).toBe("no telling which way its field runs");
  });

  it("keep a stretch nobody saw as a hole, and are less sure of a start that was filled in", () => {
    const [m, f] = match("qm9", [{ team: "99904", red: true, auto: through(1), seen: (t) => t > 0.8 && !(t > 6 && t < 9) }]);
    const [r] = runsIn(m, f) as Exclude<ReturnType<typeof runsIn>, string>;
    expect(r!.path[0]![3]).toBeGreaterThan(1.5);
    expect(r!.path.some(([t]) => t > 6.1 && t < 8.9)).toBe(false);
  });

  it("keep the whole match of each named robot, with its shots, the same from either side", () => {
    const [red, blue] = [MATCHES[0]!, MATCHES[1]!].map(([m, f]) => (matchIn(m, f, FIELD) as Exclude<ReturnType<typeof matchIn>, string>).drives);
    expect(red!.map((d) => d.team)).toEqual(["99901", "99902"]);
    expect(red![0]!.cm.slice(0, 2)).toEqual([-470, 340]);
    expect(red![0]!.cm.length).toBe(2 * 42); // 21 s of video
    expect(red![0]!.shots).toEqual([[27, 1, 0], [28, 1, 0], [29, 1, 0], [36, 1, 0]]);
    red![0]!.cm.forEach((v, i) => expect(Math.abs(v! - blue![0]!.cm[i]!)).toBeLessThanOrEqual(1));
  });

  it("have how they came out: each alliance's score without fouls, and what each of its robots scored", () => {
    const [m] = match("qm9", [{ team: "99904", red: true, auto: through(1) }, { team: "99905", red: true, auto: through(1) }]);
    const red = { teams: [99904, 99905, 99906], score: 150, foul_points: 12 };
    const tables = { ...m.tables, scouting_summary: m.tables.scouting_summary!.map((s) => ({ ...s, auto_fuel_est: 20, auto_fuel_low: 10, auto_fuel_high: 30 })) };
    const over: Meta = { ...m, tables, tba: { time: 1, red, blue: { teams: [1, 2, 3], score: -1 } } };
    // not played yet for blue, and nobody followed the third
    expect(resultsIn(over)).toEqual([{ match: "qm9", teams: ["99904", "99905", "99906"], score: 138, fuel: [60, 60, null] }]);
    expect(resultsIn({ ...over, launches_false_slots: ["R1"] } as Meta)[0]!.fuel).toEqual([null, 60, null]);
    expect(resultsIn(m)).toEqual([]);
  });

  it("are put together by auto, the other side's with it", async () => {
    const event = await fetchEvent("2026fake", FIELD, null, async () => new Response(new Uint8Array(EVENT_ZIP)));
    expect([event.matches, event.left]).toEqual([4, []]);
    const [most, ...rest] = autosOf(event, "99901");
    expect(most).toMatchObject({ matches: ["qm1", "qm2", "qm3"], mirrored: 1, getsThrough: { trench: { seen: "yes", times: 6 }, bump: { seen: "unsure", times: 0 } } });
    expect(rest.map((a) => a.matches)).toEqual([["qm4"]]);
    expect(autosOf(event, "1")).toEqual([]);
  });

  it("score the average of both sides, and go as another run did where nobody saw them", () => {
    const run = (name: string, flip: number, fuel: number, hidden: boolean) => ({
      team: "7", match: name, alliance: "red" as const, at: Number(name.slice(2)), trench: 0, bump: 0, fuel: [[5, 6, fuel, fuel, fuel]] as const,
      // out to the middle and back, curving round the hub
      path: Array.from({ length: 41 }, (_, i) => i / 2).filter((t) => !hidden || t <= 8 || t >= 13).map((t) => [t, -4.7 + 4 * Math.sin((Math.PI * t) / 20), flip * (3 - 2 * Math.sin((Math.PI * t) / 10)), 0.4] as const),
    });
    const [auto, ...rest] = autosOf({ kept: 5, results: [], event: "2026fake", changed: "", matches: 3, left: [], drives: [], runs: [run("qm1", -1, 100, false), run("qm2", 1, 40, true), run("qm3", 1, 40, true)] }, "7");
    expect(rest).toEqual([]);
    expect(auto).toMatchObject({ mirrored: 1, scored: { mid: 60, low: 40, high: 100 } });
    const at = auto!.path.find(([t]) => t === 10.5)!;
    expect(at[1]).toBeCloseTo(-4.7 + 4 * Math.sin((Math.PI * 10.5) / 20), 1);
    expect(Math.max(...auto!.path.slice(1).map((p, i) => p[0]! - auto!.path[i]![0]!))).toBeLessThanOrEqual(0.5);
  });
});

import { describe, expect, it } from "vitest";
import { DEFAULT_FIELD as FIELD } from "../src/model/project.ts";
import { DRIVE_STEP, drivesWhen, playedDefense, teamMap, type Drive, type When } from "../src/plan/teamMap.ts";

/** A drive through places, each a step apart; null where nobody saw it. */
const drive = (match: string, places: readonly (readonly [number, number] | null)[], shots: Drive["shots"] = []): Drive => ({ team: "99901", match, alliance: "red", fuel: { auto: null, teleop: [30, 20, 40] }, at: Number(match.slice(2)), cm: places.flatMap((p) => (p ? [100 * p[0], 100 * p[1]] : [null, null])), shots });
const HOME = [-6, 0] as const;
const auto = Array.from({ length: 40 }, () => HOME);
const trip = [HOME, [-4.6, 3.4], [-2, 3.4], [0, 3], [0, 2.6], [-2, -1.2], [-4.6, -1.2], HOME] as const;

describe("a team's map", () => {
  it("shares out its time, and keeps auto apart", () => {
    const m = teamMap("99901", [drive("qm2", [...auto, ...trip]), drive("qm1", [...auto, ...trip]), { ...drive("qm3", trip), team: "99902" }], FIELD);
    expect(m.matches).toEqual(["qm1", "qm2"]);
    expect([m.auto.time, m.teleop.time]).toEqual([{ own: 1, middle: 0, far: 0 }, { own: 0.5, middle: 0.5, far: 0 }]);
    // every second seen is somewhere on the map
    const all = (h: readonly number[]) => h.reduce((a, b) => a + b, 0);
    expect(all(m.auto.heat)).toBeCloseTo(20, 0);
    expect(all(m.teleop.heat)).toBeCloseTo(trip.length * DRIVE_STEP, 0);
    const top = m.auto.heat.indexOf(Math.max(...m.auto.heat));
    expect((top % m.columns) * 0.25 - FIELD.lengthMeters / 2).toBeCloseTo(HOME[0], 0);
    expect(Math.floor(top / m.columns) * 0.25 - FIELD.widthMeters / 2).toBeCloseTo(HOME[1], 0);
  });

  it("finds its trips by the gaps it took and where it went", () => {
    const { teleop } = teamMap("99901", [drive("qm1", [...auto, ...trip, ...trip]), drive("qm2", [...auto, ...trip])], FIELD);
    expect([teleop.trips, teleop.gaps]).toEqual([3, { "upper trench": 3, "upper bump": 0, "lower bump": 3, "lower trench": 0 }]);
    expect(teleop.routes).toMatchObject([{ out: "upper trench", to: "upper middle", back: "lower bump", times: 3, matches: 2 }]);
  });

  it("counts no trip for waiting on the line, or through a gap nobody saw", () => {
    const waiting = Array.from({ length: 20 }, (_, i) => [i % 2 ? -3.4 : -3.8, 3.4] as const);
    const unseen = [HOME, null, null, null, null, [0, 2], [0, 1.5], [-2, -1.2], [-4.6, -1.2], HOME] as const;
    const { teleop } = teamMap("99901", [drive("qm1", [...auto, HOME, ...waiting, HOME, ...unseen])], FIELD);
    expect([teleop.trips, teleop.gaps["upper trench"], teleop.gaps["upper bump"], teleop.gaps["lower bump"]]).toEqual([0, 0, 0, 1]);
    expect(teleop.seen).toBeCloseTo(28 / 32, 1);
  });

  it("finds who likely played defense, and who faced it", () => {
    const far = Array.from({ length: 80 }, () => [6, 0] as const);
    const home = Array.from({ length: 80 }, () => HOME);
    const robot = (team: string, match: string, alliance: Drive["alliance"], places: typeof far | typeof home, shots: Drive["shots"] = []): Drive => ({ ...drive(match, [...auto, ...places], shots), team, alliance });
    const defender = robot("1", "qm1", "red", far);
    const drives = [defender, robot("2", "qm1", "red", home), robot("3", "qm1", "blue", home), robot("3", "qm2", "blue", home)];
    expect(drives.map((d) => playedDefense(d, FIELD))).toEqual([true, false, false, false]);
    // one that shoots or passes from there has another reason to be, and with no shots tracked nobody can say
    for (const shots of [[[50, 11, 0]], [[50, 0, 11]], null] as const) expect(playedDefense({ ...defender, shots }, FIELD)).toBe(false);
    expect(playedDefense({ ...defender, cm: defender.cm.slice(0, 180) }, FIELD)).toBe(false);
    const who = (when: When) => drivesWhen(drives, when, FIELD).map((d) => `${d.team} ${d.match}`);
    expect([who("all").length, who("played"), who("faced"), who("neither")]).toEqual([4, ["1 qm1"], ["3 qm1"], ["2 qm1", "3 qm2"]]);
    expect(teamMap("1", drives, FIELD)).toMatchObject({ defense: ["qm1"], teleop: { fuel: [30, 20, 40] }, auto: { fuel: null } });
  });

  it("says where it shot from, or that nobody tracked it", () => {
    const shot = teamMap("99901", [drive("qm1", [...auto, ...trip], [[3, 4, 0], [40, 9, 0], [43, 0, 5]])], FIELD);
    expect([shot.auto.scored, shot.teleop.scored, shot.teleop.passed]).toEqual([[[-6, 0, 4]], [[-6, 0, 9]], [[0, 3, 5]]]);
    expect(teamMap("99901", [drive("qm1", trip, null)], FIELD).auto.scored).toBeNull();
  });
});

import { expect, it } from "vitest";
import { DEFAULT_FIELD as FIELD } from "../src/model/project.ts";
import { eventTable, onAlliances } from "../src/plan/eventTable.ts";
import type { Drive } from "../src/plan/teamMap.ts";

const at = (x: number) => Array.from({ length: 120 }, () => [100 * x, 0]).flat();
const robot = (team: string, match: string, alliance: Drive["alliance"], auto: number | null, teleop: number | null, x = -6): Drive =>
  ({ team, match, alliance, at: 0, cm: at(x), shots: [[60, 0, 4]], fuel: { auto: auto === null ? null : [auto, auto, auto], teleop: teleop === null ? null : [teleop, teleop, teleop] } });

it("compares every team, and each with itself facing likely defense", () => {
  const drives = [
    robot("1", "qm1", "red", 10, 100), robot("1", "qm2", "red", 20, 60), robot("1", "qm3", "red", null, 90),
    robot("2", "qm2", "blue", 0, 0, 6),
    robot("3", "sf1m1", "red", 50, 200),
  ];
  const result = (match: string, ...teams: string[]) => ({ match, teams, score: 1, fuel: [] });
  const { rows, defense, alliances } = eventTable(drives, [result("sf1m1", "3", "1", "4"), result("sf1m1", "6", "7", "8"), result("sf5m1", "3", "1", "5"), result("qm1", "1", "2", "6")], FIELD);
  expect(rows.map((r) => r.team)).toEqual(["3", "1", "2"]);
  expect(rows[1]).toEqual({
    team: "1", matches: 3, auto: { value: 15, matches: 2 }, teleop: { value: 250 / 3, matches: 3 }, total: { value: 95, matches: 2, least: { value: 80, match: "qm2" }, most: { value: 110, match: "qm1" }, usually: [80, 110] }, passes: { value: 4, matches: 3 },
    defended: [], facing: { value: 60, matches: 1 }, without: { value: 95, matches: 2 },
  });
  expect(rows[2]!.defended).toEqual(["qm2"]);
  // with a spare that came in, and no qualification partners
  expect(alliances.map((a) => a.map((r) => `${r.team}:${r.matches}`).sort())).toEqual([["6:1", "7:1", "8:1"], ["1:2", "3:2", "4:1", "5:1"]]);
  expect(defense).toEqual({ change: 60 / 95 - 1, teams: 1, less: 1, matches: 1 });
});

it("counts four robots to an alliance only at a world championship division", () => {
  expect(["2026cur", "2026mimas", "2026micmp"].map(onAlliances)).toEqual([32, 24, 24]);
});

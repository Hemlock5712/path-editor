import { describe, expect, it } from "vitest";
import { predictionWords, predictor } from "../src/plan/predict.ts";
import { fetchMatches, fetchNames, matchName, trackedMatches } from "../src/plan/statbotics.ts";
import { colourFor, fetchColours, PALETTE } from "../src/plan/teamColours.ts";
import type { Result } from "../src/plan/visionScout.ts";

const result = (teams: string, score: number, ...fuel: (number | null)[]): Result => ({ match: "qm1", teams: teams.split(" "), score, fuel });

describe("a predicted score", () => {
  // what is left after the fuel: 30 and 50
  const { expected, predict } = predictor({ results: [result("1 2 3", 230, 100, 60, 40), result("4 5 6", 170, 40, 40, 40), result("1 7 8", 900, 120, null, 10)] });

  it("is what each robot was seen scoring, and what alliances there score besides", () => {
    expect(expected("1")).toEqual({ points: 110, matches: 2 });
    expect(expected("7")).toBeNull();
    const { score, win } = predict(["1", "2", "3"], ["4", "5", "6"]);
    expect(score).toEqual({ ours: 250, theirs: 160 });
    expect(win).toBeGreaterThan(0.8);
    expect(predict(["4", "5", "6"], ["1", "2", "3"]).win).toBeCloseTo(1 - win!, 6);
    expect(predictionWords(predict(["4", "5", "6"], ["1", "2", "3"]))).toMatch(/^160 to 250, opponents win 8\d%$/);
  });

  it("needs three robots a side that were seen scoring, and is never sure", () => {
    expect(predict(["1", "2"], ["4", "5", "6"])).toEqual({ score: { ours: null, theirs: 160 }, win: null });
    expect(predict(["1", "2", "7"], ["4", "5", "6"]).win).toBeNull();
    expect(predictionWords(predict([], []))).toBe("");
    const sure = predictor({ results: [result("1 2 3", 600, 200, 200, 200), result("4 5 6", 3, 1, 1, 1)] }).predict(["1", "2", "3"], ["4", "5", "6"]);
    expect(predictionWords(sure)).toBe("600 to 3, our alliance wins over 95%");
  });
});

describe("a team's colour", () => {
  it("is its own where that can be seen and told apart, brighter if it is dark, or else one of ours", () => {
    expect(colourFor(["#000759", "#d4af37"], [])).toBe("#d4af37");
    expect(colourFor(["#22d3ee"], ["#22d3ee"])).not.toBe("#22d3ee");
    expect(colourFor(["#000000", "#ffffff"], [])).toBe(PALETTE[0]);
    const maroon = colourFor(["#500000"], []);
    expect(parseInt(maroon.slice(1, 3), 16)).toBeGreaterThan(200);
    expect(maroon).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("is never another's, with six alike", () => {
    const taken: string[] = [];
    for (let i = 0; i < 6; i++) taken.push(colourFor(["#0000ff", "#ff0000"], taken, i < 3 ? 0 : 3));
    expect(new Set(taken).size).toBe(6);
  });

  it("and its name are asked of others, who may not know it", async () => {
    const colours = await fetchColours(["1", "2"], async (url) => (expect(String(url)).toContain("?team=1&team=2"), Response.json({ teams: { "1": { colors: { primaryHex: "#102030", secondaryHex: "red" } }, "2": { colors: null } } })));
    expect(colours).toEqual({ "1": ["#102030"], "2": [] });
    expect(await fetchNames("2026fake", async () => Response.json([{ team: 1, team_name: "One" }, { team: 2, team_name: null }]))).toEqual({ "1": "One" });
    await expect(fetchNames("2026fake", async () => new Response("", { status: 500 }))).rejects.toThrow("500");
  });
});

describe("an event's matches", () => {
  const scheduled = (key: string, red: number[], blue: number[]) => ({ key: `2026fake_${key}`, alliances: { red: { team_keys: red }, blue: { team_keys: blue } } });

  it("are in the order they are played, without playoffs nobody is in yet", async () => {
    const given = [scheduled("f1m2", [1, 2, 3], [4, 5, 6]), scheduled("sf10m1", [1, 2, 3], [4, 5, 6]), scheduled("sf2m1", [1, 2, 3], [4, 5, 6]), scheduled("qm10", [1, 2, 3], [4, 5, 6]), scheduled("qm9", [4, 5, 6], [1, 2, 3]), scheduled("f1m3", [], [])];
    const matches = await fetchMatches("2026fake", async () => Response.json(given));
    expect(matches.map((m) => matchName(m.match))).toEqual(["Qual 9", "Qual 10", "Playoff 2", "Playoff 10", "Final 2"]);
    expect(matches[0]).toEqual({ match: "qm9", red: ["4", "5", "6"], blue: ["1", "2", "3"] });
  });

  it("are those that were tracked when there is no asking", () => {
    expect(trackedMatches([result("1 2 3", 1), result("4 5 6", 1)])).toEqual([{ match: "qm1", red: ["1", "2", "3"], blue: ["4", "5", "6"] }]);
    expect(trackedMatches([result("1 2 3", 1)])).toEqual([]);
  });
});

// Two alliances put together by hand, from a made-up event.

import { beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_FIELD as field, DEFAULT_ROBOT_SETTINGS as robot } from "../src/model/project.ts";
import { autosHere, autoWords, bestSets, colourIn, coloured, lineupOf, lineupWords, mapsHere, NOBODY, playLineup, readLineup, slotFor, teamsAt, type Slot } from "../src/plan/lineup.ts";
import { teleopFacts } from "../src/plan/matchMap.ts";
import { partnerAt } from "../src/plan/partners.ts";
import { fetchEvent, fetchEvents, type EventRuns } from "../src/plan/visionScout.ts";
import { EVENT_ZIP } from "./madeUpEvent.ts";

let event: EventRuns;
let autos: ReturnType<typeof autosHere>;
beforeAll(async () => {
  event = await fetchEvent("2026fake", field, null, async () => new Response(new Uint8Array(EVENT_ZIP)));
  autos = autosHere({ event, robot, field });
});
const slot = (team: string, more: Partial<Slot> = {}): Slot => ({ ...slotFor(team, autos), ...more });

describe("two alliances", () => {
  it("are picked from who was there, each team first with the auto it ran the most", () => {
    expect(teamsAt(event)).toEqual(["99901", "99902", "99903"]);
    expect(slot("99901")).toMatchObject({ mirrored: false, wait: 0 });
    expect(autos("99901").find((a) => a.id === slot("99901").auto)!.runs).toBe(3);
    expect(slotFor("1", autos)).toEqual({ team: "1", auto: null, mirrored: false, wait: 0 });
    expect(autoWords(autos("99901")[0]!, field)).toMatch(/^20 fuel, upper trench, 3 times$/);
    expect(autoWords(autos("99902")[0]!, field)).toMatch(/^Hardly moves, .*once$/);
  });

  it("play at once, the opponents from the far end in colours of their own", () => {
    const { item, fuel } = playLineup({ ours: [slot("99901")], theirs: [slot("99903")] }, autos)!;
    const [us, them] = item.partners!;
    // the same auto from the same place: half a turn round the field from each other
    for (const t of [0, 4, 9, 14]) {
      const [a, b] = [partnerAt(us!, t), partnerAt(them!, t)];
      expect(a.x + b.x).toBeCloseTo(0, 1);
      expect(a.y + b.y).toBeCloseTo(0, 1);
    }
    expect(fuel.ours).toBe(20);
    expect(us!.colour).not.toBe(them!.colour);
    expect(playLineup(NOBODY, autos)).toBeNull();
    expect(playLineup({ ours: [slotFor("1", autos)], theirs: [] }, autos)).toBeNull();
  });

  it("keep each team's colour as others come and go, and the one the user picked over their own", () => {
    const own = { "1": ["#d4af37"], "3": ["#22d3ee"] };
    const at = (...teams: string[]) => ({ ours: teams.map((t) => slotFor(t, autos)), theirs: [] });
    const two = coloured(at("1", "2"), NOBODY, own);
    expect(two.ours[0]!.colour).toBe("#d4af37");
    const after = coloured({ ours: two.ours.slice(1), theirs: at("3").ours }, two, own);
    expect([after.ours[0]!.colour, after.theirs[0]!.colour]).toEqual([two.ours[1]!.colour, "#22d3ee"]);
    // looked up after they were picked
    const mine = { ours: [{ ...two.ours[0]!, colour: "#ffffff", picked: true as const }, { ...slotFor("3", autos), colour: "#4ade80" }], theirs: [] };
    expect(coloured(mine, mine, own, () => true).ours.map((s) => s.colour)).toEqual(["#ffffff", "#22d3ee"]);
    expect(readLineup(JSON.parse(JSON.stringify(mine)))).toEqual(mine);
    expect(colourIn(at("1"), "ours", 0)).not.toBe(colourIn({ ours: [], theirs: at("1").ours }, "theirs", 0));
  });

  it("are filled in from a match, ours the side our first team is on, and each keeps its auto", () => {
    const make = (team: string) => slotFor(team, autos);
    const match = { red: ["1", "2", "3"], blue: ["4", "99901", "5"] };
    expect(lineupOf(match, NOBODY, make)).toMatchObject({ alliance: "red", lineup: { ours: [{ team: "1" }, { team: "2" }, { team: "3" }] } });
    // last time's partner is against us now
    const { alliance, lineup } = lineupOf(match, { ours: [slot("99901", { wait: 2 }), slotFor("2", autos)], theirs: [] }, make);
    expect(alliance).toBe("blue");
    expect(lineup.ours.map((s) => s.team)).toEqual(["99901", "4", "5"]);
    expect(lineup.ours[0]!.wait).toBe(2);
    expect(lineup.theirs.map((s) => s.team)).toEqual(["1", "2", "3"]);
  });

  it("have teleop in numbers, with fuel as they estimate it and none where they don't say", () => {
    const { map, of } = mapsHere({ event, field }, "all")("99901");
    expect([of, map.teleop.fuel, map.auto.fuel]).toEqual([4, [40, 31, 52], null]);
    expect(teleopFacts(map, "shots")).toEqual(["40", expect.stringMatching(/^\d+$/), "0"]);
    expect(teleopFacts(map, "time").map((f) => Number.parseInt(f)).reduce((a, b) => a + b)).toBeCloseTo(100, -1);
    expect(teleopFacts(mapsHere({ event, field }, "played")("99901").map, "time")).toEqual(["-", "-", "-"]);
  });

  it("say who is in whose way, and a wait keeps a robot where it starts until then", () => {
    const both = (wait: number) => playLineup({ ours: [slot("99901"), slot("99903", { wait })], theirs: [] }, autos)!;
    expect(both(0).trouble[0]).toMatch(/99901 and 99903 start in the same place/);
    const late = both(5).item.partners![1]!;
    for (const t of [0, 2, 4.9]) expect(partnerAt(late, t)).toMatchObject({ x: partnerAt(late, 0).x, seen: true });
    expect(partnerAt(late, 7).x).toBeCloseTo(partnerAt(both(0).item.partners![1]!, 2).x, 1);
  });

  it("have the best sets of the autos they have, and only for two teams or more", () => {
    expect(bestSets(["99901"], autos)).toEqual([]);
    const [best] = bestSets(["99901", "99903"], autos);
    expect(best!.slots.map((s) => s.team)).toEqual(["99901", "99903"]);
    // they start in the same place, so one goes from the other side
    expect(best!.slots[0]!.mirrored).not.toBe(best!.slots[1]!.mirrored);
    expect(playLineup({ ours: best!.slots, theirs: [] }, autos)!.fuel.ours).toBe(best!.fuel);
  });

  it("are read back from JSON with what isn't right left out, and told to Claude in a line", () => {
    const lineup = { ours: [slot("99901", { wait: 2, mirrored: true })], theirs: [slot("99902")] };
    expect(readLineup(JSON.parse(JSON.stringify(lineup)))).toEqual(lineup);
    expect(readLineup(null)).toEqual(NOBODY);
    expect(readLineup({ ours: [{ team: 3 }, null, { team: "7", wait: -1 }], theirs: "x" })).toEqual({ ours: [{ team: "7", auto: null, mirrored: false, wait: 0 }], theirs: [] });
    expect(lineupWords("2026fake", lineup)).toMatch(/^alliances at 2026fake: ours 99901 \[2026fake\/99901\/qm\d\] from the other side after 2 s; theirs 99902 \[/);
  });

  it("come from the events there are this year", async () => {
    const index = { events: { "2026fake": { bytes: 5 }, "2025old": { bytes: 6 }, "2026also": { bytes: 7 } } };
    const names = { events: { "2026fake": { name: "ZZ District Made Up Event", short_name: "Made Up" }, "2026also": { name: "Also" } } };
    const list = (named: boolean) => fetchEvents(async (url) => (String(url).endsWith("start.json") ? (named ? Response.json(names) : new Response("gone", { status: 404 })) : Response.json(index)));
    expect(await list(true)).toEqual([{ code: "2026also", name: "Also", fullName: "Also", bytes: 7 }, { code: "2026fake", name: "Made Up", fullName: "ZZ District Made Up Event", bytes: 5 }]);
    expect((await list(false)).map((e) => e.name)).toEqual(["2026also", "2026fake"]);
  });
});

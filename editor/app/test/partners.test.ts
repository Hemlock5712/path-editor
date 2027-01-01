// Partners' autos beside ours: reading them, where they are, and where we may start. The paths are real ones, from the hub.

import { describe, expect, it } from "vitest";
import mason from "./fixtures/partners_mason.json" with { type: "json" };
import { DEFAULT_FIELD, DEFAULT_ROBOT_SETTINGS } from "../src/model/project.ts";
import { FIELD_SPOTS } from "../src/model/fieldPoints.ts";
import { partnerAt, readPartners, type GivenPartner } from "../src/plan/partners.ts";
import { freeStarts, fromLine, mayStartAt, startLineOf, startsOnLine } from "../src/plan/startLine.ts";

const ROBOT = DEFAULT_ROBOT_SETTINGS;
const LINE = startLineOf(DEFAULT_FIELD)!;
const scouted = (name: string, more: Partial<GivenPartner> = {}): GivenPartner => ({ ...mason.partners.find((p) => p.name === name)!, ...more });
const read = (...given: GivenPartner[]) => readPartners(given, ROBOT, DEFAULT_FIELD, (LINE.from + LINE.to) / 2);
const START = [0, -4.6, 3.4, 0.3];

describe("what is given", () => {
  it("reads the hub's paths as they come, at our size unless told", () => {
    const [a, b] = read(scouted("7166"), scouted("8608", { lengthInches: 30 }));
    expect(a).toMatchObject({ name: "7166", mirrored: false, lengthMeters: 0.85, widthMeters: 0.85 });
    expect(a!.path).toHaveLength(40);
    expect(a!.path[1]).toEqual({ t: 0.5, x: -2.53, y: -3.53, off: 0.45 });
    expect([b!.lengthMeters, b!.widthMeters]).toEqual([0.762, 0.762]);
  });

  it("negates y for a mirrored one, and nothing else", () => {
    const [[as], [mirrored]] = [read(scouted("7166")), read(scouted("7166", { mirrored: true }))];
    expect(mirrored!.path).toEqual(as!.path.map((p) => ({ ...p, y: -p.y })));
  });

  it("says in plain words what is wrong", () => {
    const one = (path: number[][], more: Partial<GivenPartner> = {}) => () => read({ name: "1", path, ...more });
    expect(() => read(scouted("5712"), scouted("7166"), scouted("8608"))).toThrow(/has 2 partners, and 3 were given/);
    expect(() => read(scouted("7166"), scouted("7166"))).toThrow(/Two partners are called "7166"/);
    expect(one([START], { name: " " })).toThrow(/needs a name/);
    expect(one([START])).toThrow(/at least 2 points/);
    expect(one([START, [1, 0, 0]])).toThrow(/"1", point 2: it should be 4 numbers/);
    expect(one([START, [0, 0, 0, 0.3]])).toThrow(/point 2: its time, 0 s, isn't after/);
    expect(one([START, [1, 0, 0, -1]])).toThrow(/"off" is -1/);
    expect(one([START, [1, 12, 4, 0.3]])).toThrow(/off the field.*not its corner/);
    expect(one([[0, 4.6, 3.4, 0.3], [1, 0, 0, 0.3]])).toThrow(/starts at x = 4\.60.*starting line, x = -4\.27/);
    expect(one([START, [1, 0, 0, 0.3]], { lengthInches: 3 })).toThrow(/can't be 3 in long/);
  });
});

describe("where a partner is", () => {
  it("is between its points, and stays where the path ends", () => {
    const [p] = read(scouted("7166"));
    expect(partnerAt(p!, 0.25)).toMatchObject({ x: expect.closeTo(-3.17, 9), y: expect.closeTo(-3.635, 9), off: expect.closeTo(0.375, 9), seen: true });
    expect(partnerAt(p!, 60)).toMatchObject({ x: -5.38, y: -1.97, seen: true });
  });

  it("is less sure the longer nobody has seen it", () => {
    const [p] = read({ name: "1", path: [START, [1, -3, 3.4, 0.3], [2.5, -1, 3.4, 0.3], [6.5, -1, 1, 0.3]] });
    expect(partnerAt(p!, 1.75)).toMatchObject({ seen: true, off: 0.3 }); // 1.5 s is not a gap
    expect(partnerAt(p!, 3)).toMatchObject({ seen: false, off: expect.closeTo(1.3, 9) });
    expect(partnerAt(p!, 4.5)).toMatchObject({ seen: false, off: expect.closeTo(4.3, 9), y: expect.closeTo(2.2, 9) });
    expect(partnerAt(p!, 6.5).seen).toBe(true);
  });
});

describe("where we start", () => {
  it("isn't a scoring spot: they are all behind the line", () => {
    for (const s of FIELD_SPOTS.filter((q) => q.kind === "score")) expect(mayStartAt(s, ROBOT, DEFAULT_FIELD)).toBe(false);
  });

  it("is over the line and off the bumps", () => {
    const starts = startsOnLine(ROBOT, DEFAULT_FIELD);
    expect(starts).toHaveLength(4);
    for (const s of starts) expect(mayStartAt(s, ROBOT, DEFAULT_FIELD)).toBe(true);
    const bump = starts.find((s) => s.name === "upper bump start")!;
    expect(mayStartAt({ ...bump, x: bump.x + 0.05 }, ROBOT, DEFAULT_FIELD)).toBe(false); // on the bump
    expect(mayStartAt({ ...bump, x: bump.x - 0.05 }, ROBOT, DEFAULT_FIELD)).toBe(false); // short of the tape
    expect(mayStartAt({ ...bump, x: bump.x + 0.05, y: 3.4 }, ROBOT, DEFAULT_FIELD)).toBe(true); // no bump there
  });

  it("is nowhere a partner does, and comes before stops that don't start on the line", () => {
    const names = (...given: GivenPartner[]) => freeStarts(ROBOT, DEFAULT_FIELD, read(...given)).map((s) => s.name);
    expect(names(scouted("7166"), scouted("8608"))).toEqual(["upper trench start", "upper bump start", "lower bump start"]);
    expect(names(scouted("7166", { mirrored: true }))).toEqual(["upper bump start", "lower bump start", "lower trench start"]);
    const at = (name: string) => [{ spot: FIELD_SPOTS.find((s) => s.name === name)!, seconds: 1 }];
    const starts = startsOnLine(ROBOT, DEFAULT_FIELD);
    const stops = [at("upper shot"), at("middle")];
    expect(fromLine(stops, starts, ROBOT, DEFAULT_FIELD).slice(1)).toEqual(stops);
    const own = [[{ spot: starts[1]!, seconds: 2 }, ...stops[0]!], stops[1]!];
    expect(fromLine(own, starts, ROBOT, DEFAULT_FIELD)).toEqual([[{ spot: starts[1]!, seconds: 2 }], stops[1]!]);
  });
});

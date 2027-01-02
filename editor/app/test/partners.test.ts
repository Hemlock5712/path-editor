// Partners' autos beside ours: reading them, where they are, and where we may start. The paths are made up.

import { describe, expect, it } from "vitest";
import { MADE_UP } from "./madeUpPartners.ts";
import { DEFAULT_FIELD, DEFAULT_ROBOT_SETTINGS } from "../src/model/project.ts";
import { FIELD_SPOTS } from "../src/model/fieldPoints.ts";
import { meetingsOf, meetingWords, partnersMeet } from "../src/plan/conflicts.ts";
import type { Leg, Route } from "../src/plan/cycles.ts";
import { partnerAt, readPartners, type GivenPartner } from "../src/plan/partners.ts";
import { freeStarts, fromLine, mayStartAt, startLineOf, startsOnLine } from "../src/plan/startLine.ts";

const ROBOT = DEFAULT_ROBOT_SETTINGS;
const LINE = startLineOf(DEFAULT_FIELD)!;
const scouted = (name: string, more: Partial<GivenPartner> = {}): GivenPartner => ({ ...MADE_UP.find((p) => p.name === name)!, ...more });
const read = (...given: GivenPartner[]) => readPartners(given, ROBOT, DEFAULT_FIELD, (LINE.from + LINE.to) / 2);
const START = [0, -4.6, 3.4, 0.3];

describe("what is given", () => {
  it("reads scouted paths as they come, at our size unless told", () => {
    const [a, b] = read(scouted("99902"), scouted("99903", { lengthInches: 30 }));
    expect(a).toMatchObject({ name: "99902", mirrored: false, lengthMeters: 0.85, widthMeters: 0.85 });
    expect(a!.path).toHaveLength(40);
    expect(a!.path[1]).toEqual({ t: 0.5, x: -2.83, y: -3.33, off: 0.3 });
    expect([b!.lengthMeters, b!.widthMeters]).toEqual([0.762, 0.762]);
  });

  it("negates y for a mirrored one, and nothing else", () => {
    const [[as], [mirrored]] = [read(scouted("99902")), read(scouted("99902", { mirrored: true }))];
    expect(mirrored!.path).toEqual(as!.path.map((p) => ({ ...p, y: -p.y })));
  });

  it("says in plain words what is wrong", () => {
    const one = (path: number[][], more: Partial<GivenPartner> = {}) => () => read({ name: "1", path, ...more });
    expect(() => read(scouted("99901"), scouted("99902"), scouted("99903"))).toThrow(/has 2 partners, and 3 were given/);
    expect(() => read(scouted("99902"), scouted("99902"))).toThrow(/Two partners are called "99902"/);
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
    const [p] = read({ name: "1", path: [[0, -3.81, -3.74, 0.3], [0.5, -2.53, -3.53, 0.45], [1, -5.38, -1.97, 0.3]] });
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
    expect(names(scouted("99902"), scouted("99903"))).toEqual(["upper trench start", "upper bump start", "lower bump start"]);
    expect(names(scouted("99902", { mirrored: true }))).toEqual(["upper bump start", "lower bump start", "lower trench start"]);
    const at = (name: string) => [{ spot: FIELD_SPOTS.find((s) => s.name === name)!, seconds: 1 }];
    const starts = startsOnLine(ROBOT, DEFAULT_FIELD);
    const stops = [at("upper shot"), at("middle")];
    expect(fromLine(stops, starts, ROBOT, DEFAULT_FIELD).slice(1)).toEqual(stops);
    const own = [[{ spot: starts[1]!, seconds: 2 }, ...stops[0]!], stops[1]!];
    expect(fromLine(own, starts, ROBOT, DEFAULT_FIELD)).toEqual([[{ spot: starts[1]!, seconds: 2 }], stops[1]!]);
  });
});

/** A route that waits, then drives straight from one place to another at a speed, as the simulated run has it. */
function straight(from: readonly [number, number], to: readonly [number, number], speed: number, wait = 0): Route {
  const seconds = Math.hypot(to[0] - from[0], to[1] - from[1]) / speed;
  const t = Array.from({ length: Math.ceil(seconds / 0.02) + 1 }, (_, i) => i * 0.02);
  const at = (i: 0 | 1) => t.map((s) => from[i] + Math.min(1, s / seconds) * (to[i] - from[i]));
  const run = { t, x: at(0), y: at(1), heading: t.map(() => 0), bump: null, arriveSeconds: seconds };
  const spot = ([x, y]: readonly [number, number]) => ({ name: "", kind: "point" as const, x, y, heading: 0 });
  return { stops: [{ spot: spot(from), seconds: 0, wait }, { spot: spot(to), seconds: 0 }], legs: [{ run } as unknown as Leg], driveSeconds: seconds, seconds: seconds + wait };
}

describe("when robots touch", () => {
  /** Stands for 3 s, then goes down the field at 2 m/s. */
  const [crosser] = read({ name: "1", path: [[0, -4.6, 3, 0.1], [1, -4.6, 3, 0.1], [2, -4.6, 3, 0.1], [3, -4.6, 3, 0.1], [4, -4.6, 1, 0.1], [5, -4.6, -1, 0.1], [6, -4.6, -3, 0.1]] });

  it("tells would from could, and looks on while ours is stopped", () => {
    // ours is at its stop, in the partner's way, from 1 s on
    const [m] = meetingsOf(straight([-7, 0], [-4.6, 0], 2.4), ROBOT, [crosser!]);
    expect(m!.closest).toEqual({ meters: expect.closeTo(0, 2), t: expect.closeTo(4.5, 2) });
    const sure = m!.touches.filter((t) => t.sure);
    expect(sure).toHaveLength(1);
    // within 0.85 m at 2 m/s: from 0.425 s before they meet to 0.425 s after
    expect(sure[0]!.from).toBeCloseTo(4.1, 1);
    expect(sure[0]!.to).toBeCloseTo(4.9, 1);
    expect(m!.touches[0]).toMatchObject({ sure: false });
    expect(meetingWords(m!)).toMatch(/would touch from 4\.1 to 4\.9 s/);
  });

  it("says why it isn't sure: how far off it may be, when, or that nobody saw it", () => {
    const beside = (off: number) => meetingsOf(straight([-6, 3], [-5.9, 3], 1), ROBOT, read({ name: "1", path: [[0, -4.6, 3, off], [1, -4.6, 3, off]] }))[0]!;
    expect(beside(0.1).touches).toEqual([]);
    expect(beside(0.3).touches).toMatchObject([{ sure: false, why: "place" }]);
    // ours is gone half a second before the partner is there
    const close = meetingsOf(straight([-7, 1], [-1, 1], 3, 2.3), ROBOT, [crosser!])[0]!;
    expect(close.touches.length).toBeGreaterThan(0);
    expect(close.touches.every((t) => t.why === "timing" && !t.sure)).toBe(true);
    const unseen = read({ name: "1", path: [[0, -4.6, 3, 0.1], [4, -4.6, -3, 0.1]] });
    const across = meetingsOf(straight([-7, 0], [-4.6, 0], 2.4), ROBOT, unseen)[0]!;
    expect(across.closest.meters).toBeLessThan(0.1);
    expect(across.touches.every((t) => !t.sure)).toBe(true);
    expect(across.touches.some((t) => t.why === "unseen")).toBe(true);
  });

  it("finds that 99902 and 99903 as they ran hit each other, and with one mirrored don't", () => {
    const [a, b, m] = [read(scouted("99902"))[0]!, read(scouted("99903"))[0]!, read(scouted("99902", { mirrored: true }))[0]!];
    const hit = partnersMeet(a, b);
    const [p, q] = [partnerAt(a, 2.25), partnerAt(b, 2.25)];
    expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeCloseTo(0.2, 2);
    expect(hit.closest).toEqual({ meters: expect.closeTo(0, 1), t: expect.closeTo(2.63, 1) });
    expect(hit.touches.some((t) => t.sure)).toBe(true);
    const apart = partnersMeet(m, b);
    expect(apart.closest.meters).toBeCloseTo(2.2, 1);
    expect(apart.touches.some((t) => t.sure)).toBe(false);
  });
});

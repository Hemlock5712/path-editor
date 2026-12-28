// The user's own spots: how changes to them are made, kept and read back.
import { describe, expect, it } from "vitest";
import { linkToPoint, setPointKind, withNamedPoints } from "../src/model/namedPoints.ts";
import { emptyProject, type NamedPoint } from "../src/model/project.ts";
import { readBoard, readSpots, sameSpots } from "../src/plan/board.ts";
import { changeSpots, everySpot, FAR_SPOTS, FIELD_SPOTS, type SpotChange } from "../src/plan/spots.ts";

const field = emptyProject().field;
const others = [...FIELD_SPOTS, ...FAR_SPOTS];
const change = (own: readonly NamedPoint[], ...changes: SpotChange[]) => changeSpots(own, changes, others, field);
const place = (p: NamedPoint) => [p.x, p.y, Math.round((p.heading! * 180) / Math.PI)];

describe("the user's spots", () => {
  const one = change([], { name: "Steal 1", kind: "pickup", x: -7, y: 1, headingDegrees: 90 });

  it("are added, moved, turned, renamed and removed by name", () => {
    expect(one).toMatchObject([{ name: "Steal 1", kind: "pickup" }]);
    expect(place(one[0]!)).toEqual([-7, 1, 90]);
    const moved = change(one, { name: "steal 1", byX: -0.3048, byDegrees: 180, newName: "Steal A" });
    expect(moved).toMatchObject([{ id: one[0]!.id, name: "Steal A", kind: "pickup" }]);
    expect(place(moved[0]!)).toEqual([-7.305, 1, -90]);
    expect(change(moved, { name: "Steal A", remove: true })).toEqual([]);
  });

  it("take x, y and heading from other spots, each on its own", () => {
    const outpost = FIELD_SPOTS.find((s) => s.name === "outpost")!;
    const made = change(one, { name: "Lined up", x: "Steal 1", y: "outpost", headingDegrees: "BLUE DEPOT", byX: 0.5 }).at(-1)!;
    expect(place(made)).toEqual([-6.5, outpost.y, 0]);
  });

  it("stand in for the field's own of the same name", () => {
    const mine = change([], { name: "depot", byX: -0.2 });
    const spot = everySpot(mine).filter((s) => s.name.toLowerCase() === "depot");
    expect(spot).toMatchObject([{ kind: "pickup", x: expect.closeTo(FIELD_SPOTS.find((s) => s.name === "depot")!.x - 0.2, 6) }]);
  });

  it("refuse what can't be, changing none", () => {
    expect(() => change(one, { name: "New" })).toThrow(/needs x and y/);
    expect(() => change(one, { name: "New", x: 20, y: 0 })).toThrow(/off the field/);
    expect(() => change(one, { name: "New", x: "moon", y: 0 })).toThrow(/no spot called "moon"/);
    expect(() => change(one, { name: "depot", remove: true })).toThrow(/can't be removed/);
    expect(() => change(one, { name: "Two", x: 1, y: 1 }, { name: "Two", newName: "Steal 1" })).toThrow(/already a spot/);
  });

  it("come back from JSON as they were, a missing heading and all", () => {
    const spots = [...one, { id: "b", name: "Bare", x: 1, y: 2, heading: Number.NaN }];
    const back = readBoard(JSON.parse(JSON.stringify({ drawnFor: "red", rev: 1, spots, points: { of: "Robot", list: spots } })));
    expect(back.spots).toEqual(spots);
    expect(sameSpots(back.points!.list, spots)).toBe(true);
    expect(readSpots([{ id: "x", name: "No place" }, null, 3, { id: "y", name: " ", x: 1, y: 1 }])).toEqual([]);
  });

  it("become red's when they were kept from before paths were drawn for red", () => {
    const back = readBoard({ rev: 1, spots: one, points: { of: "Robot", list: one } });
    expect(place(back.spots[0]!)).toEqual([7, -1, -90]);
    expect(back.points!.list).toEqual(back.spots);
    // once only
    expect(readBoard(JSON.parse(JSON.stringify(back)))).toEqual(back);
  });

  it("carry the waypoints that follow them, and let them go when removed", () => {
    const start = { ...emptyProject(), namedPoints: one };
    const linked = linkToPoint(start, start.paths[0]!.id, 0, one[0]!.id);
    const there = withNamedPoints(linked, change(one, { name: "Steal 1", byY: 1 }));
    if (linked.paths[0]!.spec.waypoints.length > 0) expect(there.paths[0]!.spec.waypoints[0]).toMatchObject({ xMeters: -7, yMeters: 2 });
    expect(withNamedPoints(there, []).paths[0]!.links.every((l) => l === null)).toBe(true);
    expect(setPointKind(there, one[0]!.id, "score").namedPoints[0]!.kind).toBe("score");
  });
});

describe("the other alliance's spots", () => {
  it("are red's turned half round, with upper up the screen", () => {
    expect(FAR_SPOTS.map((s) => s.name).sort()).toEqual(["blue depot", "blue front shot", "blue lower middle", "blue lower shot", "blue middle", "blue outpost", "blue upper middle", "blue upper shot"]);
    for (const s of FAR_SPOTS) {
      expect(s.x).toBeGreaterThan(0);
      if (/upper|lower/.test(s.name)) expect(s.y > 0).toBe(s.name.includes("upper"));
    }
  });
});

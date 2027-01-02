// The user's own spots: how changes to them are made, kept and read back.
import { describe, expect, it } from "vitest";
import { linkToPoint, setPointKind, withNamedPoints } from "../src/model/namedPoints.ts";
import { emptyProject, type NamedPoint } from "../src/model/project.ts";
import { fromFiles, toFiles } from "../src/io/projectIo.ts";
import { DEFAULT_VIEW } from "../src/state/editor.ts";
import { readBoard, readSpots, sameSpots } from "../src/plan/board.ts";
import { FAR_SPOTS, FIELD_POINTS, FIELD_SPOTS, hasFieldPoints, withFieldPoints, withKept } from "../src/model/fieldPoints.ts";
import { allSpots, changeSpots, everySpot, type SpotChange } from "../src/plan/spots.ts";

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
    expect(() => change(one, { name: "New", x: "moon", y: 0 })).toThrow(/no point called "moon"/);
    expect(() => change(one, { name: "depot", remove: true })).toThrow(/can't be removed/);
    expect(() => change(one, { name: "Two", x: 1, y: 1 }, { name: "Two", newName: "Steal 1" })).toThrow(/already a point/);
  });

  it("come back from JSON as they were, a missing heading and all", () => {
    const spots = [...one, { id: "b", name: "Bare", x: 1, y: 2, heading: Number.NaN }];
    const back = readBoard(JSON.parse(JSON.stringify({ drawnFor: "red", rev: 1, withField: true, spots, points: { of: "Robot", list: spots } })));
    expect(back.spots).toEqual(spots);
    expect(sameSpots(back.points!.list, spots)).toBe(true);
    expect(readSpots([{ id: "x", name: "No place" }, null, 3, { id: "y", name: " ", x: 1, y: 1 }])).toEqual([]);
  });

  it("become red's when they were kept from before paths were drawn for red", () => {
    const back = readBoard({ rev: 1, spots: one, points: { of: "Robot", list: one } });
    expect(place(back.points!.list[0]!)).toEqual([7, -1, -90]);
    // the field's points come with them, as those were always red's
    expect(back.spots).toEqual([...FIELD_POINTS, ...back.points!.list]);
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

describe("the field's points", () => {
  const names = (points: readonly { name: string }[]) => points.map((p) => p.name);
  const SIDECAR = "src/main/deploy/paths/.pathproject.json";

  it("are a new project's named points, and stay as they are left", () => {
    const start = emptyProject();
    expect(names(start.namedPoints)).toEqual(["front shot", "lower shot", "upper shot", "outpost", "depot", "lower middle", "upper middle", "middle"]);
    const without = { ...start, namedPoints: start.namedPoints.filter((p) => p.name !== "depot") };
    expect(names(fromFiles(toFiles(without, DEFAULT_VIEW))!.project.namedPoints)).toEqual(names(without.namedPoints));
    // and a plan leaves out the one deleted
    expect(names(allSpots(without.namedPoints))).not.toContain("depot");
  });

  it("aren't put in a project saved without them until asked for, but are in one the editor hasn't saved", () => {
    const files = toFiles({ ...emptyProject(), namedPoints: [] }, DEFAULT_VIEW);
    const saved = fromFiles(files)!.project.namedPoints;
    expect([saved, hasFieldPoints(saved)]).toEqual([[], false]);
    files.delete(SIDECAR);
    expect(fromFiles(files)!.project.namedPoints).toMatchObject(FIELD_POINTS);

    const mine: NamedPoint = { id: "a", name: "Depot", x: -7, y: 2, heading: 0 };
    const added = withFieldPoints([mine]);
    expect(added.filter((p) => p.name.toLowerCase() === "depot")).toEqual([mine]);
    expect([added.length, hasFieldPoints(added), withFieldPoints(added)]).toEqual([8, true, added]);
  });

  it("are planned to in a project with none of that kind", () => {
    const pickup: NamedPoint = { id: "a", name: "Steal 1", x: 1, y: 1, heading: 0, kind: "pickup" };
    expect(names(allSpots([pickup]))).toEqual(["front shot", "lower shot", "upper shot", "Steal 1"]);
    expect(names(everySpot([pickup]))).toEqual(expect.arrayContaining(["depot", "blue depot"]));
  });

  it("come once to spots kept from before they were among them, and stay deleted", () => {
    const back = readBoard({ drawnFor: "red", rev: 1, spots: [] });
    expect(back.spots).toEqual(FIELD_POINTS);
    expect(readBoard({ ...back, spots: [] }).spots).toEqual([]);
  });

  it("give way to an open project's of the same name, unless changed", () => {
    const moved = { ...FIELD_POINTS.find((p) => p.name === "depot")!, x: -7 };
    expect(withKept([moved], FIELD_POINTS).filter((p) => p.name === "depot")).toEqual([moved]);
    const kept = FIELD_POINTS.map((p) => (p.name === "depot" ? { ...p, x: -6.5 } : p));
    expect(withKept([moved], kept).filter((p) => p.name === "depot")).toMatchObject([{ x: -6.5 }]);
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

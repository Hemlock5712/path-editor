import { describe, expect, it } from "vitest";
import { marksWords, NO_MARKS, readMarks, shapeOf, thinned, type Mark } from "../src/plan/marks.ts";

const mark = (more: Partial<Mark> = {}): Mark => ({ by: "you", kind: "line", points: [[0, 0], [1, 1]], colour: "#ffffff", ...more });

describe("what is drawn on the field", () => {
  it("is kept with no more points than it needs, its end among them", () => {
    const line = thinned(Array.from({ length: 1001 }, (_, i) => [i / 1000, 0] as const));
    expect(line.length).toBeLessThan(30);
    expect([line[0], line.at(-1)]).toEqual([[0, 0], [1, 0]]);
    expect(thinned([[2, 3]])).toEqual([[2, 3]]);
  });

  it("is read back from JSON with what isn't right left out", () => {
    const good = [mark(), mark({ by: "claude", kind: "circle", points: [[2, 1]], radius: 0.8, text: "Block here" })];
    expect(readMarks(JSON.parse(JSON.stringify({ auto: good })))).toEqual({ auto: good, teleop: [] });
    expect(readMarks({ teleop: [null, {}, { ...mark(), colour: "red" }, { ...mark(), points: [["a", 1]] }, { ...mark(), kind: "star" }] })).toEqual(NO_MARKS);
    expect(readMarks("x")).toEqual(NO_MARKS);
  });

  it("is told to Claude by where the user's own lines go", () => {
    expect(marksWords([mark({ colour: "#ff4d4d" }), mark({ by: "claude" })])).toBe("drawn by the user, metres with our wall at -x: red (0.0, 0.0) to (1.0, 1.0)");
    expect(marksWords([mark({ by: "claude" })])).toBe("");
    expect(marksWords([mark({ kind: "box" }), mark({ kind: "circle", points: [[2, 1]], radius: 0.8 })], [{ team: "99901", colour: "#ffffff" }])).toMatch(/: 99901 box \(0\.0, 0\.0\) to \(1\.0, 1\.0\).*99901 circle \(2\.0, 1\.0\), 0\.8 m round$/);
  });

  it("is a drag's shape: a circle grows from its middle and a box from its corner, and a tap makes only a dot", () => {
    const drag = [[0, 0], [1, 2], [3, 4]] as const;
    expect(shapeOf("circle", drag, "#ffffff")).toMatchObject({ by: "you", points: [[0, 0]], radius: 5 });
    expect(shapeOf("box", drag, "#ffffff")).toMatchObject({ kind: "box", points: [[0, 0], [3, 4]] });
    expect(shapeOf("arrow", drag, "#ffffff")!.points.at(-1)).toEqual([3, 4]);
    for (const tool of ["arrow", "circle", "box"] as const) expect(shapeOf(tool, [[0, 0]], "#ffffff")).toBeNull();
    expect(shapeOf("line", [[0, 0]], "#ffffff")).not.toBeNull();
    const box = shapeOf("box", drag, "#ffffff")!;
    expect(readMarks({ auto: [box] }).auto).toEqual([box]);
  });
});

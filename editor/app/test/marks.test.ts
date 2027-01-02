import { describe, expect, it } from "vitest";
import { marksWords, NO_MARKS, readMarks, thinned, type Mark } from "../src/plan/marks.ts";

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
  });
});

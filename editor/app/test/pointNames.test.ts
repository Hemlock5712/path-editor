// The field's own points at the Plan page's size on a phone: every name in the picture, and none over another.

import { expect, it } from "vitest";
import { SEASON } from "../src/season/current.ts";
import { MARK, placeNames } from "../src/ui/pointNames.ts";

/** About what 13 px letters take. */
const WIDE = 7;
const on = (width: number, height: number, turned = 1) => {
  const scale = (width - 20) / 16.54;
  return SEASON.spots.map((s) => ({ x: width / 2 + turned * s.x * scale, y: height / 2 - turned * s.y * scale, width: s.name.length * WIDE }));
};

it.each([[390, 1], [390, -1], [360, 1], [768, 1]])("names at %i px wide keep clear of each other and the edge", (width, turned) => {
  const points = on(width, 0.55 * width, turned);
  const names = placeNames(points, width, 0.55 * width);
  for (const [i, a] of names.entries()) {
    expect(a.x0).toBeGreaterThanOrEqual(0);
    expect(a.x1).toBeLessThanOrEqual(width);
    for (const b of names.slice(0, i)) expect(a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0).toBe(false);
    // nor beside another's diamond, where it reads as that one's
    for (const p of points.filter((_, k) => k !== i)) expect(Math.max(a.x0 - p.x, p.x - a.x1, a.y0 - p.y, p.y - a.y1)).toBeGreaterThan(MARK);
  }
});

it("leaves a name with room where it always was, and one out of the picture too", () => {
  expect(placeNames([{ x: 100, y: 100, width: 40 }, { x: -50, y: 100, width: 40 }], 800, 400).map(({ x, y }) => [x, y])).toEqual([[111, 92], [-39, 92]]);
});

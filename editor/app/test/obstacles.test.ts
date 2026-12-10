// Obstacles the editor makes must load on the robot: Java's FieldMap takes each polygon's convex hull and
// refuses one with fewer than three corners ("a polygon needs at least three distinct corners"), which stops
// the robot code at boot. Three corners in a line (easy with grid snap) or a corner dragged onto another's
// line make such a polygon.

import { beforeEach, describe, expect, it } from "vitest";
import { fieldFromJson } from "../../core/src/index.ts";
import { solidObstacle } from "../src/compute/polygons.ts";
import { emptyProject } from "../src/model/project.ts";
import { editor, loadProject, setDraftObstacle } from "../src/state/editor.ts";
import { finishObstacle } from "../src/ui/FieldCanvas.tsx";

type Poly = readonly (readonly [number, number])[];

/** Whether the robot's FieldMap (the core's port, bit for bit) loads the polygon. */
function robotLoads(polygon: Poly): boolean {
  try {
    fieldFromJson({ field: { length_m: 16.54, width_m: 8.07 }, obstacles: [{ name: "o", polygon: polygon.map(([x, y]) => [x, y]) }] });
    return true;
  } catch {
    return false;
  }
}

const IN_A_LINE: Poly = [[0, 0], [1, 0], [2, 0]];
const TRIANGLE: Poly = [[0, 0], [1, 0], [0.5, 1]];

describe("obstacles the robot can load", () => {
  beforeEach(() => loadProject({ ...emptyProject(), field: { ...emptyProject().field, obstacles: [] } }));

  it("solidObstacle says what the robot's FieldMap says", () => {
    const cases: Poly[] = [
      IN_A_LINE,
      TRIANGLE,
      [[0, 0], [1, 1], [2, 2], [3, 3]],
      [[0, 0], [1, 0], [1, 0], [0, 0]],
      [[0, 0], [2, 0], [2, 1], [1, 0]], // a corner on another's edge: still a triangle
      [[0, 0], [1, 0], [1, 1], [0, 1]],
      [[0, 0], [1, 0]],
      [],
    ];
    for (const p of cases) expect(solidObstacle(p), JSON.stringify(p)).toBe(robotLoads(p));
  });

  it("three corners in a line don't make an obstacle", () => {
    setDraftObstacle(IN_A_LINE);
    finishObstacle();
    expect(editor.get().project.field.obstacles).toHaveLength(0);
    expect(editor.get().draftObstacle).toBeNull();
  });

  it("three corners that enclose something do", () => {
    setDraftObstacle(TRIANGLE);
    finishObstacle();
    const obstacles = editor.get().project.field.obstacles;
    expect(obstacles).toHaveLength(1);
    expect(robotLoads(obstacles[0]!.polygon)).toBe(true);
  });
});

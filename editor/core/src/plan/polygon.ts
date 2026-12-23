// The convex hull of an obstacle, as the robot takes it (lib's ConvexPolygon.of).

type Pt = readonly [number, number];

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/**
 * The convex hull, counter-clockwise (Andrew's monotone chain), or null with fewer than three corners. The robot refuses such an
 * obstacle, which stops the robot code at boot. Corners all in a line (easy with grid snap) make one.
 */
export function convexHull(points: readonly Pt[]): Pt[] | null {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const hull: Pt[] = [];
  const add = (q: Pt, keep: number) => {
    while (hull.length >= keep && cross(hull[hull.length - 2]!, hull[hull.length - 1]!, q) <= 1e-12) hull.pop();
    hull.push(q);
  };
  for (const q of p) add(q, 2);
  const upper = hull.length + 1;
  for (let i = p.length - 2; i >= 0; i--) add(p[i]!, upper);
  hull.pop(); // the last point repeats the first
  return hull.length >= 3 ? hull : null;
}

// Obstacles as the robot takes them: a port of the parts of lib's plan/ConvexPolygon.java the editor and the docs use.

import { javaHypot } from "../jmath.ts";

type Pt = readonly [number, number];

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function segmentPointDistance(ax: number, ay: number, bx: number, by: number, px: number, py: number): number {
  const ex = bx - ax;
  const ey = by - ay;
  const l2 = ex * ex + ey * ey;
  const t = l2 === 0 ? 0 : Math.max(0.0, Math.min(1.0, ((px - ax) * ex + (py - ay) * ey) / l2));
  return javaHypot(px - ax - t * ex, py - ay - t * ey);
}

function insideCcw(qx: ArrayLike<number>, qy: ArrayLike<number>, x: number, y: number): boolean {
  const m = qx.length;
  for (let k = 0; k < m; k++) {
    const l = (k + 1) % m;
    if ((qx[l]! - qx[k]!) * (y - qy[k]!) - (qy[l]! - qy[k]!) * (x - qx[k]!) < 0) return false;
  }
  return true;
}

function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** A convex polygon, counter-clockwise. Immutable. */
export class ConvexPolygon {
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  /** Outward unit normal of edge i (from vertex i to i + 1). */
  readonly nx: Float64Array;
  readonly ny: Float64Array;

  private constructor(xs: Float64Array, ys: Float64Array) {
    const n = xs.length;
    if (n < 3) throw new RangeError("a polygon needs at least three distinct corners");
    this.xs = xs;
    this.ys = ys;
    this.nx = new Float64Array(n);
    this.ny = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ex = xs[j]! - xs[i]!;
      const ey = ys[j]! - ys[i]!;
      const len = javaHypot(ex, ey);
      this.nx[i] = ey / len; // right of a CCW edge is outside
      this.ny[i] = -ex / len;
    }
  }

  /** The convex hull of the points (Andrew's monotone chain), counter-clockwise. */
  static of(points: readonly Pt[]): ConvexPolygon {
    const p = points.slice().sort((a, b) => (a[0] !== b[0] ? cmp(a[0], b[0]) : cmp(a[1], b[1])));
    const n = p.length;
    const hull: Pt[] = new Array(2 * n);
    let k = 0;
    for (let i = 0; i < n; i++) {
      while (k >= 2 && cross(hull[k - 2]!, hull[k - 1]!, p[i]!) <= 1e-12) k--;
      hull[k++] = p[i]!;
    }
    for (let i = n - 2, t = k + 1; i >= 0; i--) {
      while (k >= t && cross(hull[k - 2]!, hull[k - 1]!, p[i]!) <= 1e-12) k--;
      hull[k++] = p[i]!;
    }
    const m = k - 1; // the last point repeats the first
    const xs = new Float64Array(m);
    const ys = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      xs[i] = hull[i]![0];
      ys[i] = hull[i]![1];
    }
    return new ConvexPolygon(xs, ys);
  }

  get size(): number {
    return this.xs.length;
  }

  /** Distance from (x, y) to the polygon: 0 inside. */
  distanceTo(x: number, y: number): number {
    let inside = true;
    for (let i = 0; i < this.xs.length; i++) {
      if (this.nx[i]! * (x - this.xs[i]!) + this.ny[i]! * (y - this.ys[i]!) > 0) {
        inside = false;
        break;
      }
    }
    if (inside) return 0.0;
    let best = Infinity;
    for (let i = 0; i < this.xs.length; i++) {
      const j = (i + 1) % this.xs.length;
      best = Math.min(best, segmentPointDistance(this.xs[i]!, this.ys[i]!, this.xs[j]!, this.ys[j]!, x, y));
    }
    return best;
  }

  /** Distance to another convex polygon given by corner arrays (counter-clockwise): 0 when they touch or overlap. */
  distanceToPolygon(qx: ArrayLike<number>, qy: ArrayLike<number>): number {
    const m = qx.length;
    for (let k = 0; k < m; k++) if (this.distanceTo(qx[k]!, qy[k]!) === 0.0) return 0.0;
    for (let i = 0; i < this.xs.length; i++) if (insideCcw(qx, qy, this.xs[i]!, this.ys[i]!)) return 0.0;
    let best = Infinity;
    for (let i = 0; i < this.xs.length; i++) {
      const j = (i + 1) % this.xs.length;
      for (let k = 0; k < m; k++) {
        const l = (k + 1) % m;
        if (segmentsCross(this.xs[i]!, this.ys[i]!, this.xs[j]!, this.ys[j]!, qx[k]!, qy[k]!, qx[l]!, qy[l]!)) return 0.0;
        best = Math.min(best, segmentPointDistance(this.xs[i]!, this.ys[i]!, this.xs[j]!, this.ys[j]!, qx[k]!, qy[k]!));
        best = Math.min(best, segmentPointDistance(qx[k]!, qy[k]!, qx[l]!, qy[l]!, this.xs[i]!, this.ys[i]!));
      }
    }
    return best;
  }
}

/** Java's Double.compare for finite values (the sort comparator). */
function cmp(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

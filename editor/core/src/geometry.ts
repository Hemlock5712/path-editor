// The path's shape indexed by distance along it. Rust builds it (rust/src/spline.rs and geometry.rs): the curve's pieces, a
// table from distance to place on them, and the cusps. This reads those numbers at any distance and finds the closest point.

import { curveNumbers, rust } from "./rust.ts";
import type { Waypoint } from "./spec.ts";

const WINDOW_STEP_METERS = 0.05;

const GLOBAL_STEP_METERS = 0.1;

/** The path at one distance along it. Curvature is signed (positive = turning left). */
export interface GeometrySample {
  readonly s: number;
  readonly xMeters: number;
  readonly yMeters: number;
  readonly tangentX: number;
  readonly tangentY: number;
  readonly curvature: number;
  readonly dCurvatureDs: number;
}

/** The closest point on the path; crossTrackMeters is positive when the query is left of the path. */
export interface Projection {
  readonly s: number;
  readonly xMeters: number;
  readonly yMeters: number;
  readonly distanceMeters: number;
  readonly crossTrackMeters: number;
}

export function tangentRadians(g: GeometrySample): number {
  return Math.atan2(g.tangentY, g.tangentX);
}

/** Numbers for each piece of the curve: its origin, its x and y powers 1 to 5, its chord. */
const PIECE = 13;
/** Numbers for each stretch of the table: its piece, u at both ends, and the cubic from distance to u. */
const STRETCH = 6;

export class PathGeometry {
  readonly lengthMeters: number;
  /** Where the path reverses (cusps and near-cusps), metres along it, ascending (PathGeometry.cusps in Java). */
  readonly cusps: readonly number[];
  /** How many of the numbers given were the curve's. */
  readonly numberCount: number;
  private readonly pieceCount: number;
  private readonly pieces: Float64Array;
  private readonly waypointDistances: Float64Array;
  private readonly stretchCount: number;
  /** Where each stretch starts, then the length. */
  private readonly stretchS: Float64Array;
  private readonly stretches: Float64Array;

  /** Reads what PathGeometry::write (rust/src/geometry.rs) wrote at the start of `n`, and keeps `n`. */
  constructor(n: Float64Array) {
    let at = 0;
    const take = (count: number) => n.subarray(at, (at += count));
    this.pieceCount = n[at++]!;
    this.pieces = take(PIECE * this.pieceCount);
    this.waypointDistances = take(this.pieceCount + 1);
    this.lengthMeters = this.waypointDistances[this.pieceCount]!;
    this.stretchCount = n[at++]!;
    this.stretchS = take(this.stretchCount + 1);
    this.stretches = take(STRETCH * this.stretchCount);
    this.cusps = Array.from(take(n[at++]!));
    this.numberCount = at;
  }

  /** The curve through these waypoints. Throws when two in a row are at the same place. */
  static build(waypoints: readonly Waypoint[]): PathGeometry {
    return new PathGeometry(rust().run(curveNumbers(waypoints), (r) => r.myelin_curve()));
  }

  /** The first cusp after s (by more than a micrometre), or NaN. */
  nextCusp(s: number): number {
    for (const c of this.cusps) if (c > s + 1e-6) return c;
    return Number.NaN;
  }

  /** The last cusp at or before s (within a micrometre), or NaN. */
  previousCusp(s: number): number {
    let out = Number.NaN;
    for (const c of this.cusps) if (c <= s + 1e-6) out = c;
    return out;
  }

  /** Number of waypoints. */
  get waypointCount(): number {
    return this.waypointDistances.length;
  }

  /** Metres along the path at waypoint i. */
  waypointS(i: number): number {
    return this.waypointDistances[i]!;
  }

  /** Metres along the path at a waypoint-relative position (1.5 = halfway from 1 to 2), clamped. */
  sAtWaypoint(waypoint: number): number {
    const ws = this.waypointDistances;
    const last = ws.length - 1;
    if (!(waypoint > 0.0)) return 0.0;
    if (waypoint >= last) return this.lengthMeters;
    const k = Math.floor(waypoint);
    const f = waypoint - k;
    return ws[k]! + f * (ws[k + 1]! - ws[k]!);
  }

  /** Direction of travel at waypoint i, given or chosen. */
  waypointTangentRadians(i: number): number {
    const d = new Float64Array(8);
    if (i < this.pieceCount) this.evaluate(i, 0, d);
    else this.evaluate(this.pieceCount - 1, 1, d);
    return Math.atan2(d[3]!, d[2]!);
  }

  /** The path at s metres along it (clamped). */
  sample(s: number): GeometrySample {
    const d = new Float64Array(8);
    const sc = this.evaluateAt(s, d);
    return toSample(sc, d);
  }

  /** Evaluates the curve at s into d (see evaluate); returns s clamped. */
  evaluateAt(s: number, d: Float64Array): number {
    const sc = s < 0.0 ? 0.0 : s > this.lengthMeters ? this.lengthMeters : s;
    const i = this.findStretch(sc);
    const start = this.stretchS[i]!;
    const len = this.stretchS[i + 1]! - start;
    const sigma = len > 0.0 ? (sc - start) / len : 0.0;
    const t = this.stretches;
    const o = STRETCH * i;
    const u0 = t[o + 1]!;
    const u1 = t[o + 2]!;
    const u = u0 + sigma * (t[o + 3]! + sigma * (t[o + 4]! + sigma * t[o + 5]!));
    this.evaluate(t[o]!, u < u0 ? u0 : u > u1 ? u1 : u, d);
    return sc;
  }

  private findStretch(s: number): number {
    let lo = 0;
    let hi = this.stretchCount - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (this.stretchS[mid]! <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Piece k at u into out[0..7]: x, y, x', y', x'', y'', x''', y''' (d/du). */
  private evaluate(k: number, u: number, out: Float64Array): void {
    const p = this.pieces;
    const o = PIECE * k;
    const x1 = p[o + 2]!;
    const x2 = p[o + 3]!;
    const x3 = p[o + 4]!;
    const x4 = p[o + 5]!;
    const x5 = p[o + 6]!;
    const y1 = p[o + 7]!;
    const y2 = p[o + 8]!;
    const y3 = p[o + 9]!;
    const y4 = p[o + 10]!;
    const y5 = p[o + 11]!;
    out[0] = p[o]! + u * (x1 + u * (x2 + u * (x3 + u * (x4 + u * x5))));
    out[1] = p[o + 1]! + u * (y1 + u * (y2 + u * (y3 + u * (y4 + u * y5))));
    out[2] = x1 + u * (2.0 * x2 + u * (3.0 * x3 + u * (4.0 * x4 + u * 5.0 * x5)));
    out[3] = y1 + u * (2.0 * y2 + u * (3.0 * y3 + u * (4.0 * y4 + u * 5.0 * y5)));
    out[4] = 2.0 * x2 + u * (6.0 * x3 + u * (12.0 * x4 + u * 20.0 * x5));
    out[5] = 2.0 * y2 + u * (6.0 * y3 + u * (12.0 * y4 + u * 20.0 * y5));
    out[6] = 6.0 * x3 + u * (24.0 * x4 + u * 60.0 * x5);
    out[7] = 6.0 * y3 + u * (24.0 * y4 + u * 60.0 * y5);
  }

  /** Closest point to (x, y) with s in [sGuess − halfWindow, sGuess + halfWindow]. */
  project(xMeters: number, yMeters: number, sGuess: number, halfWindowMeters: number): Projection {
    let lo = Math.max(0.0, sGuess - halfWindowMeters);
    let hi = Math.min(this.lengthMeters, sGuess + halfWindowMeters);
    if (hi < lo) {
      lo = hi = sGuess < 0.0 ? 0.0 : this.lengthMeters;
    }
    return this.closestBetween(xMeters, yMeters, lo, hi, WINDOW_STEP_METERS);
  }

  /** The closest point to (x, y) with s in [lo, hi] (the window's spacing): a window that stops at a cusp. */
  projectWithin(xMeters: number, yMeters: number, lo: number, hi: number): Projection {
    lo = Math.max(0.0, lo);
    hi = Math.min(this.lengthMeters, hi);
    if (hi < lo) hi = lo;
    return this.closestBetween(xMeters, yMeters, lo, hi, WINDOW_STEP_METERS);
  }

  /** The closest point to (x, y) with s in [lo, hi], at the global search's spacing. */
  projectGlobalWithin(xMeters: number, yMeters: number, lo: number, hi: number): Projection {
    lo = Math.max(0.0, lo);
    hi = Math.min(this.lengthMeters, hi);
    if (hi < lo) hi = lo;
    return this.closestBetween(xMeters, yMeters, lo, hi, GLOBAL_STEP_METERS);
  }

  /** Closest point on the whole path to (x, y). */
  projectGlobal(xMeters: number, yMeters: number): Projection {
    return this.closestBetween(xMeters, yMeters, 0.0, this.lengthMeters, GLOBAL_STEP_METERS);
  }

  private closestBetween(qx: number, qy: number, lo: number, hi: number, step: number): Projection {
    const d = new Float64Array(8);
    const steps = Math.max(1, Math.ceil((hi - lo) / step));
    const h = (hi - lo) / steps;
    let best = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i <= steps; i++) {
      this.evaluateAt(lo + i * h, d);
      const ex = d[0]! - qx;
      const ey = d[1]! - qy;
      const distSq = ex * ex + ey * ey;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        best = i;
      }
    }
    const sBest = lo + best * h;
    let a = best === 0 ? lo : lo + (best - 1) * h;
    let b = best === steps ? hi : lo + (best + 1) * h;

    let s = sBest;
    for (let iter = 0; iter < 30; iter++) {
      this.evaluateAt(s, d);
      const g = toSample(s, d);
      const ex = g.xMeters - qx;
      const ey = g.yMeters - qy;
      const f = ex * g.tangentX + ey * g.tangentY;
      const fp = 1.0 + g.curvature * (-ex * g.tangentY + ey * g.tangentX);
      if (f > 0.0) {
        b = s;
      } else {
        a = s;
      }
      let next = fp > 0.0 ? s - f / fp : Number.NaN;
      if (!(next > a && next < b)) next = 0.5 * (a + b);
      if (Math.abs(next - s) < 1e-10) {
        s = next;
        break;
      }
      s = next;
    }

    const sFinal = this.distanceSq(s, qx, qy, d) <= bestDistSq ? s : sBest;
    this.evaluateAt(sFinal, d);
    const g = toSample(sFinal, d);
    const ex = qx - g.xMeters;
    const ey = qy - g.yMeters;
    return {
      s: sFinal,
      xMeters: g.xMeters,
      yMeters: g.yMeters,
      distanceMeters: Math.sqrt(ex * ex + ey * ey),
      crossTrackMeters: -ex * g.tangentY + ey * g.tangentX,
    };
  }

  private distanceSq(s: number, qx: number, qy: number, d: Float64Array): number {
    this.evaluateAt(s, d);
    const ex = d[0]! - qx;
    const ey = d[1]! - qy;
    return ex * ex + ey * ey;
  }
}

/** Spline derivatives at a point → the sample (tangent, curvature, dκ/ds). */
function toSample(s: number, d: Float64Array): GeometrySample {
  const dx = d[2]!;
  const dy = d[3]!;
  const q = dx * dx + dy * dy;
  const speed = Math.sqrt(q);
  const cross = dx * d[5]! - dy * d[4]!;
  const dot = dx * d[4]! + dy * d[5]!;
  const dCross = dx * d[7]! - dy * d[6]!;
  const q15 = q * speed;
  const curvature = cross / q15;
  const dCurvatureDu = dCross / q15 - (3.0 * cross * dot) / (q * q15);
  return {
    s,
    xMeters: d[0]!,
    yMeters: d[1]!,
    tangentX: dx / speed,
    tangentY: dy / speed,
    curvature,
    dCurvatureDs: dCurvatureDu / speed,
  };
}

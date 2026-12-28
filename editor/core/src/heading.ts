// The planned robot heading over s, with dθ/ds and d²θ/ds². Rust sets it up (rust/src/heading.rs): the targets in order, their
// headings unwrapped and the rate through each, and the face-point zones. This reads the heading at any distance: held or
// facing travel with no targets, otherwise quintic blends between them, then the zones eased in and out on top.

import { smoothstep5, smoothstep5Bend, smoothstep5Slope, wrap } from "./angles.ts";
import type { GeometrySample, PathGeometry } from "./geometry.ts";
import type { RotationTarget } from "./spec.ts";

export interface HeadingSample {
  /** Heading, wrapped to (-π, π]. */
  readonly radians: number;
  /** dθ/ds: the planned spin is v · dθ/ds. */
  readonly radiansPerMeter: number;
  /** d²θ/ds². */
  readonly radiansPerMeterSquared: number;
}

/**
 * The order the heading profile takes rotation targets in: resolved to metres, sorted by s, ties in the
 * authored order. Each step between them is then the shortest turn, and exactly half a turn goes
 * counter-clockwise (wrap gives +π).
 */
export function targetOrder(geometry: PathGeometry, targets: readonly RotationTarget[]): { index: number; s: number }[] {
  const out: { index: number; s: number }[] = [];
  targets.forEach((t, index) => {
    const s = !Number.isNaN(t.waypoint) ? geometry.sAtWaypoint(t.waypoint) : clamp(t.meters, geometry);
    let at = out.length;
    while (at > 0 && out[at - 1]!.s > s) at--;
    out.splice(at, 0, { index, s });
  });
  return out;
}

/** Numbers for each target: metres, unwrapped radians, dθ/ds. */
const TARGET = 3;
/** Numbers for each face-point zone: start, end and blend, metres; the point. */
const ZONE = 5;

export class HeadingProfile {
  /** Where in the numbers given the headings ended. */
  readonly end: number;
  private readonly geometry: PathGeometry;
  private readonly targetCount: number;
  private readonly targets: Float64Array;
  private readonly zoneCount: number;
  private readonly zones: Float64Array;

  /** Reads what HeadingProfile::write_whole (rust/src/heading.rs) wrote at `at` in `n`, and keeps `n`. */
  constructor(geometry: PathGeometry, n: Float64Array, at: number) {
    this.geometry = geometry;
    this.targetCount = n[at++]!;
    this.targets = n.subarray(at, (at += TARGET * this.targetCount));
    this.zoneCount = n[at++]!;
    this.zones = n.subarray(at, (at += ZONE * this.zoneCount));
    this.end = at;
  }

  /** The heading at s. */
  sample(s: number): HeadingSample {
    return this.sampleAt(this.geometry.sample(s));
  }

  /** The heading at a geometry sample already in hand. */
  sampleAt(g: GeometrySample): HeadingSample {
    const s = g.s;
    const t = this.targets;
    const last = TARGET * (this.targetCount - 1);
    let theta: number;
    let dTheta: number;
    let ddTheta: number;

    if (this.targetCount === 0) {
      theta = Math.atan2(g.tangentY, g.tangentX);
      dTheta = g.curvature;
      ddTheta = g.dCurvatureDs;
    } else if (s <= t[0]!) {
      theta = t[1]!;
      dTheta = s === t[0]! ? t[2]! : 0.0; // at the target itself, its rate too
      ddTheta = 0.0;
    } else if (s >= t[last]!) {
      theta = t[last + 1]!;
      dTheta = s === t[last]! ? t[last + 2]! : 0.0;
      ddTheta = 0.0;
    } else {
      let j = 0;
      while (t[j + TARGET]! <= s) j += TARGET;
      const length = t[j + TARGET]! - t[j]!;
      const turn = t[j + TARGET + 1]! - t[j + 1]!;
      const tau = (s - t[j]!) / length;
      // quintic Hermite: the targets, the rates m0 and m1 there, zero d²θ/ds² at both
      const m0 = t[j + 2]!;
      const m1 = t[j + TARGET + 2]!;
      const t2 = tau * tau;
      const t3 = t2 * tau;
      const t4 = t3 * tau;
      const h1 = tau - 6.0 * t3 + 8.0 * t4 - 3.0 * t4 * tau;
      const h4 = -4.0 * t3 + 7.0 * t4 - 3.0 * t4 * tau;
      const h1d = 1.0 - 18.0 * t2 + 32.0 * t3 - 15.0 * t4;
      const h4d = -12.0 * t2 + 28.0 * t3 - 15.0 * t4;
      const h1dd = -36.0 * tau + 96.0 * t2 - 60.0 * t3;
      const h4dd = -24.0 * tau + 84.0 * t2 - 60.0 * t3;
      theta = t[j + 1]! + turn * smoothstep5(tau) + length * (m0 * h1 + m1 * h4);
      dTheta = (turn * smoothstep5Slope(tau)) / length + m0 * h1d + m1 * h4d;
      ddTheta = (turn * smoothstep5Bend(tau)) / (length * length) + (m0 * h1dd + m1 * h4dd) / length;
    }

    const z = this.zones;
    for (let j = 0; j < z.length; j += ZONE) {
      const a = z[j]!;
      const b = z[j + 1]!;
      if (s < a || s > b) continue;
      const dx = z[j + 3]! - g.xMeters;
      const dy = z[j + 4]! - g.yMeters;
      const distSq = dx * dx + dy * dy;
      if (distSq < 1e-9) continue;
      const blend = z[j + 2]!;
      let w = 1.0;
      let dw = 0.0;
      let ddw = 0.0;
      if (blend > 0.0) {
        if (s < a + blend) {
          const tau = (s - a) / blend;
          w = smoothstep5(tau);
          dw = smoothstep5Slope(tau) / blend;
          ddw = smoothstep5Bend(tau) / (blend * blend);
        } else if (s > b - blend) {
          const tau = (b - s) / blend;
          w = smoothstep5(tau);
          dw = -smoothstep5Slope(tau) / blend;
          ddw = smoothstep5Bend(tau) / (blend * blend);
        }
      }
      const face = Math.atan2(dy, dx);
      const cross = g.tangentX * dy - g.tangentY * dx;
      const along = g.tangentX * dx + g.tangentY * dy;
      const dFace = cross / distSq;
      const ddFace = (2.0 * cross * along - g.curvature * along * distSq) / (distSq * distSq);

      const gap = wrap(face - theta);
      const newTheta = theta + w * gap;
      const newDTheta = dTheta + dw * gap + w * (dFace - dTheta);
      const newDdTheta = ddTheta + ddw * gap + 2.0 * dw * (dFace - dTheta) + w * (ddFace - ddTheta);
      theta = newTheta;
      dTheta = newDTheta;
      ddTheta = newDdTheta;
    }
    return { radians: wrap(theta), radiansPerMeter: dTheta, radiansPerMeterSquared: ddTheta };
  }
}

function clamp(s: number, g: PathGeometry): number {
  return s < 0.0 ? 0.0 : s > g.lengthMeters ? g.lengthMeters : s;
}

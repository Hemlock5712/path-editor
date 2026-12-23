// Speed along the path over s. Rust plans it (rust/src/profile.rs): the speed, acceleration and time on a grid along the
// path. This reads them at any distance or time.

/** Default grid spacing, metres. */
export const DEFAULT_GRID_METERS = 0.03;

export class VelocityProfile {
  readonly lengthMeters: number;
  /** Grid spacing actually used, metres (the path length split into equal cells). */
  readonly gridMeters: number;
  private readonly cells: number;
  /** s at each grid point, and each cell's length: uniform unless a cusp added a point (as in Java). */
  private readonly nodeS: Float64Array;
  private readonly cellLength: Float64Array;
  private readonly uniform: boolean;
  private readonly velocity: Float64Array; // m/s at each grid point, cells + 1
  private readonly accel: Float64Array; // m/s² in each cell, constant across it
  private readonly time: Float64Array; // s at each grid point

  /** Reads what VelocityProfile::write (rust/src/profile.rs) wrote at `at` in `n`, and keeps `n`. */
  constructor(n: Float64Array, at: number) {
    this.cells = n[at++]!;
    this.gridMeters = n[at++]!;
    this.uniform = n[at++]! !== 0;
    const take = (count: number) => n.subarray(at, (at += count));
    this.nodeS = take(this.cells + 1);
    this.cellLength = take(this.cells);
    this.velocity = take(this.cells + 1);
    this.accel = take(this.cells);
    this.time = take(this.cells + 1);
    this.lengthMeters = this.nodeS[this.cells]!;
  }

  /** Time to drive the whole path, seconds. */
  get totalTimeSeconds(): number {
    return this.time[this.cells]!;
  }

  /** Number of grid points (cells + 1). */
  get gridPointCount(): number {
    return this.cells + 1;
  }

  /** Planned speed at grid point i. */
  gridVelocity(i: number): number {
    return this.velocity[i]!;
  }

  /** Planned speed along the path at s, m/s. */
  velocityAt(s: number): number {
    const i = this.cellAt(s);
    const d = this.clampedOffset(s, i);
    const vSq = this.velocity[i]! * this.velocity[i]! + 2.0 * this.accel[i]! * d;
    return vSq > 0.0 ? Math.sqrt(vSq) : 0.0;
  }

  /** Planned acceleration at s, m/s² (constant across each grid cell). */
  accelerationAt(s: number): number {
    return this.accel[this.cellAt(s)]!;
  }

  /** Planned time to reach s, seconds. */
  timeAt(s: number): number {
    const i = this.cellAt(s);
    const d = this.clampedOffset(s, i);
    if (d <= 0.0) return this.time[i]!;
    return this.time[i]! + (2.0 * d) / (this.velocity[i]! + this.velocityAt(s));
  }

  /** Where the plan is at time t, metres along the path (clamped). */
  sAtTime(t: number): number {
    if (!(t > 0.0)) return 0.0;
    if (t >= this.time[this.cells]!) return this.lengthMeters;
    let lo = 0;
    let hi = this.cells - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (this.time[mid]! <= t) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    const tau = t - this.time[lo]!;
    let d = this.velocity[lo]! * tau + 0.5 * this.accel[lo]! * tau * tau;
    d = d < 0.0 ? 0.0 : d > this.cellLength[lo]! ? this.cellLength[lo]! : d;
    const s = this.nodeS[lo]! + d;
    return s > this.lengthMeters ? this.lengthMeters : s;
  }

  private cellAt(s: number): number {
    if (this.uniform) {
      const i = Math.floor(s / this.gridMeters);
      return i < 0 ? 0 : i >= this.cells ? this.cells - 1 : i;
    }
    let lo = 0;
    let hi = this.cells - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (this.nodeS[mid]! <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  private clampedOffset(s: number, i: number): number {
    const d = s - this.nodeS[i]!;
    return d < 0.0 ? 0.0 : d > this.cellLength[i]! ? this.cellLength[i]! : d;
  }
}

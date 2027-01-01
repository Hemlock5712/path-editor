// The 2026 field's bumps under the simulated robot: it climbs, tilts, can leave the ground at the top, and has
// only the grip its wheels' load gives it, so none in the air. The simulated run's time and drift then include
// the bump; the plan and the robot's own code know nothing of it.
//
// The robot is one rigid body on four stiff springs (the tread, the carpet and the frame giving a little). How
// much they give, and how it bounces, are guesses until measured on a robot: see SAG_METERS and DAMPING. Not
// modelled: the chassis or bumpers touching the ramp, each wheel's own slip, and odometry error in the air.

import { GRAVITY, type Ground, type GroundState, type RobotConfig } from "../../../core/src/index.ts";
import type { FieldDoc } from "../model/project.ts";
import { simFloorCapMetersPerSecondSquared } from "../model/traction.ts";

/** Two ramps along x that meet at a ridge. */
export interface Bump {
  readonly x: number;
  readonly y: number;
  readonly halfLengthMeters: number;
  readonly halfWidthMeters: number;
  readonly heightMeters: number;
  /** The ramps' rise over run. */
  readonly slope: number;
}

const IN = 0.0254;
const SLOPE = Math.tan((15 * Math.PI) / 180);

/** Between each hub and its trenches: 6.5 in high, 15° ramps, 47 in long, 73 in wide (checked against the field's CAD). */
export const FIELD_2026_BUMPS: readonly Bump[] = [3.645, -3.645].flatMap((x) =>
  [1, -1].map((side) => ({ x, y: side * (23.5 + 36.5) * IN, halfLengthMeters: 23.5 * IN, halfWidthMeters: 36.5 * IN, heightMeters: 6.5 * IN, slope: SLOPE })),
);

/** The field's bumps: the 2026 field's, for a field of its size; another field has none. */
export function bumpsOf(field: Pick<FieldDoc, "lengthMeters" | "widthMeters">): readonly Bump[] {
  return Math.abs(field.lengthMeters - 16.54) < 0.06 && Math.abs(field.widthMeters - 8.07) < 0.06 ? FIELD_2026_BUMPS : [];
}

/** The floor's height at a point, metres. */
export function groundHeight(bumps: readonly Bump[], x: number, y: number): number {
  for (const b of bumps) {
    const along = Math.abs(x - b.x);
    if (along <= b.halfLengthMeters && Math.abs(y - b.y) <= b.halfWidthMeters) return Math.max(0, b.heightMeters - along * b.slope);
  }
  return 0;
}

/** How far the robot's weight presses its wheels in, standing still: a guess at how stiff tread, carpet and frame are. */
export const SAG_METERS = 0.003;
/** The bounce's damping ratio (1 = none): a guess. */
export const DAMPING = 0.4;
/** Tilting inertia as a share of the turning inertia: a uniform box 0.8 m square and 0.5 m tall. */
const TILT_INERTIA_SHARE = 0.7;
/** How long after the last ramp the robot is taken to have settled. */
const SETTLE_SECONDS = 0.6;
const WHEEL_SAMPLES = 8;

/** The robot on the ground at one moment. */
export interface Stance {
  /** How far up the robot is, metres. */
  readonly z: number;
  /** The robot's slope along the field's x and y (rise over run). */
  readonly tiltX: number;
  readonly tiltY: number;
  /** All four wheels are off the ground. */
  readonly air: boolean;
  /** The lowest wheel's height off the ground, metres. */
  readonly gap: number;
}

export interface BumpOptions {
  readonly sagMeters?: number;
  readonly damping?: number;
}

export class BumpGround implements Ground {
  private readonly half: number;
  private readonly sag: number;
  private readonly cap: number;
  private readonly tiltInertia: number;
  private readonly spring: number;
  private readonly damper: number;
  /** Along a wheel from its lowest point, and how much higher the tread is there. */
  private readonly tread: readonly (readonly [number, number])[];
  private z = 0;
  private zv = 0;
  private tx = 0;
  private txv = 0;
  private ty = 0;
  private tyv = 0;
  private active = false;
  private quiet = 0;
  private air = false;
  private gap = 0;
  /** Whether the robot ever reached a bump. */
  touched = false;
  /** The robot's stance at each loop of the run. */
  readonly stances: Stance[] = [];

  constructor(
    private readonly bumps: readonly Bump[],
    private readonly robot: RobotConfig,
    /** The floor's cap in the sim's settings, m/s² (Infinity: none). */
    grip = Infinity,
    options: BumpOptions = {},
  ) {
    this.half = robot.moduleRadiusMeters / Math.SQRT2;
    const r = robot.wheelRadiusMeters;
    this.tread = Array.from({ length: WHEEL_SAMPLES }, (_, i) => {
      const dx = (r * (i + 1)) / WHEEL_SAMPLES;
      return [dx, r - Math.sqrt(Math.max(0, r * r - dx * dx))] as const;
    });
    this.cap = Math.min(grip, simFloorCapMetersPerSecondSquared(robot.frictionCoefficient, robot));
    this.tiltInertia = robot.momentOfInertiaKgM2 * TILT_INERTIA_SHARE;
    this.sag = options.sagMeters ?? SAG_METERS;
    this.spring = (robot.massKg * GRAVITY) / this.sag / 4;
    this.damper = (2 * (options.damping ?? DAMPING) * Math.sqrt(this.spring * 4 * robot.massKg)) / 4;
  }

  /** Where a wheel's lowest point sits when the round wheel rests on the ground here. */
  private wheelHeight(x: number, y: number): number {
    // most wheels most of the time have no bump under them, and bumps are apart, so there is one at most
    const r = this.robot.wheelRadiusMeters;
    const b = this.bumps.find((b) => Math.abs(y - b.y) <= b.halfWidthMeters && Math.abs(x - b.x) <= b.halfLengthMeters + r);
    if (!b) return 0;
    const height = (x: number) => {
      const along = Math.abs(x - b.x);
      return along <= b.halfLengthMeters ? Math.max(0, b.heightMeters - along * b.slope) : 0;
    };
    let top = height(x);
    for (const [dx, drop] of this.tread) top = Math.max(top, height(x + dx) - drop, height(x - dx) - drop);
    return top;
  }

  private near(x: number, y: number): boolean {
    const reach = this.robot.moduleRadiusMeters + this.robot.wheelRadiusMeters;
    return this.bumps.some((b) => Math.abs(x - b.x) < b.halfLengthMeters + reach && Math.abs(y - b.y) < b.halfWidthMeters + reach);
  }

  step(dt: number, k: number, s: GroundState, target: readonly [number, number, number]): readonly [number, number, number] | null {
    const near = this.near(s.x, s.y);
    if (!near && !this.active) return null;
    this.active = true;
    this.touched = true;
    this.quiet = near ? 0 : this.quiet + dt;
    if (this.quiet > SETTLE_SECONDS && !this.air) {
      this.active = false;
      this.z = this.zv = this.tx = this.txv = this.ty = this.tyv = this.gap = 0;
      return null;
    }

    const m = this.robot.massKg;
    const [cos, sin] = [Math.cos(s.heading), Math.sin(s.heading)];
    let [load, pushX, momentX, momentY] = [0, 0, 0, 0];
    let gap = Infinity;
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const rx = this.half * (a * cos - b * sin);
      const ry = this.half * (a * sin + b * cos);
      const ground = this.wheelHeight(s.x + rx, s.y + ry);
      const slope = (this.wheelHeight(s.x + rx + 0.002, s.y + ry) - this.wheelHeight(s.x + rx - 0.002, s.y + ry)) / 0.004;
      const press = ground - (this.z + this.tx * rx + this.ty * ry);
      const closing = slope * (s.vx - s.omega * ry) - (this.zv + this.txv * rx + this.tyv * ry);
      // the ground only pushes; a wheel past its sag is in the air
      const force = press > -this.sag ? Math.max(0, (m * GRAVITY) / 4 + this.spring * press + this.damper * closing) : 0;
      load += force;
      pushX -= force * slope;
      momentX += force * rx;
      momentY += force * ry;
      gap = Math.min(gap, -press);
    }
    this.air = load === 0;
    this.gap = this.air ? Math.max(0, gap) : 0;

    // the wheels turn as fast as they are told along the ramp, which is slower over the floor
    const rise = load > 0 ? -pushX / load : 0;
    const share = Math.min(1, load / (m * GRAVITY));
    let dvx = (target[0] / Math.hypot(1, rise) - s.vx) * k;
    let dvy = (target[1] - s.vy) * k;
    let dw = (target[2] - s.omega) * k;
    const most = this.cap * share * dt;
    const asked = Math.hypot(dvx, dvy);
    if (asked > most) {
      dvx *= most / asked;
      dvy *= most / asked;
    }
    const mostTurn = most / this.robot.moduleRadiusMeters;
    dw = Math.min(mostTurn, Math.max(-mostTurn, dw));

    // the ground's push up, the ramp's push back, and both of them tilting the robot about its centre of mass
    const ax = dvx / dt + pushX / m;
    const ay = dvy / dt;
    const h = this.robot.centerOfMassHeightMeters;
    this.zv += (load / m - GRAVITY + (dvx / dt) * rise) * dt;
    this.txv += ((momentX + m * ax * h) / this.tiltInertia) * dt;
    this.tyv += ((momentY + m * ay * h) / this.tiltInertia) * dt;
    this.z += this.zv * dt;
    this.tx += this.txv * dt;
    this.ty += this.tyv * dt;
    return [dvx + (pushX / m) * dt, dvy, dw];
  }

  loop(): void {
    this.stances.push({ z: this.z, tiltX: this.tx, tiltY: this.ty, air: this.air, gap: this.gap });
  }
}

/** A stretch with no wheel on the ground: nothing steers, drives or brakes. */
export interface AirTime {
  readonly from: number;
  readonly to: number;
  /** The most the lowest wheel cleared the ground by, metres. */
  readonly gapMeters: number;
}

/** Hops this short are the tread bouncing, and gaps this short between two hops are one flight. */
const SHORTEST_SECONDS = 0.05;

export function airTimes(t: readonly number[], stances: readonly Stance[]): AirTime[] {
  const out: { from: number; to: number; gapMeters: number }[] = [];
  stances.forEach((s, i) => {
    if (!s.air) return;
    const last = out.at(-1);
    if (last && t[i]! - last.to < SHORTEST_SECONDS - 1e-9) {
      last.to = t[i]!;
      last.gapMeters = Math.max(last.gapMeters, s.gap);
    } else out.push({ from: t[i]!, to: t[i]!, gapMeters: s.gap });
  });
  return out.filter((a) => a.to - a.from >= SHORTEST_SECONDS - 1e-9);
}

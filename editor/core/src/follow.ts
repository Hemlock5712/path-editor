// The path follower: a line-for-line port of lib's PathFollower, OutputLimiter and StoppingLaw
// (frc.team5712.path.follow), for the editor's sim preview. Keep the arithmetic in Java's order: the
// closed-loop golden traces (fixtures/follow) must come out to 1e-9.
//
// Left out, and Java-only: the moving goal (bindGoal), which the preview has no use for.

import { wrap } from "./angles.ts";
import { flipPose, flipSpeeds, type FieldFrame, type FieldSpeeds, type Pose } from "./frame.ts";
import { javaHypot } from "./jmath.ts";
import { PURE_ROTATION_METERS, Path, eventMeters, type PathSample } from "./path.ts";
import {
  driveAccelMetersPerSecondSquared,
  spinAccelCapRadPerSecSquared,
  spinCapRadPerSec,
  spinLeverMeters,
  tractionMetersPerSecondSquared,
  type RobotConfig,
} from "./robot.ts";

const DEG = Math.PI / 180.0;

// ------------------------------------------------------------------------------ settings

/** The settings a team may change (FollowerConfig in Java: the same names and defaults). */
export interface FollowerConfig {
  readonly robot: RobotConfig;
  readonly latencySeconds: number;
  readonly crossTrackKp: number;
  readonly headingKp: number;
  /** NaN = the robot's traction limit. */
  readonly brakeMetersPerSecondSquared: number;
  readonly easeInPerSecond: number;
  readonly headingEaseInPerSecond: number;
  readonly positionToleranceMeters: number;
  readonly headingToleranceRadians: number;
  /**
   * Once stopped on the goal, the finish leaves the robot alone until it is this far off (about 5× the pose's
   * noise); the width used is holdWidthMeters: at most 0.75× the position tolerance, at least the 3 mm deadband.
   */
  readonly holdMeters: number;
  /** The same for heading (holdWidthRadians). */
  readonly holdRadians: number;
  /** Finished: also slower than this, for settleSeconds. */
  readonly settledMetersPerSecond: number;
  readonly settleSeconds: number;
  /** Within this of a stopping end the finish (DriveToPose's law) takes over. */
  readonly finishRadiusMeters: number;
  /** A moving goal that moved and turned less than these is the same goal (Java only: the port has no moving goal). */
  readonly goalMoveMeters: number;
  readonly goalMoveRadians: number;
  /** When an on-the-fly drive plans again (Java's OnTheFly; carried here so the two configs match). */
  readonly replanMeters: number;
  readonly replanCooldownSeconds: number;
  readonly goalReplanMeters: number;
  readonly goalReplanCooldownSeconds: number;
}

/** The defaults for a robot, with any fields overridden by name (as FollowerConfig.Builder.set). */
export function followerConfig(robot: RobotConfig, options: Partial<Omit<FollowerConfig, "robot">> = {}): FollowerConfig {
  return {
    robot,
    latencySeconds: 0.05,
    crossTrackKp: 5.0,
    headingKp: 5.0,
    brakeMetersPerSecondSquared: Number.NaN,
    easeInPerSecond: 12.0,
    headingEaseInPerSecond: 5.0,
    positionToleranceMeters: 0.02,
    headingToleranceRadians: 1.0 * DEG,
    holdMeters: 0.015,
    holdRadians: 0.75 * DEG,
    settledMetersPerSecond: 0.05,
    settleSeconds: 0.1,
    finishRadiusMeters: 0.3,
    goalMoveMeters: 0.02,
    goalMoveRadians: 2.0 * DEG,
    replanMeters: 0.2,
    replanCooldownSeconds: 0.5,
    goalReplanMeters: 0.1,
    goalReplanCooldownSeconds: 0.2,
    ...options,
  };
}

/** The settings by name, without the robot. */
export type FollowerOptions = Partial<Omit<FollowerConfig, "robot">>;

/** robot.json's key for the follower's settings (FollowerConfig.ROBOT_FILE_KEY). */
export const FOLLOWER_FILE_KEY = "follower";

/**
 * What robot.json's "follower" section sets (FollowerConfig.fromRobotFile): the robot reads it at boot, so the
 * editor's preview follows with the same settings. `section` is that key's value, or undefined when the file
 * has none. A key that is not a setting, or not a number, is an error, as it is on the robot.
 */
export function followerOptionsFromRobotFile(section: unknown): FollowerOptions {
  if (section === undefined || section === null) return {};
  if (typeof section !== "object" || Array.isArray(section)) throw new Error(`robot.json: "${FOLLOWER_FILE_KEY}" must be an object`);
  const names = new Set(Object.keys(followerConfig(null as unknown as RobotConfig)).filter((k) => k !== "robot"));
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(section as Record<string, unknown>)) {
    if (!names.has(key) || typeof value !== "number") {
      throw new Error(`robot.json: "${FOLLOWER_FILE_KEY}" has no number setting "${key}" (the settings are FollowerConfig's)`);
    }
    out[key] = value;
  }
  return out;
}

/** The spin cap: the robot's, or 540°/s (FollowerConfig.maxOmegaRadPerSec). */
export function maxOmega(cfg: FollowerConfig): number {
  return spinCapRadPerSec(cfg.robot);
}

/** The spin acceleration cap: the robot's, or 720°/s² (FollowerConfig.maxAlphaRadPerSecSquared). */
export function maxAlpha(cfg: FollowerConfig): number {
  return spinAccelCapRadPerSecSquared(cfg.robot);
}

/** The stopping law's deceleration: the set one, or the robot's traction limit (FollowerConfig.brakeDecel). */
export function brakeDecel(cfg: FollowerConfig): number {
  return Number.isNaN(cfg.brakeMetersPerSecondSquared) ? tractionMetersPerSecondSquared(cfg.robot) : cfg.brakeMetersPerSecondSquared;
}

// ------------------------------------------------------------------------------ the laws

function copySign(magnitude: number, sign: number): number {
  return sign < 0 || Object.is(sign, -0) ? -Math.abs(magnitude) : Math.abs(magnitude);
}

/** DriveToPose's stopping law (StoppingLaw.java). */
export const StoppingLaw = {
  speed(distance: number, speedNow: number, decel: number, reactionSeconds: number, maxSpeed: number,
    easeIn: number, deadband: number): number {
    if (distance < deadband) return 0.0;
    const braking = Math.max(0.0, distance - speedNow * reactionSeconds);
    return Math.min(maxSpeed, Math.min(Math.sqrt(2.0 * decel * braking), easeIn * distance));
  },
  brake(distance: number, speedNow: number, decel: number, reactionSeconds: number, endSpeed: number): number {
    const braking = Math.max(0.0, distance - speedNow * reactionSeconds);
    return Math.sqrt(endSpeed * endSpeed + 2.0 * decel * braking);
  },
  spin(error: number, spinNow: number, alpha: number, reactionSeconds: number, maxOmega: number,
    easeIn: number, deadband: number): number {
    const angle = Math.abs(error);
    if (angle < deadband) return 0.0;
    const braking = Math.max(0.0, angle - Math.abs(spinNow) * reactionSeconds);
    const rate = Math.min(maxOmega, Math.min(Math.sqrt(2.0 * alpha * braking), easeIn * angle));
    return copySign(rate, error);
  },
};

/** The grip a push and a spin push take together (OutputLimiter.gripNeeded). */
function gripNeeded(push: number, spin: number): number {
  return Math.max(Math.sqrt(push * push + spin * spin), (push + spin) / 1.2071067811865476);
}

/** The one limit every output goes through (OutputLimiter.java). */
export class OutputLimiter {
  private readonly robot: RobotConfig;
  private readonly grip: number;
  private readonly lever: number;
  private readonly maxAlpha: number;
  vx = 0;
  vy = 0;
  omega = 0;

  constructor(robot: RobotConfig, budgetMetersPerSecondSquared: number, maxAlphaRadPerSecSquared: number) {
    this.robot = robot;
    this.grip = budgetMetersPerSecondSquared;
    this.lever = spinLeverMeters(robot);
    this.maxAlpha = maxAlphaRadPerSecSquared;
  }

  reset(vx: number, vy: number, omega: number): void {
    this.vx = vx;
    this.vy = vy;
    this.omega = omega;
  }

  limit(wantVx: number, wantVy: number, wantOmega: number, dt: number): void {
    let ax = (wantVx - this.vx) / dt;
    let ay = (wantVy - this.vy) / dt;
    let alpha = (wantOmega - this.omega) / dt;
    alpha = Math.max(-this.maxAlpha, Math.min(this.maxAlpha, alpha));
    const speedingUp = ax * this.vx + ay * this.vy > 0.0;
    if (speedingUp) {
      // only the push along the travel is the motors'; turning the velocity is the tread's grip
      const speed = Math.sqrt(this.vx * this.vx + this.vy * this.vy);
      const wheel = speed + Math.abs(this.omega) * this.robot.moduleRadiusMeters;
      const motor = driveAccelMetersPerSecondSquared(this.robot, wheel);
      const ux = this.vx / speed;
      const uy = this.vy / speed;
      const along = ax * ux + ay * uy;
      if (along > motor) {
        ax -= (along - motor) * ux;
        ay -= (along - motor) * uy;
      }
    }
    const total = gripNeeded(Math.sqrt(ax * ax + ay * ay), this.lever * Math.abs(alpha));
    if (total > this.grip) {
      const k = this.grip / total;
      ax *= k;
      ay *= k;
      alpha *= k;
    }
    this.vx += ax * dt;
    this.vy += ay * dt;
    this.omega += alpha * dt;
  }

  force(vx: number, vy: number, omega: number): void {
    this.vx = vx;
    this.vy = vy;
    this.omega = omega;
  }

  speed(): number {
    return Math.sqrt(this.vx * this.vx + this.vy * this.vy);
  }
}

// ------------------------------------------------------------------------------ the follower

export type Phase = "IDLE" | "TRACKING" | "TERMINAL" | "FINISHED" | "CANCELLED";

/** The phases in Java's enum order (the golden traces store ordinals). */
export const PHASES: readonly Phase[] = ["IDLE", "TRACKING", "TERMINAL", "FINISHED", "CANCELLED"];

const NOMINAL_LOOP_SECONDS = 0.02;
/** The follower's fixed numbers (PathFollower.java): see there. */
const WINDOW_METERS = 0.5;
const TERMINAL_TURN_RADIANS = 2.0 * DEG;
const STOP_DEADBAND_METERS = 0.003;
const HEADING_DEADBAND_RADIANS = 0.3 * DEG;
/** The hold is never wider than this share of the finish tolerance (FollowerConfig.HOLD_MAX_SHARE_OF_TOLERANCE). */
export const HOLD_MAX_SHARE_OF_TOLERANCE = 0.75;

/** The hold in use, m (FollowerConfig.holdWidthMeters): holdMeters, at most 0.75× the tolerance, at least 3 mm. */
export function holdWidthMeters(cfg: FollowerConfig): number {
  return Math.max(STOP_DEADBAND_METERS, Math.min(cfg.holdMeters, HOLD_MAX_SHARE_OF_TOLERANCE * cfg.positionToleranceMeters));
}

/** The same for heading, rad (FollowerConfig.holdWidthRadians). */
export function holdWidthRadians(cfg: FollowerConfig): number {
  return Math.max(HEADING_DEADBAND_RADIANS,
    Math.min(cfg.holdRadians, HOLD_MAX_SHARE_OF_TOLERANCE * cfg.headingToleranceRadians));
}
/** Progress reads no closer to a cusp than this (its tangent is undefined), and steps past it by as much. */
const CUSP_EDGE_METERS = 1e-3;
const MAX_PROGRESS_RATE = 8.0;
const ROLLING_LEAD_SECONDS = 0.3;
const BEHIND_METERS = 0.02;

/**
 * The output limiter's budget, m/s²: the robot's traction limit without its 10 % margin (the plan keeps it, so
 * feedback has that room) (PathFollower.limiterBudget).
 */
export function limiterBudget(cfg: FollowerConfig): number {
  return tractionMetersPerSecondSquared(cfg.robot) / cfg.robot.tractionShare;
}

/** One controller from path to pose (PathFollower.java; see there for the design). */
export class PathFollower {
  readonly path: Path;
  private readonly cfg: FollowerConfig;
  private readonly limiter: OutputLimiter;
  readonly rollingEnd: boolean;
  private readonly endSpeed: number;
  private readonly baseGoal: Pose; // red
  private readonly pureRotation: boolean;

  private readonly eventNames: string[] = [];
  private eventBaseS: number[] = [];
  private eventS: number[] = [];
  private eventFired: boolean[] = [];
  private readonly listeners: ((name: string) => void)[] = [];

  private frame: FieldFrame = "RED";
  private goal: Pose;
  private phaseNow: Phase = "IDLE";
  private s = 0;
  private lastS = 0;
  private lastTime = 0;
  private startTime = 0;
  private settledSince = Number.NaN;
  private holdingPosition = false;
  private holdingHeading = false;
  private crossTrack = 0;
  private refX = 0;
  private refY = 0;
  private refHeading = 0;
  private active: Path;

  constructor(path: Path, config: FollowerConfig) {
    this.path = path;
    this.active = path;
    this.cfg = config;
    this.limiter = new OutputLimiter(config.robot, limiterBudget(config), maxAlpha(config));
    this.endSpeed = path.spec.endMetersPerSecond;
    this.rollingEnd = this.endSpeed > 0.0;
    const end = path.sample(path.lengthMeters);
    this.baseGoal = { xMeters: end.xMeters, yMeters: end.yMeters, headingRadians: end.headingRadians };
    this.goal = this.baseGoal;
    this.pureRotation = path.lengthMeters <= 1.5 * PURE_ROTATION_METERS;
    for (const e of path.spec.events) this.addEvent(e.name, eventMeters(e, path.geometry));
  }

  /** An event at sMeters along the path (the file's own events are already added). */
  addEvent(name: string, sMeters: number): this {
    this.eventNames.push(name);
    const n = this.eventNames.length;
    const base = this.eventBaseS.slice();
    base.push(Math.max(0.0, Math.min(this.path.lengthMeters, sMeters)));
    for (let i = n - 1; i > 0 && base[i - 1]! > base[i]!; i--) {
      const t = base[i - 1]!;
      base[i - 1] = base[i]!;
      base[i] = t;
      const moved = this.eventNames.splice(i, 1)[0]!;
      this.eventNames.splice(i - 1, 0, moved);
    }
    this.eventBaseS = base;
    this.eventS = base.slice();
    this.eventFired = new Array<boolean>(n).fill(false);
    return this;
  }

  /** Adds a listener called with each event's name as it fires. */
  onEvent(listener: (name: string) => void): this {
    this.listeners.push(listener);
    return this;
  }

  start(timeSeconds: number, measuredPose: Pose, measuredVelocity: FieldSpeeds, frame: FieldFrame,
    handedCommand: FieldSpeeds = measuredVelocity): void {
    this.frame = frame;
    this.goal = this.baseGoal;
    const cmd = flipSpeeds(frame, handedCommand);
    this.limiter.reset(cmd.vxMetersPerSecond, cmd.vyMetersPerSecond, cmd.omegaRadPerSec);
    const p = flipPose(frame, measuredPose);
    this.active = this.path;
    this.s = 0.0;
    this.updateProgress(p);
    this.startBehind(p, cmd);
    this.lastS = this.s;
    this.lastTime = timeSeconds;
    this.startTime = timeSeconds;
    this.settledSince = Number.NaN;
    this.holdingPosition = false;
    this.holdingHeading = false;
    this.phaseNow = "TRACKING";
    this.eventS = this.eventBaseS.slice();
    this.eventFired.fill(false);
  }

  step(timeSeconds: number, measuredPose: Pose, measuredVelocity: FieldSpeeds): FieldSpeeds {
    if (this.phaseNow === "IDLE") throw new Error("step() before start()");
    if (this.phaseNow === "FINISHED" || this.phaseNow === "CANCELLED") {
      return this.rollingEnd && this.phaseNow === "FINISHED"
        ? this.output()
        : { vxMetersPerSecond: 0.0, vyMetersPerSecond: 0.0, omegaRadPerSec: 0.0 };
    }
    const dt = timeSeconds > this.lastTime
      ? Math.max(0.001, Math.min(0.1, timeSeconds - this.lastTime))
      : NOMINAL_LOOP_SECONDS;
    this.lastTime = timeSeconds;
    const pose = flipPose(this.frame, measuredPose);
    const vel = flipSpeeds(this.frame, measuredVelocity);
    if (!(Number.isFinite(pose.xMeters) && Number.isFinite(pose.yMeters) && Number.isFinite(pose.headingRadians))) {
      this.limiter.limit(0.0, 0.0, 0.0, dt);
      return this.output();
    }

    this.updateProgress(pose);
    const active = this.active;
    const remaining = active.lengthMeters - this.s;
    if (this.phaseNow === "TRACKING" && this.readyToFinish(remaining)) this.phaseNow = "TERMINAL";
    let want: FieldSpeeds;
    if (this.phaseNow === "TERMINAL") {
      want = this.driveToGoal(pose);
    } else if (this.pureRotation) {
      want = this.turnOnTheSpot(pose);
    } else {
      want = this.followPath(pose, remaining, timeSeconds);
    }

    this.limiter.limit(want.vxMetersPerSecond, want.vyMetersPerSecond, want.omegaRadPerSec, dt);

    const progress = this.s;
    const rate = Math.max(0.0, Math.min(MAX_PROGRESS_RATE, (progress - this.lastS) / dt));
    this.lastS = progress;
    const lead = 0.5 * rate * dt; // half the travel to the next loop
    this.fireEventsUpTo(progress + lead);
    if (this.phaseNow === "TERMINAL" && this.arrived(pose)) this.fireEventsUpTo(active.lengthMeters);
    this.checkFinished(timeSeconds, pose, vel, remaining, lead);
    return this.output();
  }

  /** The DriveToPose finish takes over near a stopping end once the plan has turned (PathFollower.readyToFinish). */
  private readyToFinish(remaining: number): boolean {
    const active = this.active;
    const turnLeft = active.sample(active.lengthMeters).headingRadians - active.heading.sample(this.s).radians;
    return !this.rollingEnd && remaining < this.cfg.finishRadiusMeters && Math.abs(wrap(turnLeft)) <= TERMINAL_TURN_RADIANS
      && Number.isNaN(active.geometry.nextCusp(this.s));
  }

  /** Along the path (PathFollower.followPath). */
  private followPath(pose: Pose, remaining: number, timeSeconds: number): FieldSpeeds {
    const cfg = this.cfg;
    const active = this.active;
    const profile = active.profile;
    let lead = Math.max(cfg.latencySeconds, NOMINAL_LOOP_SECONDS); // at least one loop (PathFollower.java readAheadSeconds)
    if (active.spec.startMetersPerSecond > 0.0) {
      // a rolling start: the lead builds up over ROLLING_LEAD_SECONDS (PathFollower.java)
      lead *= Math.min(1.0, (timeSeconds - this.startTime) / ROLLING_LEAD_SECONDS);
    }
    let sAhead = profile.sAtTime(profile.timeAt(this.s) + lead);
    const cusp = active.geometry.nextCusp(this.s);
    if (sAhead > cusp - CUSP_EDGE_METERS) {
      // the plan stops at a cusp and comes back: read ahead no further than the stop, on this side of it
      sAhead = Math.max(this.s, cusp - CUSP_EDGE_METERS);
    }
    const here: PathSample = active.sample(this.s);
    const ahead: PathSample = active.sample(sAhead);
    const brake = StoppingLaw.brake(remaining, this.limiter.speed(), brakeDecel(cfg), cfg.latencySeconds, this.endSpeed);
    const speed = Math.min(ahead.metersPerSecond, brake);
    const nx = -here.tangentY;
    const ny = here.tangentX;
    this.crossTrack = (pose.xMeters - here.xMeters) * nx + (pose.yMeters - here.yMeters) * ny;
    const sideways = -cfg.crossTrackKp * this.crossTrack;
    const headingError = wrap(here.headingRadians - pose.headingRadians);
    const omega = speed * ahead.headingRadiansPerMeter + cfg.headingKp * headingError;
    this.refX = here.xMeters;
    this.refY = here.yMeters;
    this.refHeading = here.headingRadians;
    return {
      vxMetersPerSecond: speed * ahead.tangentX + sideways * nx,
      vyMetersPerSecond: speed * ahead.tangentY + sideways * ny,
      omegaRadPerSec: this.clampSpin(omega),
    };
  }

  /** A turn on the spot (PathFollower.turnOnTheSpot). */
  private turnOnTheSpot(pose: Pose): FieldSpeeds {
    const cfg = this.cfg;
    const active = this.active;
    const goal = this.goal;
    const profile = active.profile;
    // at least one loop ahead, or a robot at rest reads 0 m/s and never starts (PathFollower.java readAheadSeconds)
    const ahead = active.sample(profile.sAtTime(profile.timeAt(this.s) + Math.max(cfg.latencySeconds, NOMINAL_LOOP_SECONDS)));
    const headingError = wrap(active.heading.sample(this.s).radians - pose.headingRadians);
    const omega = ahead.metersPerSecond * ahead.headingRadiansPerMeter + cfg.headingKp * headingError;
    this.crossTrack = javaHypot(goal.xMeters - pose.xMeters, goal.yMeters - pose.yMeters);
    this.refX = goal.xMeters;
    this.refY = goal.yMeters;
    this.refHeading = active.heading.sample(this.s).radians;
    return {
      vxMetersPerSecond: cfg.crossTrackKp * (goal.xMeters - pose.xMeters),
      vyMetersPerSecond: cfg.crossTrackKp * (goal.yMeters - pose.yMeters),
      omegaRadPerSec: this.clampSpin(omega),
    };
  }

  /** The finish: DriveToPose's stopping law at the goal (PathFollower.driveToGoal). */
  private driveToGoal(pose: Pose): FieldSpeeds {
    const cfg = this.cfg;
    const goal = this.goal;
    const ex = goal.xMeters - pose.xMeters;
    const ey = goal.yMeters - pose.yMeters;
    const d = Math.sqrt(ex * ex + ey * ey);
    const headingError = wrap(goal.headingRadians - pose.headingRadians);
    const positionHold = holdWidthMeters(cfg);
    const headingHold = holdWidthRadians(cfg);
    // (Java also ends the hold when a moving goal moves 3 mm or 0.3° from where it was taken; the port's goal
    // never moves, so that can't happen here.)
    this.holdingPosition = d < STOP_DEADBAND_METERS || (this.holdingPosition && d < positionHold);
    this.holdingHeading = Math.abs(headingError) < HEADING_DEADBAND_RADIANS
      || (this.holdingHeading && Math.abs(headingError) < headingHold);
    const speed = StoppingLaw.speed(d, this.limiter.speed(), brakeDecel(cfg), cfg.latencySeconds,
      this.active.spec.maxMetersPerSecond, cfg.easeInPerSecond,
      this.holdingPosition ? positionHold : STOP_DEADBAND_METERS);
    const omega = StoppingLaw.spin(headingError, this.limiter.omega, maxAlpha(cfg),
      cfg.latencySeconds, maxOmega(cfg), cfg.headingEaseInPerSecond,
      this.holdingHeading ? headingHold : HEADING_DEADBAND_RADIANS);
    this.crossTrack = 0.0;
    this.refX = goal.xMeters;
    this.refY = goal.yMeters;
    this.refHeading = goal.headingRadians;
    return {
      vxMetersPerSecond: d > 1e-6 ? (ex / d) * speed : 0.0,
      vyMetersPerSecond: d > 1e-6 ? (ey / d) * speed : 0.0,
      omegaRadPerSec: omega,
    };
  }

  private clampSpin(omega: number): number {
    return Math.max(-maxOmega(this.cfg), Math.min(maxOmega(this.cfg), omega));
  }

  private arrived(pose: Pose): boolean {
    return javaHypot(this.refX - pose.xMeters, this.refY - pose.yMeters) < this.cfg.positionToleranceMeters
      && Math.abs(wrap(this.goal.headingRadians - pose.headingRadians)) < this.cfg.headingToleranceRadians;
  }

  /** Interrupted: stops tracking; events that haven't fired never will. */
  cancel(): void {
    if (this.phaseNow === "TRACKING" || this.phaseNow === "TERMINAL") this.phaseNow = "CANCELLED";
  }

  isFinished(): boolean {
    return this.phaseNow === "FINISHED";
  }

  /** The last command, in the robot's frame. */
  endCommand(): FieldSpeeds {
    return this.output();
  }

  private output(): FieldSpeeds {
    return flipSpeeds(this.frame, {
      vxMetersPerSecond: this.limiter.vx,
      vyMetersPerSecond: this.limiter.vy,
      omegaRadPerSec: this.limiter.omega,
    });
  }

  /** Behind the path's start, the same path is planned with the speed the robot can reach on the way to it (PathFollower.startBehind). */
  private startBehind(pose: Pose, velocity: FieldSpeeds): void {
    const start = this.path.sample(0.0);
    const behind = (start.xMeters - pose.xMeters) * start.tangentX + (start.yMeters - pose.yMeters) * start.tangentY;
    if (this.pureRotation || this.s > 1e-6 || !(behind > BEHIND_METERS)) return;
    const spec = this.path.spec;
    const along = Math.max(0.0, velocity.vxMetersPerSecond * start.tangentX + velocity.vyMetersPerSecond * start.tangentY);
    const accel = Math.min(brakeDecel(this.cfg), spec.maxMetersPerSecondSquared);
    const speed = Math.min(spec.maxMetersPerSecond, Math.sqrt(along * along + 2.0 * accel * behind));
    this.active = Path.build({ ...spec, startMetersPerSecond: Math.max(start.metersPerSecond, speed) }, this.cfg.robot);
  }

  private updateProgress(pose: Pose): void {
    if (this.pureRotation) {
      this.s = this.turnProgress(pose.headingRadians);
      return;
    }
    const geometry = this.active.geometry;
    if (geometry.cusps.length > 0) {
      this.updateProgressAroundCusps(pose);
      return;
    }
    this.s = this.nearestAlong(pose, 0.0, geometry.lengthMeters);
  }

  /** The closest point, followed along the path from the last one while it gets closer (PathFollower.nearestAlong). */
  private nearestAlong(pose: Pose, lo: number, hi: number): number {
    const geometry = this.active.geometry;
    let at = this.s;
    let distance = Infinity;
    for (;;) {
      const near = geometry.projectWithin(pose.xMeters, pose.yMeters,
        Math.max(lo, at - WINDOW_METERS), Math.min(hi, at + WINDOW_METERS));
      if (!(near.distanceMeters < distance - 1e-3)) return at;
      at = near.s;
      distance = near.distanceMeters;
      if (distance <= WINDOW_METERS) return at;
    }
  }

  /** Progress on a path that doubles back: stays on the robot's side of the next cusp (PathFollower.java). */
  private updateProgressAroundCusps(pose: Pose): void {
    const geometry = this.active.geometry;
    const next = geometry.nextCusp(this.s);
    const prev = geometry.previousCusp(this.s);
    const lo = Number.isNaN(prev) ? 0.0 : prev + CUSP_EDGE_METERS;
    const hi = Number.isNaN(next) ? geometry.lengthMeters : next - CUSP_EDGE_METERS;
    this.s = this.nearestAlong(pose, lo, hi);
    if (!Number.isNaN(next) && next - this.s <= this.cfg.positionToleranceMeters) {
      this.s = Math.min(geometry.lengthMeters, next + CUSP_EDGE_METERS);
    }
  }

  private turnProgress(heading: number): number {
    const profile = this.path.heading;
    const length = this.path.lengthMeters;
    const steps = 64;
    const s = this.s;
    let prevS = s;
    let prevErr = wrap(profile.sample(s).radians - heading);
    let best = s;
    let bestErr = Math.abs(prevErr);
    for (let i = 1; i <= steps; i++) {
      const si = s + ((length - s) * i) / steps;
      const err = wrap(profile.sample(si).radians - heading);
      if (Math.sign(err) !== Math.sign(prevErr) && prevErr !== 0.0) {
        let lo = prevS;
        let hi = si;
        for (let k = 0; k < 30; k++) {
          const mid = 0.5 * (lo + hi);
          const e = wrap(profile.sample(mid).radians - heading);
          if (Math.sign(e) === Math.sign(prevErr)) {
            lo = mid;
          } else {
            hi = mid;
          }
        }
        return 0.5 * (lo + hi);
      }
      if (Math.abs(err) < bestErr) {
        best = si;
        bestErr = Math.abs(err);
      }
      prevS = si;
      prevErr = err;
    }
    return best;
  }

  /** lead: half a loop's travel, so a rolling end hands over on the loop nearest its line, as events fire (Java's). */
  private checkFinished(t: number, pose: Pose, vel: FieldSpeeds, remaining: number, lead: number): void {
    if (this.rollingEnd) {
      const end = this.active.sample(this.active.lengthMeters);
      const past = (pose.xMeters - end.xMeters) * end.tangentX + (pose.yMeters - end.yMeters) * end.tangentY;
      // at the end's line (nearest loop), once near the end (a path can start beyond that line, e.g. an on-the-fly one)
      if (remaining <= 1e-6 || (past + lead >= 0.0 && remaining <= WINDOW_METERS)) this.finish();
      return;
    }
    if (this.phaseNow !== "TERMINAL") return;
    const cfg = this.cfg;
    const d = javaHypot(this.refX - pose.xMeters, this.refY - pose.yMeters);
    const yaw = Math.abs(wrap(this.goal.headingRadians - pose.headingRadians));
    const speed = javaHypot(vel.vxMetersPerSecond, vel.vyMetersPerSecond);
    const ok = d < cfg.positionToleranceMeters && yaw < cfg.headingToleranceRadians && speed < cfg.settledMetersPerSecond;
    if (!ok) {
      this.settledSince = Number.NaN;
    } else if (Number.isNaN(this.settledSince)) {
      this.settledSince = t;
    }
    if (ok && t - this.settledSince >= cfg.settleSeconds - 1e-9) this.finish();
  }

  private finish(): void {
    this.fireEventsUpTo(Infinity);
    this.phaseNow = "FINISHED";
    if (!this.rollingEnd) this.limiter.force(0.0, 0.0, 0.0);
  }

  private fireEventsUpTo(sNow: number): void {
    for (let i = 0; i < this.eventS.length; i++) {
      if (!this.eventFired[i] && this.eventS[i]! <= sNow) {
        this.eventFired[i] = true;
        for (const l of this.listeners) l(this.eventNames[i]!);
      }
    }
  }

  // ------------------------------------------------------------------------------ telemetry

  get phase(): Phase {
    return this.phaseNow;
  }

  /** Progress along the path, metres. */
  get progressMeters(): number {
    return this.s;
  }

  /** Signed distance from the path, metres (positive left; 0 in the terminal phase). */
  get crossTrackMeters(): number {
    return this.crossTrack;
  }

  /** The pose the follower is steering for, in the robot's frame. */
  get reference(): Pose {
    return flipPose(this.frame, { xMeters: this.refX, yMeters: this.refY, headingRadians: this.refHeading });
  }

  /** Every event's name, in firing order, and its metres along the path. */
  get events(): { name: string; sMeters: number }[] {
    return this.eventNames.map((name, i) => ({ name, sMeters: this.eventBaseS[i]! }));
  }
}

// The Rust library (rust/, built by tools/build-wasm.mjs) in the browser and in Node: the same planner, through the same
// functions (rust/src/robot_link.rs), as the robot's Java calls. Whole arrays go in and come back; nothing is worked out
// here. The array layouts are in robot_link.rs.

import type { Footprint } from "./footprint.ts";
import type { RobotConfig } from "./robot.ts";

/** Matches LAYOUT in rust/src/robot_link.rs. */
const LAYOUT = 1;
const QUERY_NUMBERS = 10;
const MESSAGE_BYTES = 512;
/** A 50 m path takes about 9,000; more is made when one doesn't fit. */
const OUT_NUMBERS = 16384;

interface Exports {
  readonly memory: WebAssembly.Memory;
  myelin_layout(): number;
  myelin_start(): void;
  myelin_panic(): number;
  myelin_alloc(count: number): number;
  myelin_free(at: number, count: number): void;
  myelin_planner_new(numbers: number, count: number, message: number, size: number): number;
  myelin_planner_free(planner: number): void;
  myelin_plan(planner: number, query: number, out: number, capacity: number, message: number, size: number): bigint;
  myelin_clearance(planner: number, x: number, y: number, heading: number): number;
}

/** The Rust code panicked. That copy of the library is finished: load another. */
export class RustPanic extends Error {
  override readonly name = "RustPanic";
}

export class RustLibrary {
  private readonly rust: Exports;
  private dead: string | null = null;

  constructor(module: WebAssembly.Module) {
    this.rust = new WebAssembly.Instance(module).exports as unknown as Exports;
    const layout = this.rust.myelin_layout();
    if (layout !== LAYOUT) throw new Error(`the Rust library has layout ${layout}, the editor needs ${LAYOUT}: run tools/build-wasm.mjs`);
    this.rust.myelin_start();
  }

  /** Calls Rust, turning a panic into a RustPanic with its message. */
  call<T>(work: (rust: Exports) => T): T {
    if (this.dead !== null) throw new RustPanic(this.dead);
    try {
      return work(this.rust);
    } catch (e) {
      if (!(e instanceof WebAssembly.RuntimeError)) throw e;
      const at = this.rust.myelin_panic();
      this.dead = at === 0 ? e.message : this.text(at);
      throw new RustPanic(this.dead);
    }
  }

  /** `count` doubles in Rust's memory. Look them up again after every call: growing the memory moves it. */
  numbers(at: number, count: number): Float64Array {
    return new Float64Array(this.rust.memory.buffer, at, count);
  }

  /** The UTF-8 text at `at`, up to its zero. */
  text(at: number): string {
    const bytes = new Uint8Array(this.rust.memory.buffer);
    return new TextDecoder().decode(bytes.slice(at, bytes.indexOf(0, at)));
  }
}

export interface PlanQuery {
  readonly start: readonly [x: number, y: number, heading: number];
  /** Field frame, m/s. */
  readonly velocity: readonly [x: number, y: number];
  readonly goal: readonly [x: number, y: number, heading: number];
  readonly endSpeed: number;
  /** The direction to arrive in, or NaN for any. */
  readonly endTangent: number;
}

export interface PlannerSetup {
  readonly robot: RobotConfig;
  readonly bumperLengthMeters: number;
  readonly bumperWidthMeters: number;
  readonly marginMeters: number;
  readonly maxMetersPerSecond: number;
  readonly maxMetersPerSecondSquared: number;
  readonly footprint: Footprint;
  readonly fieldLengthMeters: number;
  readonly fieldWidthMeters: number;
  readonly obstacles: readonly (readonly (readonly [number, number])[])[];
}

/** In the order read_planner takes them (as Java's PosePlanner.numbers). */
export function plannerNumbers(p: PlannerSetup): number[] {
  const r = p.robot;
  const m = r.driveMotor;
  const f = p.footprint;
  return [
    r.massKg, r.momentOfInertiaKgM2, r.moduleRadiusMeters, r.wheelRadiusMeters, r.driveGearRatio,
    m.nominalVolts, m.stallTorqueNewtonMeters, m.stallCurrentAmps, m.freeSpeedRadPerSec, r.driveMotorCount,
    r.statorCurrentLimitAmps, r.frictionCoefficient, r.maxWheelMetersPerSecond, r.maxAngularRadPerSec,
    r.maxAngularRadPerSecSquared, r.centerOfMassHeightMeters, r.tipDistanceMeters, r.tractionShare,
    // the arc step, refits and check step are only for the old planner's own search; Java sends the same defaults
    p.bumperLengthMeters, p.bumperWidthMeters, p.marginMeters, (30 * Math.PI) / 180, 8, 0.02,
    p.maxMetersPerSecond, p.maxMetersPerSecondSquared, f.frontMeters, f.backMeters, f.leftMeters, f.rightMeters,
    p.fieldLengthMeters, p.fieldWidthMeters, p.obstacles.length,
    ...p.obstacles.flatMap((o) => [o.length, ...o.flat()]),
  ];
}

export interface PosePlan {
  /** Keeps the margin all the way. True even when it hits, if an end does: it only comes no closer than that end. */
  readonly clear: boolean;
  /** The smallest gap to anything, metres; minus the overlap where the robot hits. */
  readonly minClearanceMeters: number;
  readonly routeMeters: number;
  /** The corners the curve was rounded from, ends included. The curve doesn't go through them. */
  readonly corners: readonly (readonly [number, number])[];
  /** Everything Rust sent, as in robot_link.rs's write_plan; the path starts at pathAt. */
  readonly numbers: Float64Array;
  readonly pathAt: number;
}

/** The planner for one field, robot and outline. Building it takes a tenth of a second or more: keep it, off the UI thread. */
export class RustPosePlanner {
  private readonly library: RustLibrary;
  private planner: number;
  private readonly query: number;
  private readonly message: number;
  private out: number;
  private capacity = OUT_NUMBERS;

  constructor(library: RustLibrary, setup: readonly number[]) {
    this.library = library;
    const { at, message, planner } = library.call((rust) => {
      const at = rust.myelin_alloc(setup.length);
      const message = rust.myelin_alloc(MESSAGE_BYTES / 8);
      library.numbers(at, setup.length).set(setup);
      return { at, message, planner: rust.myelin_planner_new(at, setup.length, message, MESSAGE_BYTES) };
    });
    const why = planner === 0 ? library.text(message) : "";
    library.call((rust) => {
      rust.myelin_free(at, setup.length);
      if (planner === 0) rust.myelin_free(message, MESSAGE_BYTES / 8);
    });
    if (planner === 0) throw new Error(why);
    this.planner = planner;
    this.message = message;
    this.query = library.call((rust) => rust.myelin_alloc(QUERY_NUMBERS));
    this.out = library.call((rust) => rust.myelin_alloc(this.capacity));
  }

  /** The best path it finds, clear or not. Throws when there is no way at all, with why. */
  plan(q: PlanQuery): PosePlan {
    let count = this.callPlan(q);
    if (count < 0) {
      this.library.call((rust) => rust.myelin_free(this.out, this.capacity));
      this.capacity = -count;
      this.out = this.library.call((rust) => rust.myelin_alloc(this.capacity));
      count = this.callPlan(q);
    }
    if (count === 0) throw new Error(this.library.text(this.message));
    const n = this.library.numbers(this.out, count).slice();
    const corners = Array.from({ length: n[4]! }, (_, i): [number, number] => [n[5 + 2 * i]!, n[6 + 2 * i]!]);
    return { clear: n[0] !== 0, minClearanceMeters: n[1]!, routeMeters: n[2]!, corners, numbers: n, pathAt: 5 + 2 * corners.length };
  }

  /** The gap from the robot standing at a pose to the nearest thing; minus the overlap when it hits. */
  clearanceMeters(x: number, y: number, heading: number): number {
    return this.library.call((rust) => rust.myelin_clearance(this.alive(), x, y, heading));
  }

  /** Gives its memory back. */
  close(): void {
    const planner = this.alive();
    this.planner = 0;
    this.library.call((rust) => {
      rust.myelin_planner_free(planner);
      rust.myelin_free(this.query, QUERY_NUMBERS);
      rust.myelin_free(this.message, MESSAGE_BYTES / 8);
      rust.myelin_free(this.out, this.capacity);
    });
  }

  private callPlan(q: PlanQuery): number {
    return this.library.call((rust) => {
      this.library.numbers(this.query, QUERY_NUMBERS).set([...q.start, ...q.velocity, ...q.goal, q.endSpeed, q.endTangent]);
      return Number(rust.myelin_plan(this.alive(), this.query, this.out, this.capacity, this.message, MESSAGE_BYTES));
    });
  }

  private alive(): number {
    if (this.planner === 0) throw new Error("the planner is closed");
    return this.planner;
  }
}

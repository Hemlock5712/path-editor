// Finds the quickest cycle between places to score and places to pick up. Every leg is the path that would be saved (made
// and shaped by the editor's own Optimise path), and its time is the simulated run's: the robot's follower driving it on
// the simulated drivetrain, over the bumps (app/src/sim). Optimise sees a flat floor, so how fast to take a bump, and
// whether to go round by the trench, is settled here by driving each choice.

import { BUMPERS, makeConstraintZone, makeWaypoint, PathGeometry, plannerNumbers, rust, RustPanic, RustPosePlanner, type PathSpec } from "../../core/src/index.ts";
import { analyse, CHECKS, type Analysis, type AnalysisInput } from "../../app/src/compute/analysis.ts";
import { findPath } from "../../app/src/compute/findPath.ts";
import { DEFAULT_OPTIONS } from "../../app/src/compute/optimiser.ts";
import { round5, waypointAtS } from "../../app/src/model/positions.ts";
import { draftSpec, makeEditorPath, type FieldDoc, type PathDefaults, type RobotSettings, type SimPreviewSettings } from "../../app/src/model/project.ts";
import { bumpsOf, SAG_METERS } from "../../app/src/sim/bump.ts";
import { driveOf } from "../../app/src/sim/drive.ts";
import { simulate, type SimPreview, type SimResult } from "../../app/src/sim/preview.ts";
import type { Spot } from "./spots.ts";

export interface Setup {
  readonly robot: RobotSettings;
  readonly field: FieldDoc;
  readonly defaults: PathDefaults;
  /** The simulated drivetrain. */
  readonly sim: SimPreviewSettings;
  /** The robot's height, if the user gave it: too tall for the trench means over the bump. */
  readonly heightMeters?: number | undefined;
}

export interface Leg {
  readonly from: Spot;
  readonly to: Spot;
  readonly spec: PathSpec;
  readonly analysis: Analysis;
  readonly crosses: "bump" | "trench" | null;
  /** The simulated run: the leg's time is when it arrives. */
  readonly run: SimPreview;
  /** The most it does over the bump, m/s, when that had to be held down. */
  readonly bumpLimit: number | null;
}

export interface Cycle {
  readonly score: Spot;
  readonly pickup: Spot;
  readonly out: Leg;
  readonly back: Leg;
  readonly driveSeconds: number;
}

export interface Search {
  /** Quickest first. */
  readonly cycles: readonly Cycle[];
  /** Pairs left out, with why. */
  readonly failed: readonly string[];
}

/** How hard each leg is shaped. A longer search can settle on a way round the short one beats, so both are tried. */
const EVALUATIONS = [150, 1000];
/** By way of the trench is rarely quicker: one look. */
const TRENCH_EVALUATIONS = [150];

export function inputFor(spec: PathSpec, { robot, field }: Pick<Setup, "robot" | "field">): AnalysisInput {
  return {
    spec,
    robot: robot.config,
    bumperLengthMeters: robot.bumperLengthMeters,
    bumperWidthMeters: robot.bumperWidthMeters,
    footprints: robot.footprints,
    fieldLengthMeters: field.lengthMeters,
    fieldWidthMeters: field.widthMeters,
    obstacles: field.obstacles,
  };
}

/** Planners for one search: building one takes about 0.2 s. */
class Planners {
  private readonly kept = new Map<string, RustPosePlanner>();

  readonly get = (numbers: number[]): RustPosePlanner => {
    const key = numbers.join();
    let planner = this.kept.get(key);
    if (!planner) this.kept.set(key, (planner = new RustPosePlanner(rust(), numbers)));
    return planner;
  };

  close(): void {
    for (const p of this.kept.values()) {
      try {
        p.close();
      } catch (e) {
        if (!(e instanceof RustPanic)) throw e; // its memory went with the library
      }
    }
  }
}

/** The hub line, and where the bump ends and the trench's lane begins (editor/app/src/ui/fieldArt.ts), metres. */
const HUB_LINE = 3.645;
const BUMP_EDGE = 2.6;

export function crossing(a: Analysis): Leg["crosses"] {
  const { x, y } = a.stations;
  for (let i = 1; i < x.length; i++) {
    for (const line of [HUB_LINE, -HUB_LINE]) if (x[i - 1]! < line !== x[i]! < line) return Math.abs(y[i]!) < BUMP_EDGE ? "bump" : "trench";
  }
  return null;
}

/** The trench's room under its arm: 22.25 in. */
export const TRENCH_HEIGHT_METERS = 0.565;
/** The middle of a trench's lane, metres from the field's centre line. */
const TRENCH_LANE = 3.4;

/** Speeds tried over a bump, m/s, and how far off the path it may come: the room the plan leaves round everything. */
const BUMP_SPEEDS = [4.5, 4.25, 4, 3.75, 3.5, 3.25, 3, 2.75, 2.5, 2.25, 2, 1.75, 1.5];
export const MOST_STRAY_METERS = CHECKS.bumperMarginMeters;
/** The robot's spring is a guess, so a speed has to hold on ones half and four times as soft. */
const OTHER_SAGS = [SAG_METERS / 2, SAG_METERS * 4];

/** The path driven by the robot's follower on the simulated drivetrain, bumps and all. */
export function drive(spec: PathSpec, { robot, field, sim }: Pick<Setup, "robot" | "field" | "sim">, sagMeters = SAG_METERS): SimResult {
  return simulate({ spec, robot: robot.config, drive: driveOf(sim, robot.config), shove: null, follower: robot.follower, bumps: bumpsOf(field), bumpOptions: { sagMeters } });
}

/** The most a run finishes ahead of its plan, with room. */
const AHEAD_SECONDS = 0.05;

const holds = (r: SimResult): r is SimPreview => r.ok && Number.isFinite(r.finishSeconds) && r.maxCrossTrackMeters <= MOST_STRAY_METERS;

/** `spec` held to a speed while any of the robot is over a bump. */
function heldOverBump(spec: PathSpec, analysis: Analysis, setup: Setup, metersPerSecond: number): PathSpec {
  const { s, x, y } = analysis.stations;
  const reach = Math.hypot(setup.robot.bumperLengthMeters, setup.robot.bumperWidthMeters) / 2;
  const over = Array.from(s).filter((_, i) => bumpsOf(setup.field).some((b) => Math.abs(x[i]! - b.x) < b.halfLengthMeters + reach && Math.abs(y[i]! - b.y) < b.halfWidthMeters + reach));
  if (over.length < 2) return spec;
  const curve = PathGeometry.build(spec.waypoints);
  const [from, to] = [round5(waypointAtS(curve, over[0]!)), round5(waypointAtS(curve, over.at(-1)!))];
  return { ...spec, constraintZones: [...spec.constraintZones, makeConstraintZone(from, to, metersPerSecond, Infinity)] };
}

type Driven = Pick<Leg, "spec" | "analysis" | "crosses" | "run" | "bumpLimit">;

/** The quickest way to drive a path that keeps to it, or null. */
function quickestRun(spec: PathSpec, analysis: Analysis, setup: Setup): Driven | null {
  const crosses = crossing(analysis);
  const flatOut = drive(spec, setup);
  if (!flatOut.ok) return null;
  const tries: Driven[] = [{ spec, analysis, crosses, run: flatOut, bumpLimit: null }];
  if (flatOut.bump) {
    for (const limit of BUMP_SPEEDS) {
      if (limit >= Math.min(setup.robot.config.maxWheelMetersPerSecond, spec.maxMetersPerSecond)) continue;
      const held = heldOverBump(spec, analysis, setup, limit);
      const run = drive(held, setup);
      if (!run.ok) continue;
      tries.push({ spec: held, analysis, crosses, run, bumpLimit: limit });
      // slower ones only plan longer
      if (tries.some((t) => holds(t.run) && t.run.arriveSeconds + AHEAD_SECONDS < run.planSeconds)) break;
    }
  }
  for (const t of tries.filter((q) => holds(q.run)).sort((a, b) => a.run.arriveSeconds - b.run.arriveSeconds)) {
    if (t.run.bump && !OTHER_SAGS.every((sag) => holds(drive(t.spec, setup, sag)))) continue;
    if (t.bumpLimit === null) return t;
    const now = analyse(inputFor(t.spec, setup));
    if (now.ok) return { ...t, analysis: now };
  }
  return null;
}

/** The paths worth driving between two points, by way of `via`: clear, and on the points asked for. */
function shapedPaths(from: Spot, to: Spot, via: readonly Spot[], evaluations: readonly number[], setup: Setup, planners: Planners): { spec: PathSpec; analysis: Analysis }[] {
  const spec = draftSpec({
    waypoints: [from, ...via, to].map((s) => makeWaypoint(s.x, s.y, Number.NaN, 1, s.heading)),
    maxMetersPerSecond: setup.defaults.maxMetersPerSecond,
    maxMetersPerSecondSquared: setup.defaults.maxMetersPerSecondSquared,
    headingMode: setup.defaults.headingMode,
  });
  const path = makeEditorPath("Leg", spec, 0);
  const out: { spec: PathSpec; analysis: Analysis }[] = [];
  for (const maxEvaluations of evaluations) {
    const search = findPath({ path, input: inputFor(spec, setup), field: setup.field, options: { ...DEFAULT_OPTIONS, maxEvaluations } }, planners.get);
    let step = search.next();
    while (!step.done) step = search.next();
    const { result, moved } = step.value;
    if (!result.clear || moved.length > 0) continue;
    const analysis = analyse(inputFor(step.value.path.spec, setup));
    if (analysis.ok && analysis.minClearanceMeters >= CHECKS.bumperMarginMeters - 1e-6) out.push({ spec: step.value.path.spec, analysis });
  }
  return out;
}

const QUARTER = Math.PI / 2;

function planLeg(from: Spot, to: Spot, setup: Setup, planners: Planners): Leg | null {
  const paths = shapedPaths(from, to, [], EVALUATIONS, setup, planners);
  const fitsTrench = setup.heightMeters === undefined || setup.heightMeters < TRENCH_HEIGHT_METERS;
  // Optimise takes the bump as flat, so it never goes round by the trench unless that is on the way
  if (fitsTrench && bumpsOf(setup.field).length > 0 && paths.some((p) => crossing(p.analysis) === "bump")) {
    const x = Math.sign(from.x + to.x || 1) * HUB_LINE;
    const side = Math.sign(from.y + to.y || 1);
    const square = Math.round((from.heading + Math.atan2(Math.sin(to.heading - from.heading), Math.cos(to.heading - from.heading)) / 2) / QUARTER) * QUARTER;
    paths.push(...shapedPaths(from, to, [{ name: "trench", kind: "point", x, y: side * TRENCH_LANE, heading: square }], TRENCH_EVALUATIONS, setup, planners));
  }
  let best: Driven | null = null;
  for (const p of paths) {
    if (!fitsTrench && crossing(p.analysis) === "trench") continue;
    if (best && best.run.arriveSeconds + AHEAD_SECONDS < p.analysis.totalTimeSeconds) continue;
    const run = quickestRun(p.spec, p.analysis, setup);
    if (run && (!best || run.run.arriveSeconds < best.run.arriveSeconds)) best = run;
  }
  return best && { from, to, ...best };
}

/** Every score and pickup pair, driven there and back. */
export function findCycles(score: readonly Spot[], pickup: readonly Spot[], setup: Setup): Search {
  const planners = new Planners();
  const failed: string[] = [];
  const cycles: Cycle[] = [];
  try {
    const { robot, field } = setup;
    const [front, side] = [robot.bumperLengthMeters / 2, robot.bumperWidthMeters / 2];
    const standing = planners.get(
      plannerNumbers({
        robot: robot.config,
        marginMeters: CHECKS.bumperMarginMeters,
        maxMetersPerSecond: 4,
        maxMetersPerSecondSquared: 6,
        footprint: { name: BUMPERS, frontMeters: front, backMeters: front, leftMeters: side, rightMeters: side, retractSeconds: 0 },
        fieldLengthMeters: field.lengthMeters,
        fieldWidthMeters: field.widthMeters,
        obstacles: field.obstacles.map((o) => o.polygon),
      }),
    );
    const fits = (s: Spot) => {
      const gap = standing.clearanceMeters(s.x, s.y, s.heading);
      if (gap >= CHECKS.bumperMarginMeters) return true;
      failed.push(gap <= 0 ? `"${s.name}": the robot would be inside something there` : `"${s.name}": only ${(gap * 100).toFixed(0)} cm of room there`);
      return false;
    };
    const [scores, pickups] = [score.filter(fits), pickup.filter(fits)];
    for (const s of scores) {
      for (const p of pickups) {
        const out = planLeg(s, p, setup, planners);
        const back = out && planLeg(p, s, setup, planners);
        if (!out || !back) failed.push(`"${s.name}" and "${p.name}": no clear path found`);
        else cycles.push({ score: s, pickup: p, out, back, driveSeconds: out.run.arriveSeconds + back.run.arriveSeconds });
      }
    }
  } finally {
    planners.close();
  }
  return { cycles: cycles.sort((a, b) => a.driveSeconds - b.driveSeconds), failed };
}

/** The quickest cycle for each pickup, quickest first: the ones worth looking at side by side. */
export function bestPerPickup(cycles: readonly Cycle[]): Cycle[] {
  const seen = new Set<Spot>();
  return cycles.filter((c) => !seen.has(c.pickup) && seen.add(c.pickup));
}

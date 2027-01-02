// Finds the quickest cycle between places to score and places to pick up. Every leg is the path that would be saved (made
// and shaped by the editor's own Optimise path), and its time is the simulated run's: the robot's follower driving it on
// the simulated drivetrain, over the bumps (app/src/sim). Optimise sees a flat floor, so how fast to take a bump, and
// whether to go round by the trench, is settled here by driving each choice.

import { makeConstraintZone, makeRotationTarget, makeWaypoint, PathGeometry, plannerNumbers, rust, RustPanic, RustPosePlanner, type PathSpec } from "../../../core/src/index.ts";
import { analyse, CHECKS, type Analysis, type AnalysisInput } from "../compute/analysis.ts";
import { findPath } from "../compute/findPath.ts";
import { DEFAULT_OPTIONS } from "../compute/optimiser.ts";
import { round5, waypointAtS } from "../model/positions.ts";
import { draftSpec, makeEditorPath, type FieldDoc, type PathDefaults, type RobotSettings, type SimPreviewSettings } from "../model/project.ts";
import { SEASON } from "../season/current.ts";
import { bumpsOf, SAG_METERS } from "../sim/bump.ts";
import { driveOf } from "../sim/drive.ts";
import { simulate, type SimPreview, type SimResult } from "../sim/preview.ts";
import { counted, headingsOver, keepsRule, onBumps, wrap } from "./bumpRule.ts";
import { gapsOf, goesThrough, withArms } from "./field.ts";
import { backedOff, centred, INTAKE_OUT, pastBumpers, reachOf } from "./intake.ts";
import type { Spot } from "./spots.ts";
import { emptied, halfFull, holding, loadAt, NO_LOADS, secondsFor, USUAL_HOPPER, type Loads } from "./fuel.ts";
import { lineStop } from "./startLine.ts";

export interface Setup {
  readonly robot: RobotSettings;
  readonly field: FieldDoc;
  readonly defaults: PathDefaults;
  /** The simulated drivetrain. */
  readonly sim: SimPreviewSettings;
  /** False: too tall for the trench, so over the bump. Left out: nobody said, and it is taken to fit. */
  readonly fitsTrench?: boolean | undefined;
  /** How near a stop counts as there, metres. Left out: the follower's own finish tolerance. */
  readonly arriveWithinMeters?: number | undefined;
}

export interface Leg {
  readonly from: Spot;
  readonly to: Spot;
  readonly spec: PathSpec;
  readonly analysis: Analysis;
  /** Each line it crosses, in order: over the bump or through the trench. */
  readonly crosses: readonly ("bump" | "trench")[];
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
/** Turned for a bump, a path that was shaped already. */
const TURNED_EVALUATIONS = 150;

export function inputFor(spec: PathSpec, { robot, field }: Pick<Setup, "robot" | "field">): AnalysisInput {
  return {
    spec: robot.intakeOut ? { ...spec, startFootprint: INTAKE_OUT } : spec,
    robot: robot.config,
    bumperLengthMeters: robot.bumperLengthMeters,
    bumperWidthMeters: robot.bumperWidthMeters,
    footprints: robot.intakeOut ? [pastBumpers(robot)] : robot.footprints,
    fieldLengthMeters: field.lengthMeters,
    fieldWidthMeters: field.widthMeters,
    obstacles: field.obstacles,
  };
}

/** Planners for one search: building one takes about 0.2 s. */
export class Planners {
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

/** What is crossed between the field's ends and its middle, and the lines it is on. */
const CROSSING = SEASON.crossing;
const LINES = CROSSING ? [CROSSING.x, -CROSSING.x] : [];

export function crossing(a: Analysis): Leg["crosses"] {
  const { x, y } = a.stations;
  const out: ("bump" | "trench")[] = [];
  if (!CROSSING) return out;
  for (let i = 1; i < x.length; i++) {
    for (const line of LINES) if (x[i - 1]! < line !== x[i]! < line) out.push(Math.abs(y[i]!) < CROSSING.bumpTo ? "bump" : "trench");
  }
  return out;
}


/** Speeds tried over a bump, m/s, and how far off the path it may come: the room the plan leaves round everything. */
const BUMP_SPEEDS = [4.5, 4.25, 4, 3.75, 3.5, 3.25, 3, 2.75, 2.5, 2.25, 2, 1.75, 1.5];
export const MOST_STRAY_METERS = CHECKS.bumperMarginMeters;
/** The robot's spring is a guess, so a speed has to hold on ones half and four times as soft. */
const OTHER_SAGS = [SAG_METERS / 2, SAG_METERS * 4];

/** The path driven by the robot's follower on the simulated drivetrain, bumps and all. */
export function drive(spec: PathSpec, { robot, field, sim, arriveWithinMeters }: Pick<Setup, "robot" | "field" | "sim" | "arriveWithinMeters">, sagMeters = SAG_METERS): SimResult {
  return simulate({ spec, robot: robot.config, drive: driveOf(sim, robot.config), shove: null, follower: robot.follower, bumps: bumpsOf(field), bumpOptions: { sagMeters }, compareFlat: false, arriveWithinMeters });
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

export type Driven = Pick<Leg, "spec" | "analysis" | "crosses" | "run" | "bumpLimit">;

/** The quickest way to drive a path that keeps to it, or null. Looks no further than what could arrive before `beat`. */
function quickestRun(spec: PathSpec, analysis: Analysis, setup: Setup, beat = Infinity): Driven | null {
  const crosses = crossing(analysis);
  const { robot, field } = setup;
  if (!keepsRule(analysis.stations, robot, field)) return null;
  const flatOut = drive(spec, setup);
  if (!flatOut.ok) return null;
  const most = robot.bump?.maxMetersPerSecond ?? Infinity;
  const free = Math.min(robot.config.maxWheelMetersPerSecond, spec.maxMetersPerSecond);
  // one that has to set up for the bump, or has a limit on it, never takes it flat out
  const tries: Driven[] = flatOut.bump && (robot.bump?.cornerFirst || most < free) ? [] : [{ spec, analysis, crosses, run: flatOut, bumpLimit: null }];
  if (flatOut.bump) {
    for (const limit of [...(most < free ? [most] : []), ...BUMP_SPEEDS.filter((v) => v < most)]) {
      if (limit >= Math.min(setup.robot.config.maxWheelMetersPerSecond, spec.maxMetersPerSecond)) continue;
      const held = heldOverBump(spec, analysis, setup, limit);
      const run = drive(held, setup);
      if (!run.ok) continue;
      tries.push({ spec: held, analysis, crosses, run, bumpLimit: limit });
      // slower ones only plan longer
      if (beat + AHEAD_SECONDS < run.planSeconds || tries.some((t) => holds(t.run) && t.run.arriveSeconds + AHEAD_SECONDS < run.planSeconds)) break;
    }
  }
  for (const t of tries.filter((q) => holds(q.run) && keepsRule(q.run, robot, field, true) && q.run.arriveSeconds < beat).sort((a, b) => a.run.arriveSeconds - b.run.arriveSeconds)) {
    if (t.run.bump && !OTHER_SAGS.every((sag) => holds(drive(t.spec, setup, sag)))) continue;
    if (t.bumpLimit === null) return t;
    const now = analyse(inputFor(t.spec, setup));
    if (now.ok) return { ...t, analysis: now };
  }
  return null;
}

/** A path's ways over the bumps with the robot turned as it has to be for them, the one that turns least first. */
function* turnedOver({ spec, analysis }: Shape, { robot, field }: Setup): Generator<PathSpec> {
  const intake = robot.bump!.cornerFirst!;
  const { s, heading } = analysis.stations;
  const on = onBumps(analysis.stations, robot, field);
  const curve = PathGeometry.build(spec.waypoints);
  const last = spec.waypoints.length - 1;
  const [starts, ends] = [heading[0]!, heading.at(-1)!];
  let sets: number[][] = [[]];
  for (const o of on) sets = sets.flatMap((set) => headingsOver(intake, o.way).map((h) => [...set, h]));
  const turning = (set: readonly number[]) => [...set, ends].reduce((sum, h, i) => sum + Math.abs(wrap(h - (i === 0 ? starts : set[i - 1]!))), 0);
  const waypoints = spec.waypoints.map((w, i) => (i === 0 || i === last ? w : { ...w, headingRadians: Number.NaN }));
  for (const set of sets.sort((a, b) => turning(a) - turning(b))) {
    const rotationTargets = on.flatMap((o, i) => [o.from, o.to].map((k) => round5(waypointAtS(curve, s[k]!))).filter((at) => at > 0 && at < last).map((at) => makeRotationTarget(at, Number.NaN, set[i]!)));
    yield { ...spec, waypoints, rotationTargets };
  }
}

/** The paths worth driving between two points, by way of `via`: clear, and on the points asked for. */
function shapedPaths(from: Spot, to: Spot, via: readonly Spot[], evaluations: readonly number[], setup: Setup, planners: Planners): Shape[] {
  const spec = draftSpec({
    waypoints: [from, ...via, to].map((s) => makeWaypoint(s.x, s.y, Number.NaN, 1, s.heading)),
    maxMetersPerSecond: setup.defaults.maxMetersPerSecond,
    maxMetersPerSecondSquared: setup.defaults.maxMetersPerSecondSquared,
    headingMode: setup.defaults.headingMode,
  });
  const shaped = (spec: PathSpec, maxEvaluations: number): PathSpec | null => {
    const input = inputFor(spec, setup);
    const search = findPath({ path: makeEditorPath("Leg", input.spec, 0), input, field: setup.field, options: { ...DEFAULT_OPTIONS, maxEvaluations } }, planners.get);
    let step = search.next();
    while (!step.done) step = search.next();
    const { result, moved } = step.value;
    return !result.clear || moved.length > 0 ? null : { ...step.value.path.spec, startFootprint: spec.startFootprint };
  };
  const clear = (spec: PathSpec): Shape | null => {
    const analysis = analyse(inputFor(spec, setup));
    return analysis.ok && analysis.minClearanceMeters >= CHECKS.bumperMarginMeters - 1e-6 ? { spec, analysis } : null;
  };
  /** As it has to be over the bumps: turned, shaped again for the room that takes, and turned again where that curve meets them. */
  const ruled = (shape: Shape): Shape | null => {
    for (const turned of turnedOver(shape, setup)) {
      const again = shaped(turned, TURNED_EVALUATIONS);
      const curve = again && analyse(inputFor(again, setup));
      if (!again || !curve?.ok) continue;
      const kept = turned.rotationTargets[0]!.headingRadians;
      for (const spec of turnedOver({ spec: again, analysis: curve }, setup)) {
        const made = spec.rotationTargets[0]?.headingRadians === kept ? clear(spec) : null;
        if (made && keepsRule(made.analysis.stations, robot, field)) return made;
      }
    }
    return null;
  };
  const { robot, field } = setup;
  const out: Shape[] = [];
  for (const maxEvaluations of evaluations) {
    const found = shaped(spec, maxEvaluations);
    const shape = found && clear(found);
    if (!shape) continue;
    const made = robot.bump?.cornerFirst && onBumps(shape.analysis.stations, robot, field).length > 0 ? ruled(shape) : shape;
    if (made) out.push(made);
  }
  return out;
}

const QUARTER = Math.PI / 2;

export type Shape = { readonly spec: PathSpec; readonly analysis: Analysis };

/** Halfway through a turn, squared up to the field: how a robot takes a gap. */
export const squareBetween = (from: number, to: number) => Math.round((from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) / 2) / QUARTER) * QUARTER;

/** The paths worth driving from one place to another: also by way of each of `ways`, where they are given. */
export function legShapes(from: Spot, to: Spot, setup: Setup, planners: Planners, ways?: readonly Spot[]): Shape[] {
  const endToEnd = CROSSING !== null && Math.abs(from.x) > CROSSING.x && Math.abs(to.x) > CROSSING.x && from.x * to.x < 0;
  if (ways && !endToEnd) return [[], ...ways.map((w) => [w])].flatMap((via) => shapedPaths(from, to, via, TRENCH_EVALUATIONS, setup, planners));
  const paths = shapedPaths(from, to, [], EVALUATIONS, setup, planners);
  if (!CROSSING) return paths;
  const fits = setup.fitsTrench !== false;
  const heading = squareBetween(from.heading, to.heading);
  if (endToEnd) {
    // from one end to the other the search settles on whichever way it meets first: try every pair of ways through
    const end = Math.sign(from.x) * CROSSING.x;
    const at = (x: number) => [...bumpsOf(setup.field).filter((b) => b.x * x > 0).map((b) => b.y), ...(fits ? [CROSSING.trenchLane, -CROSSING.trenchLane] : [])].map((y): Spot => centred({ name: "way", kind: "point" as const, x, y, heading }, setup.robot));
    for (const near of at(end)) for (const far of at(-end)) paths.push(...shapedPaths(from, to, [near, far], TRENCH_EVALUATIONS, setup, planners));
  } else if (fits && bumpsOf(setup.field).length > 0 && (paths.some((p) => crossing(p.analysis).includes("bump")) || (setup.robot.bump?.cornerFirst && LINES.some((x) => from.x < x !== to.x < x)))) {
    // Optimise takes the bump as flat, so it never goes round by the trench unless that is on the way
    const x = Math.sign(from.x + to.x || 1) * CROSSING.x;
    const side = Math.sign(from.y + to.y || 1);
    paths.push(...shapedPaths(from, to, [centred({ name: "trench", kind: "point" as const, x, y: side * CROSSING.trenchLane, heading }, setup.robot)], TRENCH_EVALUATIONS, setup, planners));
  }
  return paths.filter((p) => fits || !crossing(p.analysis).includes("trench"));
}

/** How long a drive counts as when one is picked: near ties go to the trench for a robot that fits, or has to set up for the bump. */
export const countsAs = ({ run, crosses }: Pick<Leg, "run" | "crosses">, setup: Pick<Setup, "robot" | "fitsTrench">) => run.arriveSeconds + counted(crosses, setup);

export function quickestOf(paths: readonly Shape[], setup: Setup): { shape: Shape; driven: Driven } | null {
  let best: { shape: Shape; driven: Driven } | null = null;
  for (const shape of paths) {
    const beat = (best ? countsAs(best.driven, setup) : Infinity) - counted(crossing(shape.analysis), setup);
    if (beat + AHEAD_SECONDS < shape.analysis.totalTimeSeconds) continue;
    const driven = quickestRun(shape.spec, shape.analysis, setup, beat);
    if (driven) best = { shape, driven };
  }
  return best;
}

function planLeg(from: Spot, to: Spot, setup: Setup, planners: Planners): Leg | null {
  const best = quickestOf(legShapes(from, to, setup, planners), setup);
  return best && { from, to, ...best.driven };
}

/** What stands in this robot's way: with the arms it is too tall for. */
export const asItFinds = (setup: Setup): Setup => (setup.fitsTrench === false ? { ...setup, field: withArms(setup.field) } : setup);

/** Whether a robot has room to stop at a spot, and where it stands for it; says once in `failed` where it hasn't. */
export function roomFor({ robot, field }: Pick<Setup, "robot" | "field">, planners: Planners, failed: string[]): { readonly fits: (s: Spot) => boolean; readonly stand: (s: Spot) => Spot } {
  const standing = planners.get(
    plannerNumbers({
      robot: robot.config,
      marginMeters: CHECKS.bumperMarginMeters,
      maxMetersPerSecond: 4,
      maxMetersPerSecondSquared: 6,
      footprint: reachOf(robot),
      fieldLengthMeters: field.lengthMeters,
      fieldWidthMeters: field.widthMeters,
      obstacles: field.obstacles.map((o) => o.polygon),
    }),
  );
  const gapAt = (s: Spot) => standing.clearanceMeters(s.x, s.y, s.heading);
  const stands = new Map<string, Spot>();
  const stand = (s: Spot): Spot => {
    const key = poseOf(s);
    let at = stands.get(key);
    if (!at) stands.set(key, (at = backedOff(s, robot, (q) => gapAt(q) >= CHECKS.bumperMarginMeters)));
    return { ...at, name: s.name, kind: s.kind };
  };
  const room = new Map<string, boolean>();
  const fits = (s: Spot) => {
    const key = poseOf(s);
    let ok = room.get(key);
    if (ok === undefined) {
      const gap = gapAt(stand(s));
      room.set(key, (ok = gap >= CHECKS.bumperMarginMeters));
      if (!ok) failed.push(gap <= 0 ? `"${s.name}": the robot would be inside something there` : `"${s.name}": only ${(gap * 100).toFixed(0)} cm of room there`);
    }
    return ok;
  };
  return { fits, stand };
}

/** What finding a route needs: which spots have room, and the quickest way between two. */
export interface Legs {
  readonly fits: (s: Spot) => boolean;
  leg(from: Spot, to: Spot): Leg | null;
  /** What was left out, with why. */
  readonly failed: string[];
}

/** One search: its planners, and every leg planned so far, so a leg driven twice is planned once. */
export class Planning implements Legs {
  readonly failed: string[] = [];
  private readonly planners = new Planners();
  private readonly legs = new Map<string, Leg | null>();
  private readonly others = new Map<string, Leg[]>();
  readonly fits: (s: Spot) => boolean;
  private readonly stand: (s: Spot) => Spot;

  private readonly setup: Setup;

  constructor(given: Setup) {
    const setup = asItFinds(given);
    this.setup = setup;
    ({ fits: this.fits, stand: this.stand } = roomFor(setup, this.planners, this.failed));
  }

  leg(from: Spot, to: Spot): Leg | null {
    const key = `${poseOf(from)} ${poseOf(to)}`;
    let leg = this.legs.get(key);
    if (leg === undefined) this.legs.set(key, (leg = planLeg(this.stand(from), this.stand(to), this.setup, this.planners)));
    return leg;
  }

  /** The quickest way between two, then the quickest by each other gap in the line it crosses that isn't far round. */
  ways(from: Spot, to: Spot): readonly Leg[] {
    const key = `${poseOf(from)} ${poseOf(to)}`;
    let ways = this.others.get(key);
    if (ways) return ways;
    const quickest = this.leg(from, to);
    [from, to] = [this.stand(from), this.stand(to)];
    ways = quickest ? [quickest] : [];
    const line = LINES.filter((x) => from.x < x !== to.x < x);
    if (quickest && line.length === 1) {
      const took = gapsOf(this.setup.field, WIDEST_GAP).filter((g) => Math.abs(g.x - line[0]!) < 1);
      const by = new Set(took.filter((g) => goesThrough(quickest.analysis.stations, g)));
      const length = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
      for (const g of took) {
        if (by.has(g) || length(from, g) + length(g, to) - length(from, to) > MOST_ROUND) continue;
        const way = centred({ name: g.name, kind: "point" as const, x: g.x, y: g.y, heading: squareBetween(from.heading, to.heading) }, this.setup.robot);
        const best = quickestOf(shapedPaths(from, to, [way], TRENCH_EVALUATIONS, this.setup, this.planners), this.setup);
        if (best) ways.push({ from, to, ...best.driven });
      }
    }
    this.others.set(key, ways);
    return ways;
  }

  close(): void {
    this.planners.close();
  }
}

/** Gaps in the hub line are narrower than this, and a way round by one is no more than this much further, metres. */
const WIDEST_GAP = 2.5;
const MOST_ROUND = 4;

/** Where a spot is, whatever it is called. */
export const poseOf = (s: Spot) => `${s.x},${s.y},${s.heading}`;

/** Every score and pickup pair, driven there and back. */
export function findCycles(score: readonly Spot[], pickup: readonly Spot[], setup: Setup): Search {
  const plan = new Planning(setup);
  const cycles: Cycle[] = [];
  try {
    const [scores, pickups] = [score.filter(plan.fits), pickup.filter(plan.fits)];
    for (const s of scores) {
      for (const p of pickups) {
        const out = plan.leg(s, p);
        const back = out && plan.leg(p, s);
        if (!out || !back) plan.failed.push(`"${s.name}" and "${p.name}": no clear path found`);
        else cycles.push({ score: s, pickup: p, out, back, driveSeconds: out.run.arriveSeconds + back.run.arriveSeconds });
      }
    }
  } finally {
    plan.close();
  }
  return { cycles: cycles.sort((a, b) => a.driveSeconds - b.driveSeconds), failed: plan.failed };
}

/** A stop on a route: any one of these spots, whichever makes the route quickest, and how long it stops at each. */
export type RouteStop = readonly { readonly spot: Spot; readonly seconds: number }[];

export interface Route {
  /** In order, the start first. `wait` is for a partner to get out of the way, once it is done there, seconds. */
  readonly stops: readonly { readonly spot: Spot; readonly seconds: number; readonly wait?: number; /** Picks up no more than this, to have time to score it. */ readonly most?: number }[];
  /** Between them: one fewer. A leg driven twice is the same object. */
  readonly legs: readonly Leg[];
  readonly driveSeconds: number;
  /** Driving, stopped and waiting. */
  readonly seconds: number;
}

export function routesThrough(plan: Legs, stops: readonly RouteStop[], once: boolean): Route[] {
  const routes: Route[] = [];
  const open = stops.map((s) => s.filter((c) => plan.fits(c.spot)));
  const counts = (s: Spot) => once && s.kind !== "score";
  for (const start of open[0] ?? []) {
    // the best route so far to each place, and with `once`, for each set of places been to
    let ways = new Map<string, Route & { readonly been: readonly string[] }>([
      ["", { stops: [start], legs: [], driveSeconds: 0, seconds: start.seconds, been: counts(start.spot) ? [poseOf(start.spot)] : [] }],
    ]);
    for (const choices of open.slice(1)) {
      const next: typeof ways = new Map();
      for (const way of ways.values()) {
        for (const c of choices) {
          const [from, here] = [way.stops.at(-1)!.spot, poseOf(c.spot)];
          if (poseOf(from) === here || way.been.includes(here)) continue;
          const leg = plan.leg(from, c.spot);
          if (!leg) continue;
          const been = counts(c.spot) ? [...way.been, here].sort() : way.been;
          const seconds = way.seconds + leg.run.arriveSeconds + c.seconds;
          const key = `${here} ${been.join(" ")}`;
          if (seconds < (next.get(key)?.seconds ?? Infinity)) next.set(key, { stops: [...way.stops, c], legs: [...way.legs, leg], driveSeconds: way.driveSeconds + leg.run.arriveSeconds, seconds, been });
        }
      }
      ways = next;
    }
    const best = [...ways.values()].sort((a, b) => a.seconds - b.seconds)[0];
    if (best) routes.push(best);
    else plan.failed.push(`from "${start.spot.name}": no clear way through every stop`);
  }
  return routes.sort((a, b) => a.seconds - b.seconds);
}

/**
 * The quickest route through the stops in order, one from each place it can start, quickest first. Every leg starts and ends
 * at rest, so legs add up and the best way to a stop is all that later ones need. `once`: no pickup or point twice.
 */
export function findRoutes(stops: readonly RouteStop[], setup: Setup, once = false): { routes: readonly Route[]; failed: readonly string[] } {
  const plan = new Planning(setup);
  try {
    return { routes: routesThrough(plan, stops, once), failed: plan.failed };
  } finally {
    plan.close();
  }
}

/** Trips tried for an auto. */
export const MOST_TRIPS = 10;

/**
 * The auto that picks up the most fuel in the time (fuel.ts): from the starting line to a pickup in the middle and back
 * to score, then to any pickup and back, again and again. The quickest from each start, quickest first; when not even one trip fits, that one trip.
 */
export function findAuto(score: readonly Spot[], pickup: readonly Spot[], seconds: { readonly score: number; readonly pickup: number }, limit: number, setup: Setup, once = false, anyFirst = false, hopper = USUAL_HOPPER, preload = 0): { routes: readonly Route[]; failed: readonly string[] } {
  const plan = new Planning(setup);
  try {
    return autoThrough(plan, score, pickup, seconds, limit, once, lineStop(setup.robot, setup.field), anyFirst, hopper, preload);
  } finally {
    plan.close();
  }
}

/** When a route gets to its first pickup, seconds; null when it has none. */
export function firstPickupAt(r: Route): number | null {
  const i = r.stops.findIndex((s, k) => k > 0 && s.spot.kind === "pickup");
  return i < 0 ? null : r.stops.slice(0, i).reduce((sum, s, k) => sum + s.seconds + (s.wait ?? 0) + r.legs[k]!.run.arriveSeconds, 0);
}

/** The pickups in the middle of the field, which every team is after. */
export const inMiddle = <S extends { readonly x: number }>(spots: readonly S[]) => spots.filter((s) => Math.abs(s.x) < (SEASON.pieces.middle?.reach ?? 0));

/**
 * `seconds` are for a full load, `hopper` of them: less takes less. The last load is as big as there is time for.
 * `from`: starts at one of these, not at a score, and goes for its first pickup with what it starts with still in it. That
 * pickup is in the middle, to be there before the others, unless another gets more than MIDDLE_WORTH more fuel; `anyFirst`: it can be any.
 */
export function autoThrough(plan: Legs, score: readonly Spot[], pickup: readonly Spot[], seconds: { readonly score: number; readonly pickup: number }, limit: number, once: boolean, from?: RouteStop, anyFirst = false, hopper = USUAL_HOPPER, preload = 0): { routes: readonly Route[]; failed: readonly string[] } {
  const usable = (spots: readonly Spot[], s: number) => spots.filter((spot) => plan.fits(spot)).map((spot) => ({ spot, seconds: s }));
  const [shoot, grab, middle] = [usable(score, seconds.score), usable(pickup, seconds.pickup), anyFirst ? [] : usable(inMiddle(pickup), seconds.pickup)];
  const starts = (from ?? shoot).filter((s) => plan.fits(s.spot));
  const most = (first: RouteStop) => starts.flatMap((start) => mostFuel(plan, start, first, grab, shoot, limit, once, hopper, preload) ?? []).sort(moreFuel);
  const any = most(grab);
  const there = middle.length > 0 ? most(middle) : [];
  const routes = there[0] && there[0].fuel >= any[0]!.fuel - MIDDLE_WORTH ? there : any;
  const stuck = starts.filter((s) => !any.some((r) => poseOf(r.stops[0]!.spot) === poseOf(s.spot))).map((s) => `from "${s.spot.name}": no clear way to a pickup and back`);
  return { routes, failed: [...plan.failed, ...stuck] };
}

/** Whether an auto is done in its time. One that isn't scores nothing that can be counted on. */
export const inTime = ({ seconds }: Pick<Route, "seconds">, limit: number) => seconds <= limit + 1e-6;

/** Being in the middle first, before the others, is worth this much fuel. */
export const MIDDLE_WORTH = SEASON.pieces.middleFirstWorth;

/** `fuel`: 0 for one that doesn't fit in the time. */
type Auto = Route & { readonly fuel: number };
const moreFuel = (a: Auto, b: Auto) => b.fuel - a.fuel || a.seconds - b.seconds;

/** The auto from one start that picks up the most fuel in the time, the quickest of those; the quickest one trip when none fits. */
function mostFuel(plan: Legs, start: RouteStop[number], first: RouteStop, grab: RouteStop, shoot: RouteStop, limit: number, once: boolean, hopper: number, preload: number): Auto | null {
  type Way = Route & { readonly been: readonly string[]; readonly loads: Loads; /** What its last pickup got. */ readonly got: number };
  /** The quickest to each place with each set of loads, which all that comes after depends on. */
  const on = (ways: readonly Way[], choices: RouteStop, collects: boolean): Way[] => {
    const next = new Map<string, Way>();
    for (const way of ways) {
      for (const c of choices) {
        const [spot, here] = [way.stops.at(-1)!.spot, poseOf(c.spot)];
        if (poseOf(spot) === here || way.been.includes(here)) continue;
        const loads = collects ? loadAt(way.loads, c.spot, hopper) : emptied(way.loads);
        if (collects && loads === way.loads) continue;
        const got = collects ? loads.fuel - way.loads.fuel : way.got;
        const stops = secondsFor(collects ? got : way.loads.aboard, c.seconds, hopper);
        const leg = plan.leg(spot, c.spot);
        if (!leg) continue;
        const been = collects && once ? [...way.been, here].sort() : way.been;
        const seconds = way.seconds + leg.run.arriveSeconds + stops;
        const key = `${here} ${been.join(" ")} ${loads.key}`;
        if (seconds < (next.get(key)?.seconds ?? Infinity)) next.set(key, { stops: [...way.stops, { spot: c.spot, seconds: stops }], legs: [...way.legs, leg], driveSeconds: way.driveSeconds + leg.run.arriveSeconds, seconds, been, loads, got });
      }
    }
    return [...next.values()];
  };
  /** One that takes too long, with its last load as big as there is time for; null where that is nothing. */
  const cut = ({ got, loads, ...way }: Way): Way | null => {
    const [grabs, shoots] = [(grab[0]?.seconds ?? 0) / hopper, (shoot[0]?.seconds ?? 0) / hopper];
    const less = Math.ceil((way.seconds - limit) / (grabs + shoots) - 1e-9);
    if (!(less < got)) return null;
    const last = way.stops.length - 1;
    const stops = way.stops.map((s, i) => (i === last ? { ...s, seconds: s.seconds - less * shoots } : i === last - 1 ? { ...s, seconds: s.seconds - less * grabs, most: got - less } : s));
    return { ...way, stops, seconds: way.seconds - less * (grabs + shoots), got: got - less, loads: { ...loads, fuel: loads.fuel - less } };
  };
  const atScore = start.spot.kind === "score";
  const begun = atScore ? secondsFor(preload, start.seconds, hopper) : start.seconds;
  let ways: Way[] = [{ stops: [{ spot: start.spot, seconds: begun }], legs: [], driveSeconds: 0, seconds: begun, been: [], loads: holding(NO_LOADS, atScore ? 0 : preload), got: 0 }];
  // it scores what it starts with first only when that leaves little room: of 1159 tracked autos at three 2026 events, 61 did
  if (!atScore && halfFull(preload, hopper)) ways = on(ways, shoot, false);
  let best: Auto | null = null;
  for (let trips = 1; trips <= MOST_TRIPS && ways.length > 0; trips++) {
    const all = on(on(ways, trips === 1 ? first : grab, true), shoot, false);
    ways = all.filter((w) => w.seconds <= limit);
    const fit = [...ways, ...all.filter((w) => w.seconds > limit).flatMap((w) => cut(w) ?? [])];
    const made = (fit.length > 0 ? fit : trips === 1 ? all : []).map(({ been: _, got: __, loads, ...route }): Auto => ({ ...route, fuel: fit.length > 0 ? loads.fuel : 0 }));
    for (const auto of made) if (!best || moreFuel(auto, best) < 0) best = auto;
  }
  return best;
}

/** The quickest cycle for each pickup, quickest first: the ones worth looking at side by side. */
export function bestPerPickup(cycles: readonly Cycle[]): Cycle[] {
  const seen = new Set<Spot>();
  return cycles.filter((c) => !seen.has(c.pickup) && seen.add(c.pickup));
}

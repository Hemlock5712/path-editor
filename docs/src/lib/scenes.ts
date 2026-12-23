// The animations' data, worked out when the site is built.
//
// Nothing here is drawn by hand. Each scene builds a real path with the editor's TypeScript port of the
// library's maths (editor/core, which reproduces the Java library's fixtures exactly), plans it, and drives
// it with the real follower on the simulated drivetrain the editor's sim preview uses. The page then only
// plays back the numbers. The driver-assist scenes (rails, the intake assist, the tag goal) have no
// TypeScript port, so they come from the Java library itself: see ../data/README.md.

import {
  DEFAULT_DRIVE,
  DEFAULT_ROBOT,
  Path,
  RustPosePlanner,
  bumperFootprint,
  eventMeters,
  fieldFromJson,
  flipPoint,
  followerConfig,
  makePathSpec,
  makeRotationTarget,
  makeWaypoint,
  plannerNumbers,
  readPath,
  rust,
  runFollowerSim,
  tractionMetersPerSecondSquared,
  useRust,
  type FieldFrame,
  type FollowTrace,
  type RobotConfig,
  type Shove,
} from '../../../editor/core/src/index.ts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assists from '../data/assists.json' with { type: 'json' };
import field2026 from '../../../fixtures/plan/field_2026.json' with { type: 'json' };

// the path maths and the planner; the site is always built from docs/
useRust(new WebAssembly.Module(readFileSync(resolve('../editor/core/wasm/myelin_core.wasm'))));

// ------------------------------------------------------------------------------------------ the shapes

export type Xy = [number, number];

/** One thing that moves: a robot outline (or a dot) played back from samples every `dt` seconds. */
export interface Track {
  /** How it is drawn: the robot, a faint "what would have happened" robot, or a small dot. */
  kind: 'robot' | 'ghost' | 'dot';
  label?: string;
  dt: number;
  x: number[];
  y: number[];
  h: number[];
}

/** A line on the field. `v` (one per point) colours it by speed; otherwise `style` picks the pen. */
export interface Line {
  pts: Xy[];
  v?: number[];
  style?: 'path' | 'route' | 'rail' | 'faint' | 'driver';
  /** Seconds into the scene when it appears (0 = from the start). */
  at?: number;
  label?: string;
}

export interface Shape {
  pts: Xy[];
  style: 'obstacle' | 'zone';
  at?: number;
  label?: string;
}

export interface Mark {
  x: number;
  y: number;
  style: 'waypoint' | 'event' | 'goal' | 'piece' | 'tag' | 'start' | 'point';
  label?: string;
  /** A tag's facing, radians: the way its face points. */
  h?: number;
  /** Drawn faint: where something was expected, not where it is. */
  faint?: boolean;
  /** Where the label sits (above and to the right unless set). */
  side?: 'above' | 'below' | 'left';
  /** For an event: the second it fires, when its label lights up. */
  firesAt?: number;
  at?: number;
  /** A mark that moves: its position at each `dt` (overrides x, y). */
  dt?: number;
  xs?: number[];
  ys?: number[];
}

/** A strip chart under the field, against the scene's time. */
export interface Chart {
  yLabel: string;
  yMax: number;
  dt: number;
  series: { label: string; style: 'plan' | 'actual' | 'limit'; y: number[] }[];
}

/** A caption that changes as the scene plays. */
export interface Step {
  at: number;
  text: string;
}

export interface Variant {
  label: string;
  /** Seconds of playback (the tracks may start late: see `driveAt`). */
  seconds: number;
  /** When the tracks start moving, after the lines and shapes have been revealed. */
  driveAt: number;
  lines: Line[];
  shapes: Shape[];
  marks: Mark[];
  tracks: Track[];
  chart?: Chart;
  steps?: Step[];
  /** Numbers shown beside the controls, such as the time taken. */
  facts?: { label: string; value: string }[];
}

export interface Scene {
  /** The part of the field shown, metres: [xMin, yMin, xMax, yMax]. */
  view: [number, number, number, number];
  /** The robot's bumpers, metres: [length, width]. */
  robot: [number, number];
  /** The field's outline, if any of it is in view: [length, width] about the origin. */
  field?: [number, number];
  speedMax: number;
  variants: Variant[];
}

// --------------------------------------------------------------------------------------------- helpers

/**
 * The robot a new project in the editor starts with (editor/app/src/model/project.ts, DEFAULT_ROBOT_SETTINGS):
 * the library's default plus a stator limit and a spin acceleration cap, so the animations show what a
 * student's first project does.
 */
const ROBOT: RobotConfig = { ...DEFAULT_ROBOT, statorCurrentLimitAmps: 150.0, maxAngularRadPerSecSquared: 12.0 };
const BUMPERS: [number, number] = [0.85, 0.85];
const FIELD: [number, number] = [field2026.field.length_m, field2026.field.width_m];
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const deg = (d: number) => (d * Math.PI) / 180;

function build(pathJson: object): Path {
  return Path.build(readPath(JSON.stringify({ schema: 4, ...pathJson })), ROBOT);
}

/** The plan as a line: a point every 5 cm with the planned speed there, in `frame`. */
function planLine(path: Path, frame: FieldFrame = 'BLUE', at = 0): Line {
  const pts: Xy[] = [];
  const v: number[] = [];
  const n = Math.max(2, Math.ceil(path.lengthMeters / 0.05));
  for (let i = 0; i <= n; i++) {
    const s = path.sample((path.lengthMeters * i) / n);
    const p = flipPoint(frame, { x: s.xMeters, y: s.yMeters });
    pts.push([r3(p.x), r3(p.y)]);
    v.push(r3(s.metersPerSecond));
  }
  return { pts, v, style: 'path', at };
}

function waypointMarks(path: Path, frame: FieldFrame = 'BLUE', at = 0): Mark[] {
  return path.spec.waypoints.map((w) => {
    const p = flipPoint(frame, { x: w.xMeters, y: w.yMeters });
    return { x: r3(p.x), y: r3(p.y), style: 'waypoint' as const, at };
  });
}

/** Drives `path` with the real follower on the simulated drivetrain. */
function drive(path: Path, frame: FieldFrame = 'BLUE', shove: Shove | null = null): FollowTrace {
  return runFollowerSim(path, followerConfig(ROBOT), DEFAULT_DRIVE, frame, shove, 0.5, path.totalTimeSeconds + 6);
}

const FIELD_MAP = fieldFromJson(field2026);
/** A scene on the 2026 field must keep the bumpers at least this far from every obstacle and wall, metres. */
const MIN_CLEARANCE = 0.1;

/** The closest the bumpers came to an obstacle or a wall over a run, metres (0 = touching). */
export function clearance(trace: FollowTrace): number {
  const [length, wide] = BUMPERS;
  let closest = Infinity;
  for (let i = 0; i < trace.x.length; i++) {
    const c = Math.cos(trace.heading[i]!);
    const sn = Math.sin(trace.heading[i]!);
    const qx: number[] = [];
    const qy: number[] = [];
    for (const [dx, dy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const) {
      const lx = (dx * length) / 2;
      const ly = (dy * wide) / 2;
      qx.push(trace.x[i]! + lx * c - ly * sn);
      qy.push(trace.y[i]! + lx * sn + ly * c);
    }
    for (const o of FIELD_MAP.obstacles) closest = Math.min(closest, o.distanceToPolygon(qx, qy));
    for (let k = 0; k < 4; k++) {
      closest = Math.min(closest, FIELD[0] / 2 - Math.abs(qx[k]!), FIELD[1] / 2 - Math.abs(qy[k]!));
    }
  }
  return Math.max(0, closest);
}

/** A scene's robot may turn at most this far past its path's final heading before settling, degrees. */
const MAX_HEADING_SWING_DEGREES = 5;

/** How far the heading swung past where the path ends, in the direction it was turning, degrees. */
export function headingOvershoot(path: Path, trace: FollowTrace, frame: FieldFrame = 'BLUE'): number {
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  const flip = (h: number) => (frame === 'BLUE' ? h : frame === 'RED_HALF_TURN' ? h + Math.PI : Math.PI - h);
  const goal = flip(path.sample(path.lengthMeters).headingRadians);
  // the way it was turning as it came in: the sign of the plan's last turn
  let turning = 0;
  for (let s = path.lengthMeters; s >= 0 && turning === 0; s -= 0.02) {
    const d = wrap(goal - flip(path.sample(s).headingRadians));
    if (Math.abs(d) > 1e-3) turning = Math.sign(d);
  }
  if (turning === 0) return 0;
  let worst = 0;
  for (const h of trace.heading) worst = Math.max(worst, turning * wrap(h - goal));
  return (worst * 180) / Math.PI;
}

/**
 * Drives `path` on the 2026 field and fails the build if the robot comes within MIN_CLEARANCE of anything:
 * or swings its heading well past the end: a documentation robot that does either teaches the wrong thing.
 */
function driveOnField(what: string, path: Path, frame: FieldFrame = 'BLUE', shove: Shove | null = null): FollowTrace {
  const trace = drive(path, frame, shove);
  const closest = clearance(trace);
  if (closest < MIN_CLEARANCE) {
    throw new Error(`docs scene "${what}": the robot comes within ${(closest * 100).toFixed(1)} cm of an obstacle or wall`);
  }
  const swing = headingOvershoot(path, trace, frame);
  if (swing > MAX_HEADING_SWING_DEGREES) {
    throw new Error(`docs scene "${what}": the heading swings ${swing.toFixed(1)}° past the path's final heading`);
  }
  return trace;
}

/** A trace as a track, at 25 samples a second. */
function track(trace: FollowTrace, kind: Track['kind'] = 'robot', label?: string): Track {
  const pick = (a: number[]) => a.filter((_, i) => i % 2 === 0).map(r3);
  return { kind, label, dt: 0.04, x: pick(trace.x), y: pick(trace.y), h: pick(trace.heading) };
}

function traceSeconds(trace: FollowTrace): number {
  return trace.t.length > 0 ? trace.t[trace.t.length - 1]! - trace.t[0]! : 0;
}

function finishSeconds(trace: FollowTrace): number {
  return trace.finishLoop >= 0 ? trace.t[trace.finishLoop]! - trace.t[0]! : Number.NaN;
}

/** Planned and driven speed against time, for the strip chart. */
function speedChart(path: Path, trace: FollowTrace): Chart {
  const plan: number[] = [];
  const actual: number[] = [];
  for (let i = 0; i < trace.t.length; i += 2) {
    const t = trace.t[i]! - trace.t[0]!;
    plan.push(r3(t <= path.totalTimeSeconds ? path.sampleAtTime(t).metersPerSecond : path.spec.endMetersPerSecond));
    actual.push(r3(Math.hypot(trace.vx[i]!, trace.vy[i]!)));
  }
  return {
    yLabel: 'm/s',
    yMax: Math.ceil(Math.max(...plan, ...actual) + 0.2),
    dt: 0.04,
    series: [
      { label: 'Planned speed', style: 'plan', y: plan },
      { label: 'Driven speed', style: 'actual', y: actual },
    ],
  };
}

function eventMarks(path: Path, trace: FollowTrace): Mark[] {
  return path.spec.events.map((e) => {
    const s = path.sample(eventMeters(e, path.geometry));
    const fired = trace.events.find((f) => f.name === e.name);
    return {
      x: r3(s.xMeters),
      y: r3(s.yMeters),
      style: 'event' as const,
      label: e.name,
      firesAt: fired ? r3(trace.t[fired.loop]! - trace.t[0]!) : undefined,
    };
  });
}

const obstacleShapes = (at = 0): Shape[] =>
  field2026.obstacles.map((o) => ({ pts: o.polygon.map((p) => [p[0]!, p[1]!] as Xy), style: 'obstacle' as const, at }));

const seconds = (t: number) => `${t.toFixed(2)} s`;

// ------------------------------------------------------------------------------------------ the scenes

/** The path most pages drive: out from the blue wall, between the hub and a trench support, and round. */
const TOUR = {
  headingMode: 'hold',
  waypoints: [
    { x: 6.9, y: -3.0, tangentDegrees: 180 },
    { x: 5.4, y: -1.7 },
    { x: 3.65, y: -1.52 },
    { x: 2.0, y: -1.52 },
    { x: 1.2, y: -0.4, tangentDegrees: 90 },
  ],
  rotationTargets: [
    { waypoint: 0, degrees: 180 },
    { waypoint: 3, degrees: 180 },
    { waypoint: 4, degrees: 90 },
  ],
  events: [
    { name: 'intakeDown', atWaypoint: 1.5 },
    { name: 'spinUp', atWaypoint: 3.3 },
    { name: 'shoot', atWaypoint: 4 },
  ],
  maxMetersPerSecond: 4,
  maxMetersPerSecondSquared: 6,
};
const TOUR_VIEW: Scene['view'] = [0.2, -3.8, 8.45, 0.95];

function follow(withEvents: boolean, withChart: boolean): Scene {
  const path = build(TOUR);
  const trace = driveOnField('follow', path);
  return {
    view: TOUR_VIEW,
    robot: BUMPERS,
    field: FIELD,
    speedMax: 4,
    variants: [
      {
        label: 'Run',
        seconds: traceSeconds(trace),
        driveAt: 0,
        lines: [planLine(path)],
        shapes: obstacleShapes(),
        marks: [...waypointMarks(path), ...(withEvents ? eventMarks(path, trace) : [])],
        tracks: [track(trace)],
        chart: withChart ? speedChart(path, trace) : undefined,
        facts: [
          { label: 'Length', value: `${path.lengthMeters.toFixed(2)} m` },
          { label: 'Planned', value: seconds(path.totalTimeSeconds) },
          { label: 'Driven', value: seconds(finishSeconds(trace)) },
        ],
      },
    ],
  };
}

/** The same path at three acceleration limits: what the path's own limit does to the plan. */
function limits(): Scene {
  const variants = [3, 6, 12].map((a): Variant => {
    const path = build({ ...TOUR, events: [], maxMetersPerSecondSquared: a });
    const trace = driveOnField(`limits ${a}`, path);
    return {
      label: `${a} m/s²`,
      seconds: traceSeconds(trace),
      driveAt: 0,
      lines: [planLine(path)],
      shapes: obstacleShapes(),
      marks: waypointMarks(path),
      tracks: [track(trace)],
      chart: speedChart(path, trace),
      facts: [
        { label: 'Planned', value: seconds(path.totalTimeSeconds) },
        { label: 'Driven', value: seconds(finishSeconds(trace)) },
      ],
    };
  });
  return { view: TOUR_VIEW, robot: BUMPERS, field: FIELD, speedMax: 4.6, variants };
}

/** One path, drawn for blue, on each alliance frame. */
function alliances(): Scene {
  const path = build({ ...TOUR, events: [] });
  const frames: [string, FieldFrame][] = [
    ['Blue', 'BLUE'],
    ['Red, half turn', 'RED_HALF_TURN'],
    ['Red, mirror', 'RED_MIRROR'],
  ];
  return {
    view: [-8.45, -4.2, 8.45, 4.2],
    robot: BUMPERS,
    field: FIELD,
    speedMax: 4,
    variants: frames.map(([label, frame]) => {
      const trace = driveOnField(`alliances ${frame}`, path, frame);
      return {
        label,
        seconds: traceSeconds(trace),
        driveAt: 0,
        lines: [...(frame === 'BLUE' ? [] : [{ ...planLine(path), v: undefined, style: 'faint' as const }]), planLine(path, frame)],
        shapes: obstacleShapes(),
        marks: waypointMarks(path, frame),
        tracks: [track(trace)],
      };
    }),
  };
}

/** Two paths in a row: stopping between them, and handing over at speed. */
function chain(): Scene {
  const first = {
    headingMode: 'hold',
    waypoints: [
      { x: 6.9, y: -3.0, tangentDegrees: 180 },
      { x: 5.4, y: -1.7 },
      { x: 3.65, y: -1.52, tangentDegrees: 180 },
    ],
    rotationTargets: [{ waypoint: 0, degrees: 180 }],
    maxMetersPerSecond: 4,
    maxMetersPerSecondSquared: 6,
  };
  const second = {
    headingMode: 'hold',
    waypoints: [
      { x: 3.65, y: -1.52, tangentDegrees: 180 },
      { x: 2.0, y: -1.52 },
      { x: 1.2, y: -0.4, tangentDegrees: 90 },
    ],
    rotationTargets: [
      { waypoint: 0, degrees: 180 },
      { waypoint: 1, degrees: 180 },
      { waypoint: 2, degrees: 90 },
    ],
    maxMetersPerSecond: 4,
    maxMetersPerSecondSquared: 6,
  };
  const make = (label: string, handOver: number): Variant => {
    const a = build({ ...first, endMetersPerSecond: handOver });
    const b = build({ ...second, startMetersPerSecond: handOver });
    const ta = driveOnField(`chain ${label}, first`, a);
    const tb = driveOnField(`chain ${label}, second`, b);
    // the first path's run up to its finish, then the second's from its start
    const cut = ta.finishLoop >= 0 ? ta.finishLoop + 1 : ta.t.length;
    const joined: FollowTrace = {
      ...tb,
      t: [...ta.t.slice(0, cut), ...tb.t.map((t) => t - tb.t[0]! + ta.t[cut - 1]! + 0.02)],
      x: [...ta.x.slice(0, cut), ...tb.x],
      y: [...ta.y.slice(0, cut), ...tb.y],
      heading: [...ta.heading.slice(0, cut), ...tb.heading],
      vx: [...ta.vx.slice(0, cut), ...tb.vx],
      vy: [...ta.vy.slice(0, cut), ...tb.vy],
    };
    const speed: number[] = [];
    for (let i = 0; i < joined.t.length; i += 2) speed.push(r3(Math.hypot(joined.vx[i]!, joined.vy[i]!)));
    const total = finishSeconds(ta) + 0.02 + finishSeconds(tb);
    return {
      label,
      seconds: joined.t[joined.t.length - 1]! - joined.t[0]!,
      driveAt: 0,
      lines: [planLine(a), planLine(b)],
      shapes: obstacleShapes(),
      marks: [...waypointMarks(a), ...waypointMarks(b).slice(1), { x: 3.65, y: -1.52, style: 'point', label: 'hand-over' }],
      tracks: [track(joined)],
      chart: { yLabel: 'm/s', yMax: 5, dt: 0.04, series: [{ label: 'Driven speed', style: 'actual', y: speed }] },
      facts: [
        { label: 'Hand-over speed', value: `${handOver} m/s` },
        { label: 'Both paths', value: seconds(total) },
      ],
    };
  };
  return { view: TOUR_VIEW, robot: BUMPERS, field: FIELD, speedMax: 4, variants: [make('Stop between', 0), make('Rolling end', 2)] };
}

const SHOVE: Shove = { atSeconds: 1.1, dvx: 0.4, dvy: -2.2 };

/** A shove partway along: the follower steers back onto the path where it is. */
function shove(): Scene {
  const path = build({ ...TOUR, events: [] });
  const clean = driveOnField('shove, clean', path);
  const hit = driveOnField('shove', path, 'BLUE', SHOVE);
  return {
    view: TOUR_VIEW,
    robot: BUMPERS,
    field: FIELD,
    speedMax: 4,
    variants: [
      {
        label: 'Shoved at 1.1 s',
        seconds: traceSeconds(hit),
        driveAt: 0,
        lines: [planLine(path)],
        shapes: obstacleShapes(),
        marks: waypointMarks(path),
        tracks: [track(clean, 'ghost', 'no shove'), track(hit)],
        steps: [
          { at: 0, text: 'Following the plan.' },
          { at: 1.1, text: 'A hit knocks the robot sideways at 2.2 m/s.' },
          { at: 1.5, text: 'The follower pushes back toward the line, in proportion to how far off it is.' },
          { at: 2.6, text: 'Back on the path. The plan was never rebuilt.' },
        ],
        facts: [
          { label: 'Without the shove', value: seconds(finishSeconds(clean)) },
          { label: 'With it', value: seconds(finishSeconds(hit)) },
        ],
      },
    ],
  };
}

type Trip = [x: number, y: number, headingDegrees: number];

/** The robots' planner (rust/, built for the browser by tools/build-wasm.mjs), for a field. */
function plannerFor(length: number, width: number, obstacles: [number, number][][]): RustPosePlanner {
  return new RustPosePlanner(
    rust(),
    plannerNumbers({
      robot: ROBOT,
      bumperLengthMeters: BUMPERS[0],
      bumperWidthMeters: BUMPERS[1],
      marginMeters: 0.05,
      maxMetersPerSecond: 4,
      maxMetersPerSecondSquared: 6,
      footprint: bumperFootprint(...BUMPERS),
      fieldLengthMeters: length,
      fieldWidthMeters: width,
      obstacles,
    }),
  );
}

/**
 * Plans from rest. The follower here takes the TypeScript Path, so the curve is rebuilt through the plan's own points,
 * as the editor's Route around does: the same on a straight run, up to 4 cm longer round the hub.
 */
function planTrip(planner: RustPosePlanner, from: Trip, to: Trip) {
  const pose = ([x, y, h]: Trip) => [x, y, deg(h)] as const;
  const plan = planner.plan({ start: pose(from), velocity: [0, 0], goal: pose(to), endSpeed: 0, endTangent: Number.NaN });
  const path = Path.build(
    makePathSpec({
      waypoints: [
        makeWaypoint(from[0], from[1], Number.NaN, 1, deg(from[2])),
        ...plan.joins.map((j) => makeWaypoint(j.x, j.y, j.direction)),
        makeWaypoint(to[0], to[1], Number.NaN, 1, deg(to[2])),
      ],
      rotationTargets: plan.headings.slice(1, -1).map((h) => makeRotationTarget(Number.NaN, h.s, h.radians)),
      maxMetersPerSecond: 4,
      maxMetersPerSecondSquared: 6,
    }),
    ROBOT,
  );
  return { plan, path };
}

/** On the fly: find the route, round its corners, drive it. */
function pathfind(): Scene {
  const planner = plannerFor(FIELD[0], FIELD[1], field2026.obstacles.map((o) => o.polygon as [number, number][]));
  const trips: [string, Trip, Trip][] = [
    ['Round the hub', [6.4, 0.2, 180], [1.3, -0.3, 180]],
    ['Across the field', [6.6, -2.9, 180], [-5.6, 2.6, 180]],
    ['Through the trench gap', [5.6, 3.4, -90], [5.4, -3.3, -90]],
  ];
  const variants = trips.map(([label, from, to]): Variant => {
    const { plan, path } = planTrip(planner, from, to);
    const trace = driveOnField(`pathfind ${label}`, path);
    return {
      label,
      seconds: 2.4 + traceSeconds(trace),
      driveAt: 2.4,
      lines: [
        { pts: [[from[0], from[1]], [to[0], to[1]]], style: 'faint', at: 0 },
        { pts: plan.corners.map((w) => [r3(w[0]), r3(w[1])] as Xy), style: 'route', at: 0.7 },
        planLine(path, 'BLUE', 1.5),
      ],
      shapes: obstacleShapes(),
      marks: [
        { x: from[0], y: from[1], style: 'start', label: 'robot' },
        { x: to[0], y: to[1], style: 'goal', label: 'goal' },
      ],
      tracks: [track(trace)],
      steps: [
        { at: 0, text: 'The straight line to the goal goes through an obstacle.' },
        { at: 0.7, text: 'Find a short route round, corner to corner, with room for the bumpers at a heading that fits.' },
        { at: 1.5, text: 'Round the corners into a smooth curve and plan its speed.' },
        { at: 2.4, text: 'Follow it, like any drawn path.' },
      ],
      facts: [
        { label: 'Straight line', value: `${Math.hypot(to[0] - from[0], to[1] - from[1]).toFixed(2)} m` },
        { label: 'Route', value: `${path.lengthMeters.toFixed(2)} m` },
        { label: 'Closest approach', value: `${(clearance(trace) * 100).toFixed(0)} cm` },
      ],
    };
  });
  return { view: [-8.45, -4.2, 8.45, 4.2], robot: BUMPERS, field: FIELD, speedMax: 4, variants };
}

/** Drive to a pose on an open floor, from three places. */
function driveToPose(): Scene {
  const planner = plannerFor(1000, 1000, []);
  const starts: [string, Trip][] = [
    ['From 3 m away', [-2.6, -1.5, 0]],
    ['From the side', [2.4, 1.2, 200]],
    ['From 15 cm away', [0.12, -0.09, 80]],
  ];
  const variants = starts.map(([label, from]): Variant => {
    const { path } = planTrip(planner, from, [0, 0, 90]);
    const trace = drive(path);
    return {
      label,
      seconds: traceSeconds(trace),
      driveAt: 0,
      lines: [planLine(path)],
      shapes: [],
      marks: [{ x: 0, y: 0, style: 'goal', label: 'goal' }],
      tracks: [track(trace)],
      chart: speedChart(path, trace),
      facts: [
        { label: 'Distance', value: `${path.lengthMeters.toFixed(2)} m` },
        { label: 'Settled after', value: seconds(finishSeconds(trace)) },
      ],
    };
  });
  return { view: [-3.6, -2.3, 3.6, 2.1], robot: BUMPERS, speedMax: 4, variants };
}

const scenes = { follow, limits, alliances, chain, shove, pathfind, driveToPose } as const;
export type SceneName = 'follow' | 'events' | 'speed' | 'rail' | 'piece' | 'tag' | keyof typeof scenes;

const cache = new Map<string, Scene>();

/** The scene called `name`, built once per site build. */
export function scene(name: SceneName): Scene {
  let s = cache.get(name);
  if (!s) {
    if (name === 'follow') s = follow(false, false);
    else if (name === 'events') s = follow(true, false);
    else if (name === 'speed') s = follow(false, true);
    else if (name === 'rail' || name === 'piece' || name === 'tag') s = assists[name] as unknown as Scene;
    else s = scenes[name]();
    cache.set(name, s);
  }
  return s;
}

/** The default robot's traction limit, m/s², for the pages that quote it. */
export const TRACTION_LIMIT = tractionMetersPerSecondSquared(ROBOT);

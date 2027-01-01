// The editor's document. Path specs are the core's PathSpec as is, so what is saved is exactly
// writePath(spec). Everything else here (named points, links, colours, view) is editor-only and lives
// in the sidecar .pathproject.json, never in the path files.

import type { BumpRule } from "../plan/bumpRule.ts";
import {
  DEFAULT_ROBOT,
  makePathSpec,
  makeWaypoint,
  type FieldFrame,
  type FollowerOptions,
  type FootprintExtension,
  type HeadingMode,
  type PathSpec,
  type RobotConfig,
  type Waypoint,
} from "../../../core/src/index.ts";
import type { Auto } from "./autos.ts";
import { FIELD_POINTS } from "./fieldPoints.ts";
import type { Twin } from "./mirror.ts";

/** A field point shared across paths. Moving it moves every waypoint linked to it. */
export interface NamedPoint {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  /** The heading a robot has there, radians (absent or NaN: none). */
  readonly heading?: number;
  /** What a planned robot stops there for (the Plan page); absent: nothing said. */
  readonly kind?: "pickup" | "score";
  /** Its flipped or mirrored twin, kept in step with it (see mirror.ts). */
  readonly twin?: Twin | null;
}

export interface EditorPath {
  readonly id: string;
  /** File name without .path.json; also the PathName enum constant's source. */
  readonly name: string;
  readonly spec: PathSpec;
  /** Per waypoint: the NamedPoint id it follows, or null. Same length as spec.waypoints. */
  readonly links: readonly (string | null)[];
  /** Per waypoint: pinned, so the optimiser leaves it where it is. Same length as spec.waypoints. */
  readonly pinned: readonly boolean[];
  /** Per waypoint: its curve handle was set by hand, so the optimiser keeps it. Same length as spec.waypoints. */
  readonly shaped: readonly boolean[];
  readonly colour: string;
  /** A linked copy: this path is always its source turned by the transform, and isn't edited itself. */
  readonly mirrorOf?: Twin | null;
}

/** One obstacle polygon in field.json (metres, origin at the field centre). */
export interface Obstacle {
  readonly name: string;
  readonly polygon: readonly (readonly [number, number])[];
}

/**
 * deploy/paths/field.json in the format the Java FieldMap reads. `extra` keeps keys the editor
 * doesn't edit (description, routes, ...), so saving doesn't drop them.
 */
export interface FieldDoc {
  readonly lengthMeters: number;
  readonly widthMeters: number;
  readonly obstacles: readonly Obstacle[];
  readonly extra: Readonly<Record<string, unknown>>;
  readonly fieldExtra: Readonly<Record<string, unknown>>;
}

/** The robot file: RobotConfig plus the bumper size (read by PlannerConfig.fromRobotFile in Java) and footprints. */
export interface RobotSettings {
  /** The robot's numbers; config.maxWheelMetersPerSecond is topSpeedShare of the top speed (withTopSpeed). */
  readonly config: RobotConfig;
  readonly bumperLengthMeters: number;
  readonly bumperWidthMeters: number;
  /** Mechanisms that stick out past the bumpers (Java's Footprint.fromRobotFile): events switch to them by name. */
  readonly footprints: readonly FootprintExtension[];
  /** The share of the top speed paths may ask any wheel for, in (0, 1]: 0.9 leaves feedback room. */
  readonly topSpeedShare: number;
  /** TunerConstants' kSpeedAt12Volts, m/s; NaN = the motor's free speed through the gearing. */
  readonly speedAt12VoltsMetersPerSecond: number;
  /**
   * The path follower's settings that differ from its defaults (robot.json's "follower" section, Java's
   * FollowerConfig.fromRobotFile): the robot reads them at boot and the Sim preview follows with them.
   */
  readonly follower: FollowerOptions;
  /** How it has to take the bumps: only the Plan page's planner looks at it, and it isn't in robot.json. */
  readonly bump?: BumpRule | undefined;
  /** Keys the editor doesn't know, kept on save. */
  readonly extra: Readonly<Record<string, unknown>>;
}

/** What a new path starts with. */
export interface PathDefaults {
  readonly maxMetersPerSecond: number;
  readonly maxMetersPerSecondSquared: number;
  readonly headingMode: HeadingMode;
}

/** The simulated drivetrain the Sim preview runs the follower on (editor-only). */
export interface SimPreviewSettings {
  /** From a command to the wheels starting to answer, ms. */
  readonly latencyMs: number;
  /** The drive's first-order lag (time constant), ms. */
  readonly lagMs: number;
  /** The floor's grip in the sim, μ (caps the simulated chassis's acceleration at μ·g); null: no cap. */
  readonly gripMu: number | null;
}

export interface ProjectSettings {
  /** How blue is made from red: a half-turn about the centre or a mirror. */
  readonly blueFrame: Exclude<FieldFrame, "RED">;
  /** Java package of the generated PathName enum, e.g. frc.robot. Empty = don't generate it. */
  readonly javaPackage: string;
  readonly pathDefaults: PathDefaults;
  readonly simPreview: SimPreviewSettings;
  /** How long each of the robot's commands takes in an auto's preview, seconds, by name. */
  readonly commandSeconds: Readonly<Record<string, number>>;
}

export interface Project {
  readonly paths: readonly EditorPath[];
  readonly autos: readonly Auto[];
  readonly namedPoints: readonly NamedPoint[];
  readonly field: FieldDoc;
  readonly robot: RobotSettings;
  readonly settings: ProjectSettings;
}

/**
 * The 2026 field's (REBUILT) solid elements, as obstacles, in the WPILib 2027 field frame: centre origin, metres,
 * +X towards the blue alliance wall (blue at x > 0). Positions
 * from WPILib's 2026-rebuilt-welded AprilTag layout (allwpilib fields/.../2026-rebuilt-welded.csv,
 * c610ffd17f); sizes from the game manual's nominal dimensions.
 *
 *   - HUB: a 47 in square, its centre where its four faces' tags put it (x ±3.645, y 0).
 *   - TOWER: 49.25 in wide by 45 in deep against the alliance wall, centred on its two tags (y +0.073 blue,
 *     -0.073 red): the uprights and supports can't be driven through.
 *   - TRENCH: robots up to 22.25 in tall drive under each arm (a 50.34 in lane along the guardrail), so the
 *     lane is free; the rest of the 65.65 in trench, beside the BUMP, is the arm's solid support, 47 in deep
 *     like the hub. (Taller robots: add the lanes as obstacles.)
 *   - Not obstacles: the BUMPS (6.5 in ramps at 15°, driven over), the DEPOTS (a 1 in barrier), and the
 *     OUTPOSTS (part of the wall; the field's size is to their inward faces). The walls themselves are
 *     checked as the field's edge.
 */
const IN = 0.0254;
const rect = (name: string, x0: number, x1: number, y0: number, y1: number): Obstacle => ({
  name,
  polygon: [
    [r5(x0), r5(y0)],
    [r5(x1), r5(y0)],
    [r5(x1), r5(y1)],
    [r5(x0), r5(y1)],
  ],
});
function r5(v: number): number {
  return Math.round(v * 1e5) / 1e5;
}
const HUB_X = 3.645;
const HUB_HALF = (47 / 2) * IN;
const FIELD_HALF_X = 16.54 / 2;
const TOWER_DEPTH = 45 * IN;
const TOWER_HALF_W = (49.25 / 2) * IN;
const TOWER_Y = 0.073;
const TRENCH_SUPPORT_Y0 = HUB_HALF + 73 * IN; // the bump's outer edge
const TRENCH_SUPPORT_Y1 = 8.07 / 2 - 50.34 * IN; // where the lane under the arm begins

export const FIELD_2026_OBSTACLES: readonly Obstacle[] = [
  rect("blue hub", HUB_X - HUB_HALF, HUB_X + HUB_HALF, -HUB_HALF, HUB_HALF),
  rect("red hub", -HUB_X - HUB_HALF, -HUB_X + HUB_HALF, -HUB_HALF, HUB_HALF),
  rect("blue tower", FIELD_HALF_X - TOWER_DEPTH, FIELD_HALF_X, TOWER_Y - TOWER_HALF_W, TOWER_Y + TOWER_HALF_W),
  rect("red tower", -FIELD_HALF_X, -FIELD_HALF_X + TOWER_DEPTH, -TOWER_Y - TOWER_HALF_W, -TOWER_Y + TOWER_HALF_W),
  rect("blue trench, upper support", HUB_X - HUB_HALF, HUB_X + HUB_HALF, TRENCH_SUPPORT_Y0, TRENCH_SUPPORT_Y1),
  rect("blue trench, lower support", HUB_X - HUB_HALF, HUB_X + HUB_HALF, -TRENCH_SUPPORT_Y1, -TRENCH_SUPPORT_Y0),
  rect("red trench, upper support", -HUB_X - HUB_HALF, -HUB_X + HUB_HALF, TRENCH_SUPPORT_Y0, TRENCH_SUPPORT_Y1),
  rect("red trench, lower support", -HUB_X - HUB_HALF, -HUB_X + HUB_HALF, -TRENCH_SUPPORT_Y1, -TRENCH_SUPPORT_Y0),
];

export const DEFAULT_FIELD: FieldDoc = {
  lengthMeters: 16.54,
  widthMeters: 8.07,
  obstacles: FIELD_2026_OBSTACLES,
  extra: {},
  fieldExtra: {},
};

/** The default share of the top speed and of the traction limit: 90 %, as AccelerationLimiter's 0.9. */
export const DEFAULT_SHARE = 0.9;

/** The speed the top speed share is of: kSpeedAt12Volts, or the motor's free speed at the wheel, m/s. */
export function topSpeedMetersPerSecond(robot: Pick<RobotSettings, "config" | "speedAt12VoltsMetersPerSecond">): number {
  const c = robot.config;
  return robot.speedAt12VoltsMetersPerSecond > 0
    ? robot.speedAt12VoltsMetersPerSecond
    : (c.driveMotor.freeSpeedRadPerSec / c.driveGearRatio) * c.wheelRadiusMeters;
}

/** The robot with its wheel-speed cap set from the top speed share (call after any change to the drive). */
export function withTopSpeed(robot: RobotSettings): RobotSettings {
  const cap = Number((robot.topSpeedShare * topSpeedMetersPerSecond(robot)).toFixed(5));
  return robot.config.maxWheelMetersPerSecond === cap ? robot : { ...robot, config: { ...robot.config, maxWheelMetersPerSecond: cap } };
}

/**
 * A new project's robot: the core's default with Precision-Drive's AccelerationLimiter's planning numbers,
 * MODEL_CURRENT 150 A and ANGULAR_ACCEL 12 rad/s². Neither is in TunerConstants, so an import keeps them.
 */
export const DEFAULT_ROBOT_SETTINGS: RobotSettings = withTopSpeed({
  config: { ...DEFAULT_ROBOT, statorCurrentLimitAmps: 150.0, maxAngularRadPerSecSquared: 12.0 },
  bumperLengthMeters: 0.85,
  bumperWidthMeters: 0.85,
  footprints: [],
  topSpeedShare: DEFAULT_SHARE,
  speedAt12VoltsMetersPerSecond: Number.NaN,
  follower: {},
  extra: {},
});

/** A new path plans to the robot's own limits (Infinity: none of its own). */
export const DEFAULT_PATH_DEFAULTS: PathDefaults = { maxMetersPerSecond: Infinity, maxMetersPerSecondSquared: Infinity, headingMode: "hold" };

/** The fixed limits new paths started with before they took the robot's: 4 m/s and 6 m/s². */
export const OLD_PATH_LIMITS = { maxMetersPerSecond: 4.0, maxMetersPerSecondSquared: 6.0 } as const;

/** Whether these limits are still the old fixed defaults, not ones somebody chose. */
export function hasOldPathLimits(l: { readonly maxMetersPerSecond: number; readonly maxMetersPerSecondSquared: number }): boolean {
  return l.maxMetersPerSecond === OLD_PATH_LIMITS.maxMetersPerSecond && l.maxMetersPerSecondSquared === OLD_PATH_LIMITS.maxMetersPerSecondSquared;
}

export const DEFAULT_SIM_PREVIEW: SimPreviewSettings = { latencyMs: 20, lagMs: 40, gripMu: null };

export const DEFAULT_SETTINGS: ProjectSettings = {
  blueFrame: "BLUE_HALF_TURN",
  javaPackage: "frc.robot",
  pathDefaults: DEFAULT_PATH_DEFAULTS,
  simPreview: DEFAULT_SIM_PREVIEW,
  commandSeconds: {},
};

export const PATH_COLOURS = ["#38bdf8", "#f97316", "#a3e635", "#e879f9", "#facc15", "#2dd4bf", "#fb7185"];

let counter = 0;

/** A fresh id, unique in this session. */
export function newId(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter}`;
}

/** A path name that's a valid file name and Java identifier start, unique in the project. */
export function uniquePathName(project: Pick<Project, "paths">, base = "NewPath"): string {
  const taken = new Set(project.paths.map((p) => p.name));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

/** Path names become file names and enum constants: letters, digits, _ and -, starting with a letter. */
export function isValidPathName(name: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_-]*$/.test(name);
}

export function makeEditorPath(
  name: string,
  spec: PathSpec,
  index: number,
  links?: readonly (string | null)[],
  pinned?: readonly boolean[],
  shaped?: readonly boolean[],
): EditorPath {
  return {
    id: newId("path"),
    name,
    spec,
    links: links ?? spec.waypoints.map(() => null),
    pinned: pinned ?? spec.waypoints.map(() => false),
    shaped: shaped ?? spec.waypoints.map(() => false),
    colour: PATH_COLOURS[index % PATH_COLOURS.length]!,
  };
}

/**
 * The spec of a path being drawn: it may have fewer than two waypoints (none yet, or just the start),
 * so it can't be planned until it has two. Everything else is checked as usual. It isn't saved until
 * it has two waypoints.
 */
export function draftSpec(parts: Partial<PathSpec> & { waypoints: readonly Waypoint[] }): PathSpec {
  if (parts.waypoints.length >= 2) return makePathSpec(parts);
  const checked = makePathSpec({ ...parts, waypoints: [makeWaypoint(0, 0), makeWaypoint(1, 0)] });
  return { ...checked, waypoints: parts.waypoints };
}

/** A path can be planned (and saved) once it has a start and an end. */
export function isDrawn(spec: PathSpec): boolean {
  return spec.waypoints.length >= 2;
}

/**
 * A new path to draw: just its start pose, or nothing yet. Draw clicks add the rest (the first two on
 * an empty path make the start and the end).
 */
export function startSpec(start: { x: number; y: number; heading: number } | null, defaults: PathDefaults = DEFAULT_PATH_DEFAULTS): PathSpec {
  return draftSpec({
    waypoints: start ? [makeWaypoint(start.x, start.y, Number.NaN, 1, start.heading)] : [],
    maxMetersPerSecond: defaults.maxMetersPerSecond,
    maxMetersPerSecondSquared: defaults.maxMetersPerSecondSquared,
    headingMode: defaults.headingMode,
  });
}

/** How far a new path's first stretch runs, metres. */
const STARTER_LENGTH = 2.5;

/**
 * A new path: a robot pose and a short straight run from it, holding that heading at both ends (the
 * first and last waypoints always have one). By default it starts on the red side, facing the field,
 * clear of the hub.
 */
export function starterSpec(x = -6.5, y = -1.5, headingRadians = 0, defaults: PathDefaults = DEFAULT_PATH_DEFAULTS): PathSpec {
  const ex = Math.round((x + STARTER_LENGTH * Math.cos(headingRadians)) * 1e5) / 1e5;
  const ey = Math.round((y + STARTER_LENGTH * Math.sin(headingRadians)) * 1e5) / 1e5;
  return makePathSpec({
    waypoints: [makeWaypoint(x, y, Number.NaN, 1, headingRadians), makeWaypoint(ex, ey, Number.NaN, 1, headingRadians)],
    maxMetersPerSecond: defaults.maxMetersPerSecond,
    maxMetersPerSecondSquared: defaults.maxMetersPerSecondSquared,
    headingMode: defaults.headingMode,
  });
}

export function emptyProject(): Project {
  return {
    paths: [makeEditorPath("Path1", startSpec(null), 0)],
    autos: [],
    namedPoints: FIELD_POINTS,
    field: DEFAULT_FIELD,
    robot: DEFAULT_ROBOT_SETTINGS,
    settings: DEFAULT_SETTINGS,
  };
}

/** Every name the robot's commands go by in the project, for events and autos alike, sorted, for the name picker. */
export function eventNames(project: Pick<Project, "paths" | "autos">): string[] {
  const names = new Set<string>();
  for (const p of project.paths) for (const e of p.spec.events) names.add(e.name);
  for (const a of project.autos) for (const s of a.steps) if (s.kind === "command") names.add(s.name);
  return [...names].sort((a, b) => a.localeCompare(b));
}

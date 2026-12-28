// Reads and writes *.path.json. Port of lib's PathFile.java and RobotFile.java: 5-decimal numbers,
// keys in a fixed order, degrees in the file and radians everywhere else, unknown keys ignored.
// Schema 2 added events; schema 3 added waypoint headings and headingMode. Schema 1 and 2 files still
// read, as "faceTravel" (what they did); writing always gives the current schema. An event's footprint and
// startFootprint need no new schema: they don't change how the path is followed, so older libraries read it the same.
// The field frame is WPILib 2027's: origin at the field centre, +X towards the blue alliance wall. Schema 5 paths are
// drawn for red (red's half is x < 0). Older ones were drawn for blue, so reading one gives red's version of it, and the
// robot drives what it did on both alliances: schema 4 was in this frame, and schema 1 to 3 had +X towards red.

import { fixed5, writeJson, type JsonValue } from "./json.ts";
import { BUMPERS } from "./footprint.ts";
import type { FieldFrame } from "./frame.ts";
import { DEFAULT_ROBOT, checkRobot, type Motor, type RobotConfig } from "./robot.ts";
import {
  DEFAULT_BLEND_METERS,
  eventByWaypoint,
  eventChangesFootprint,
  hasHeading,
  hasTangent,
  makeConstraintZone,
  makeFacePointZone,
  makePathEvent,
  makePathSpec,
  makeRotationTarget,
  makeWaypoint,
  type HeadingMode,
  type PathSpec,
} from "./spec.ts";

/** The schema this code writes. */
export const SCHEMA = 5;

/** The first schema drawn for red; older files were drawn for blue. */
export const DRAWN_FOR_RED_SCHEMA = 5;

/** The first schema in the WPILib 2027 frame (+X towards blue). */
export const FRAME_2027_SCHEMA = 4;

/** The oldest schema this code still reads. */
export const OLDEST_SCHEMA = 1;

const DEGREES = Math.PI / 180.0;

type JsonObject = { [key: string]: JsonValue };

/** `blueFrame` is where blue is from red on this field: it only matters for files from before paths were drawn for red. */
export function readPath(text: string, blueFrame: BlueFrame = "BLUE_HALF_TURN"): PathSpec {
  return pathFromJson(asObject(JSON.parse(text) as JsonValue, "path"), blueFrame);
}

export function writePath(spec: PathSpec): string {
  return writeJson(pathToJson(spec), fixed5);
}

/** The file's JSON tree, keys in file order. */
export function pathToJson(spec: PathSpec): JsonObject {
  const root: JsonObject = { schema: SCHEMA, headingMode: spec.headingMode };
  root.waypoints = spec.waypoints.map((w) => {
    const m: JsonObject = { x: w.xMeters, y: w.yMeters };
    if (hasTangent(w)) m.tangentDegrees = w.tangentRadians / DEGREES;
    if (w.tangentScale !== 1.0) m.tangentScale = w.tangentScale;
    if (hasHeading(w)) m.headingDegrees = w.headingRadians / DEGREES;
    return m;
  });
  root.rotationTargets = spec.rotationTargets.map((t) => {
    const m: JsonObject = !Number.isNaN(t.waypoint) ? { waypoint: t.waypoint } : { meters: t.meters };
    m.degrees = t.headingRadians / DEGREES;
    return m;
  });
  root.facePointZones = spec.facePointZones.map((z) => ({
    fromWaypoint: z.fromWaypoint,
    toWaypoint: z.toWaypoint,
    x: z.point.x,
    y: z.point.y,
    blendMeters: z.blendMeters,
  }));
  root.constraintZones = spec.constraintZones.map((z) => {
    const m: JsonObject = { fromWaypoint: z.fromWaypoint, toWaypoint: z.toWaypoint };
    putIfFinite(m, "maxMetersPerSecond", z.maxMetersPerSecond);
    putIfFinite(m, "maxMetersPerSecondSquared", z.maxMetersPerSecondSquared);
    return m;
  });
  root.events = spec.events.map((e): JsonObject => {
    const m: JsonObject = eventByWaypoint(e) ? { name: e.name, atWaypoint: e.waypoint } : { name: e.name, atMeters: e.meters };
    if (eventChangesFootprint(e)) m.footprint = e.footprint;
    return m;
  });
  if (spec.startFootprint !== BUMPERS) root.startFootprint = spec.startFootprint;
  putIfFinite(root, "maxMetersPerSecond", spec.maxMetersPerSecond);
  putIfFinite(root, "maxMetersPerSecondSquared", spec.maxMetersPerSecondSquared);
  root.startMetersPerSecond = spec.startMetersPerSecond;
  root.endMetersPerSecond = spec.endMetersPerSecond;
  return root;
}

function putIfFinite(m: JsonObject, key: string, v: number): void {
  if (Number.isFinite(v)) m[key] = v;
}

/** Builds a spec from a parsed file. */
export function pathFromJson(root: JsonObject, blueFrame: BlueFrame = "BLUE_HALF_TURN"): PathSpec {
  const schema = num(root, "schema", Number.NaN);
  if (!(schema >= OLDEST_SCHEMA && schema <= SCHEMA && Number.isInteger(schema))) {
    throw new RangeError(
      Number.isNaN(schema)
        ? "not a path file: no schema"
        : `path file schema ${schema} (this code reads ${OLDEST_SCHEMA} to ${SCHEMA})`,
    );
  }
  const turn = turnOfSchema(schema, FRAME_2027_SCHEMA, DRAWN_FOR_RED_SCHEMA, blueFrame);
  const waypoints = list(root, "waypoints").map((o) => {
    const m = asObject(o, "waypoint");
    const tangent = turn.degrees(num(m, "tangentDegrees", Number.NaN));
    const heading = turn.degrees(num(m, "headingDegrees", Number.NaN));
    return makeWaypoint(
      turn.x(required(m, "x")),
      turn.y(required(m, "y")),
      Number.isNaN(tangent) ? Number.NaN : tangent * DEGREES,
      num(m, "tangentScale", 1.0),
      Number.isNaN(heading) ? Number.NaN : heading * DEGREES,
    );
  });
  const rotationTargets = list(root, "rotationTargets").map((o) => {
    const m = asObject(o, "rotation target");
    return makeRotationTarget(num(m, "waypoint", Number.NaN), num(m, "meters", Number.NaN), turn.degrees(required(m, "degrees")) * DEGREES);
  });
  const facePointZones = list(root, "facePointZones").map((o) => {
    const m = asObject(o, "face-point zone");
    return makeFacePointZone(
      required(m, "fromWaypoint"),
      required(m, "toWaypoint"),
      { x: turn.x(required(m, "x")), y: turn.y(required(m, "y")) },
      num(m, "blendMeters", DEFAULT_BLEND_METERS),
    );
  });
  const constraintZones = list(root, "constraintZones").map((o) => {
    const m = asObject(o, "constraint zone");
    return makeConstraintZone(
      required(m, "fromWaypoint"),
      required(m, "toWaypoint"),
      num(m, "maxMetersPerSecond", Infinity),
      num(m, "maxMetersPerSecondSquared", Infinity),
    );
  });
  const events = list(root, "events").map((o) => {
    const m = asObject(o, "event");
    if (typeof m.name !== "string") throw new RangeError("an event needs a 'name' string");
    return makePathEvent(m.name, num(m, "atWaypoint", Number.NaN), num(m, "atMeters", Number.NaN), str(m, "footprint"));
  });
  return makePathSpec({
    waypoints,
    rotationTargets,
    facePointZones,
    constraintZones,
    maxMetersPerSecond: num(root, "maxMetersPerSecond", Infinity),
    maxMetersPerSecondSquared: num(root, "maxMetersPerSecondSquared", Infinity),
    startMetersPerSecond: num(root, "startMetersPerSecond", 0.0),
    endMetersPerSecond: num(root, "endMetersPerSecond", 0.0),
    events,
    headingMode: headingModeOf(root, schema),
    startFootprint: str(root, "startFootprint") ?? BUMPERS,
  });
}

/** Where blue is from red: half a turn about the centre, or a mirror. */
export type BlueFrame = Exclude<FieldFrame, "RED">;

/** What reading an older file does to its places and directions. Port of PathFile.Turn. */
export interface Turn {
  readonly x: (v: number) => number;
  readonly y: (v: number) => number;
  /** In (-180, 180] if it turned. NaN (not set) stays NaN. */
  readonly degrees: (v: number) => number;
}

/** x and y change sign, or not: both is half a turn about the centre, one a reflection. */
export function turn(flipsX: boolean, flipsY: boolean): Turn {
  // (+ 0: a turned 0 is 0, not -0)
  const sign = (flips: boolean) => (v: number) => (flips ? -v + 0 : v);
  return {
    x: sign(flipsX),
    y: sign(flipsY),
    degrees: (v) => {
      if (!flipsX && !flipsY) return v;
      const t = flipsX && flipsY ? v + 180.0 : flipsX ? 180.0 - v : -v + 0;
      return t > 180.0 ? t - 360.0 : t <= -180.0 ? t + 360.0 : t;
    },
  };
}

/**
 * From a file's own frame to red's version of it in the WPILib 2027 frame. A file older than `frame2027` had +X towards
 * red, which is half a turn away; one older than `drawnForRed` was drawn for blue, which is `blueFrame` away. On a field
 * where blue is red turned half a turn the oldest files come out as they are.
 */
export function turnOfSchema(schema: number, frame2027: number, drawnForRed: number, blueFrame: BlueFrame): Turn {
  const oldFrame = schema < frame2027;
  const forBlue = schema < drawnForRed;
  return turn(oldFrame !== forBlue, oldFrame !== (forBlue && blueFrame === "BLUE_HALF_TURN"));
}

/** An optional string key. */
function str(m: JsonObject, key: string): string | undefined {
  const v = m[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new RangeError(`'${key}' must be a string`);
  return v;
}

/** Schema 3 says; older files faced the direction of travel when no heading was set. */
function headingModeOf(root: JsonObject, schema: number): HeadingMode {
  if (schema < 3) return "faceTravel";
  const v = root.headingMode;
  if (v === undefined || v === null) return "hold";
  if (v !== "hold" && v !== "faceTravel") throw new RangeError("unknown headingMode '" + String(v) + "' (hold or faceTravel)");
  return v;
}

/** Reads a robot config; every key is optional and defaults to DEFAULT_ROBOT. */
export function robotFromJson(m: JsonObject): RobotConfig {
  const d = DEFAULT_ROBOT;
  let motor: Motor = d.driveMotor;
  if (m.motor !== undefined && m.motor !== null) {
    const mm = asObject(m.motor, "motor");
    motor = {
      nominalVolts: num(mm, "nominalVolts", motor.nominalVolts),
      stallTorqueNewtonMeters: num(mm, "stallTorqueNewtonMeters", motor.stallTorqueNewtonMeters),
      stallCurrentAmps: num(mm, "stallCurrentAmps", motor.stallCurrentAmps),
      freeSpeedRadPerSec: num(mm, "freeSpeedRadPerSec", motor.freeSpeedRadPerSec),
    };
  }
  return checkRobot({
    massKg: num(m, "massKg", d.massKg),
    momentOfInertiaKgM2: num(m, "momentOfInertiaKgM2", d.momentOfInertiaKgM2),
    moduleRadiusMeters: num(m, "moduleRadiusMeters", d.moduleRadiusMeters),
    wheelRadiusMeters: num(m, "wheelRadiusMeters", d.wheelRadiusMeters),
    driveGearRatio: num(m, "driveGearRatio", d.driveGearRatio),
    driveMotor: motor,
    driveMotorCount: Math.trunc(num(m, "driveMotorCount", d.driveMotorCount)),
    statorCurrentLimitAmps: num(m, "statorCurrentLimitAmps", d.statorCurrentLimitAmps),
    frictionCoefficient: num(m, "frictionCoefficient", d.frictionCoefficient),
    maxWheelMetersPerSecond: num(m, "maxWheelMetersPerSecond", d.maxWheelMetersPerSecond),
    maxAngularRadPerSec: num(m, "maxAngularRadPerSec", d.maxAngularRadPerSec),
    maxAngularRadPerSecSquared: num(m, "maxAngularRadPerSecSquared", d.maxAngularRadPerSecSquared),
    centerOfMassHeightMeters: num(m, "centerOfMassHeightMeters", d.centerOfMassHeightMeters),
    tipDistanceMeters: num(m, "tipDistanceMeters", d.tipDistanceMeters),
    tractionShare: num(m, "tractionShare", d.tractionShare),
  });
}

/** A robot config's JSON tree; unset optional limits are left out. */
export function robotToJson(r: RobotConfig): JsonObject {
  const m: JsonObject = {
    massKg: r.massKg,
    momentOfInertiaKgM2: r.momentOfInertiaKgM2,
    moduleRadiusMeters: r.moduleRadiusMeters,
    wheelRadiusMeters: r.wheelRadiusMeters,
    driveGearRatio: r.driveGearRatio,
    driveMotorCount: r.driveMotorCount,
    statorCurrentLimitAmps: r.statorCurrentLimitAmps,
    frictionCoefficient: r.frictionCoefficient,
  };
  putIfFinite(m, "maxWheelMetersPerSecond", r.maxWheelMetersPerSecond);
  putIfFinite(m, "maxAngularRadPerSec", r.maxAngularRadPerSec);
  putIfFinite(m, "maxAngularRadPerSecSquared", r.maxAngularRadPerSecSquared);
  m.centerOfMassHeightMeters = r.centerOfMassHeightMeters;
  putIfFinite(m, "tipDistanceMeters", r.tipDistanceMeters);
  m.tractionShare = r.tractionShare;
  m.motor = {
    nominalVolts: r.driveMotor.nominalVolts,
    stallTorqueNewtonMeters: r.driveMotor.stallTorqueNewtonMeters,
    stallCurrentAmps: r.driveMotor.stallCurrentAmps,
    freeSpeedRadPerSec: r.driveMotor.freeSpeedRadPerSec,
  };
  return m;
}

// ------------------------------------------------------------------------------ helpers

export function asObject(o: JsonValue | undefined, what: string): JsonObject {
  if (o === null || o === undefined || typeof o !== "object" || Array.isArray(o)) {
    throw new RangeError(`${what} must be a JSON object`);
  }
  return o;
}

function list(m: JsonObject, key: string): JsonValue[] {
  const v = m[key];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new RangeError(`'${key}' must be a list`);
  return v;
}

function num(m: JsonObject, key: string, fallback: number): number {
  const v = m[key];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "number") throw new RangeError(`'${key}' must be a number`);
  return v;
}

function required(m: JsonObject, key: string): number {
  const v = num(m, key, Number.NaN);
  if (Number.isNaN(v)) throw new RangeError(`missing '${key}'`);
  return v;
}

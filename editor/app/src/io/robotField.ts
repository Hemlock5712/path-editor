// field.json and robot.json: parsing and writing, keeping keys the editor doesn't edit. No editor state
// here, so the headless tools (tools/optimise.mjs) can load it under Node.

import {
  extensionsFromJson,
  fixed5,
  FOLLOWER_FILE_KEY,
  followerOptionsFromRobotFile,
  robotFromJson,
  robotToJson,
  turnedMeters,
  writeJson,
  type JsonValue,
} from "../../../core/src/index.ts";
import {
  DEFAULT_FIELD,
  DEFAULT_ROBOT_SETTINGS,
  DEFAULT_SHARE,
  topSpeedMetersPerSecond,
  withTopSpeed,
  type FieldDoc,
  type Obstacle,
  type RobotSettings,
} from "../model/project.ts";

type JsonObject = { [key: string]: JsonValue };

// ------------------------------------------------------------------------------ field.json

/** The field.json schema in the WPILib 2027 frame: centre origin, +X towards the blue alliance wall. */
export const FIELD_SCHEMA = 2;

export function parseField(text: string): FieldDoc {
  const root = JSON.parse(text) as JsonObject;
  // a file without the schema is in the old frame (+X towards red): its obstacles go half a turn
  const old = !(typeof root.schema === "number" && root.schema >= FIELD_SCHEMA);
  const at = (v: number) => (old ? turnedMeters(v) : v);
  const field = (root.field ?? {}) as JsonObject;
  const obstacles = Array.isArray(root.obstacles) ? root.obstacles : [];
  return {
    lengthMeters: typeof field.length_m === "number" ? field.length_m : DEFAULT_FIELD.lengthMeters,
    widthMeters: typeof field.width_m === "number" ? field.width_m : DEFAULT_FIELD.widthMeters,
    obstacles: obstacles.map((o, i): Obstacle => {
      const m = o as JsonObject;
      const polygon = Array.isArray(m.polygon) ? m.polygon : [];
      return {
        name: typeof m.name === "string" ? m.name : `obstacle ${i + 1}`,
        polygon: polygon.map((p) => {
          const xy = p as number[];
          if (!Array.isArray(xy) || typeof xy[0] !== "number" || typeof xy[1] !== "number") {
            throw new RangeError("polygon points must be [x, y]");
          }
          return [at(xy[0]), at(xy[1])] as const;
        }),
      };
    }),
    extra: root,
    fieldExtra: field,
  };
}

/** The file text: unknown keys kept in their places, then field size and obstacles. */
export function writeField(doc: FieldDoc): string {
  const root: JsonObject = { schema: FIELD_SCHEMA, ...(doc.extra as JsonObject) };
  root.schema = FIELD_SCHEMA;
  root.field = { ...(doc.fieldExtra as JsonObject), length_m: doc.lengthMeters, width_m: doc.widthMeters };
  root.obstacles = doc.obstacles.map((o) => ({ name: o.name, polygon: o.polygon.map(([x, y]) => [x, y]) }));
  return writeJson(root, fixed5);
}

// ------------------------------------------------------------------------------ robot.json

const OPTIONAL_LIMITS = ["maxWheelMetersPerSecond", "maxAngularRadPerSec", "maxAngularRadPerSecSquared"];

export function parseRobot(text: string): RobotSettings {
  const root = JSON.parse(text) as JsonObject;
  const num = (key: string, fallback: number) => (typeof root[key] === "number" ? (root[key] as number) : fallback);
  const config = robotFromJson(root);
  const speedAt12VoltsMetersPerSecond = num("speedAt12VoltsMetersPerSecond", Number.NaN);
  const fileShare = num("topSpeedShare", Number.NaN);
  const robot: RobotSettings = {
    config,
    bumperLengthMeters: num("bumperLengthMeters", DEFAULT_ROBOT_SETTINGS.bumperLengthMeters),
    bumperWidthMeters: num("bumperWidthMeters", DEFAULT_ROBOT_SETTINGS.bumperWidthMeters),
    footprints: extensionsFromJson(root.footprints),
    topSpeedShare: fileShare,
    speedAt12VoltsMetersPerSecond,
    follower: followerOptionsFromRobotFile(root[FOLLOWER_FILE_KEY]),
    extra: root,
  };
  const cap = config.maxWheelMetersPerSecond;
  if (Number.isFinite(cap)) {
    // The robot reads the wheel-speed cap, so it is kept as the file has it: opening and saving must not change
    // it, whatever the share, the 12 V speed or the gearing say. The share is what the cap is of the top speed
    // (the file's own when it still gives this cap, else worked out from the cap; above 1 when the cap is past
    // the top speed). It only moves the cap when the share or what it is of is edited.
    const top = topSpeedMetersPerSecond(robot);
    const fileShareGivesCap = fileShare > 0 && Number((fileShare * top).toFixed(5)) === cap;
    return { ...robot, topSpeedShare: fileShareGivesCap ? fileShare : cap / top };
  }
  // No cap: a new or older file. It gets the share's cap (the file's share, else 90 %), as a new project does.
  return withTopSpeed({ ...robot, topSpeedShare: fileShare > 0 && fileShare <= 1 ? fileShare : DEFAULT_SHARE });
}

/** Keys robot.json's writer owns; any others are the team's, kept after them as they were. */
const OWN_KEYS = new Set([
  ...Object.keys(robotToJson(DEFAULT_ROBOT_SETTINGS.config)),
  ...OPTIONAL_LIMITS,
  "tipDistanceMeters",
  "bumperLengthMeters",
  "bumperWidthMeters",
  "footprints",
  "topSpeedShare",
  "speedAt12VoltsMetersPerSecond",
  FOLLOWER_FILE_KEY,
  "tractionRule", // the old second traction rule: there is only the one now
]);

/** Always in the same order (RobotConfig's, then the bumpers, footprints and the editor's keys, then the team's). */
export function writeRobot(robot: RobotSettings): string {
  const root: JsonObject = { ...robotToJson(robot.config) };
  root.bumperLengthMeters = robot.bumperLengthMeters;
  root.bumperWidthMeters = robot.bumperWidthMeters;
  // each side only when it reaches past the bumpers there, as Footprint.fromRobotFile reads them
  if (robot.footprints.length > 0) {
    root.footprints = robot.footprints.map((f) => {
      const m: JsonObject = { name: f.name };
      for (const key of ["frontMeters", "backMeters", "leftMeters", "rightMeters", "retractSeconds"] as const) if (f[key] > 0) m[key] = f[key];
      return m;
    });
  }
  // editor-only (the robot reads maxWheelMetersPerSecond): what the top speed share is of
  root.topSpeedShare = robot.topSpeedShare;
  if (Number.isFinite(robot.speedAt12VoltsMetersPerSecond)) root.speedAt12VoltsMetersPerSecond = robot.speedAt12VoltsMetersPerSecond;
  // the follower's settings, only the ones that are set (the rest are FollowerConfig's defaults on the robot)
  const follower = Object.entries(robot.follower).filter(([, v]) => typeof v === "number" && Number.isFinite(v));
  if (follower.length > 0) root[FOLLOWER_FILE_KEY] = Object.fromEntries(follower) as JsonObject;
  for (const [key, value] of Object.entries(robot.extra as JsonObject)) if (!OWN_KEYS.has(key)) root[key] = value;
  return writeJson(root, fixed5);
}

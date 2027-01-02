import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_ROBOT, eventAtMeters, readPath, writePath } from "../../core/src/index.ts";
import { MemoryFiles } from "../src/io/files.ts";
import { constantName, javaPath, namesFile } from "../src/io/javaEnum.ts";
import {
  FIELD_FILE,
  fromFiles,
  loadFrom,
  parseField,
  parseRobot,
  PATH_SUFFIX,
  PATHS_DIR,
  ROBOT_FILE,
  saveTo,
  SIDECAR_FILE,
  toFiles,
  writeField,
  writeRobot,
} from "../src/io/projectIo.ts";
import { crc32, zip } from "../src/io/zip.ts";
import { addNamedPoint, linkToPoint } from "../src/model/namedPoints.ts";
import { withRobotLimits, withSpec } from "../src/model/edits.ts";
import {
  DEFAULT_ROBOT_SETTINGS,
  emptyProject,
  hasOldPathLimits,
  makeEditorPath,
  starterSpec,
  topSpeedMetersPerSecond,
  withTopSpeed,
  type Project,
} from "../src/model/project.ts";
import { DEFAULT_VIEW } from "../src/state/editor.ts";

/** A new project with a short drawn path (a new one in the app starts empty). */
const starterProject = () => ({ ...emptyProject(), paths: [makeEditorPath("Path1", starterSpec(), 0)] });

const ROOT = join(import.meta.dirname, "..", "..", "..");
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), "utf8").replace(/\r\n/g, "\n");
const EXAMPLE = read("lib", "src", "test", "resources", "example.path.json");
const BENCH_FIELD = read("bench", "fields", "obstacles_v1.json");

function sampleProject(): Project {
  const base = starterProject();
  const auto = makeEditorPath("AutoRoute", readPath(EXAMPLE), 1);
  let project: Project = { ...base, paths: [base.paths[0]!, auto], field: parseField(BENCH_FIELD) };
  const [withPoint, point] = addNamedPoint(project, "Start", -5.2, -2.5);
  project = linkToPoint(withPoint, auto.id, 0, point.id);
  return { ...project, robot: { ...DEFAULT_ROBOT_SETTINGS, bumperLengthMeters: 0.9 } };
}

describe("project files", () => {
  it("writes each path with the core writer, byte for byte the Java format", () => {
    const files = toFiles(sampleProject(), DEFAULT_VIEW);
    expect(files.get(`${PATHS_DIR}/AutoRoute.path.json`)).toBe(EXAMPLE);
    expect(files.get(`${PATHS_DIR}/Path1.path.json`)).toBe(writePath(starterProject().paths[0]!.spec));
  });

  it("leaves out a path still being drawn (no end yet) until it has one", () => {
    const files = toFiles(emptyProject(), DEFAULT_VIEW);
    expect([...files.keys()].some((k) => k.endsWith(PATH_SUFFIX))).toBe(false);
    expect(JSON.parse(files.get(SIDECAR_FILE)!).paths).toEqual([]);
  });

  it("reads back what it writes, and writes it again identically", () => {
    const files = toFiles(sampleProject(), DEFAULT_VIEW);
    const loaded = fromFiles(files)!;
    expect(loaded.problems).toEqual([]);
    expect(loaded.project.paths.map((p) => p.name)).toEqual(["Path1", "AutoRoute"]);
    expect(loaded.project.paths[1]!.links[0]).toBe(loaded.project.namedPoints.at(-1)!.id);
    expect(loaded.project.robot.bumperLengthMeters).toBe(0.9);
    const again = toFiles(loaded.project, loaded.view, { hadField: loaded.hadField, hadRobot: loaded.hadRobot });
    expect([...again.keys()].sort()).toEqual([...files.keys()].sort());
    for (const [path, text] of files) expect(again.get(path), path).toBe(text);
  });

  it("always writes field.json (the robot plans around what the editor did), and robot.json once it exists or is edited", () => {
    const files = toFiles(starterProject(), DEFAULT_VIEW);
    // a new project's field is the 2026 field, obstacles and all, in the format the Java FieldMap reads
    const field = parseField(files.get(FIELD_FILE)!);
    expect(field.obstacles.map((o) => o.name)).toEqual(expect.arrayContaining(["blue hub", "red hub", "blue tower", "red tower"]));
    // WPILib 2027 frame: +X towards the blue alliance wall, so blue's hub is at x > 0
    expect(field.obstacles.find((o) => o.name === "blue hub")!.polygon).toEqual([
      [3.0481, -0.5969],
      [4.2419, -0.5969],
      [4.2419, 0.5969],
      [3.0481, 0.5969],
    ]);
    expect(JSON.parse(files.get(FIELD_FILE)!).schema).toBe(2);
    expect(files.has(ROBOT_FILE)).toBe(false);
    expect(files.has(SIDECAR_FILE)).toBe(true);
    expect(files.has(javaPath("frc.robot"))).toBe(true);
  });

  it("loads a project saved for blue with +X towards red as red's, which has the same numbers", () => {
    const old = new Map<string, string>([
      [
        `${PATHS_DIR}/Old.path.json`,
        '{ "schema": 3, "waypoints": [ { "x": -6, "y": -2, "headingDegrees": 0 }, { "x": -3, "y": -1, "headingDegrees": 90 } ] }',
      ],
      [FIELD_FILE, '{ "field": { "length_m": 16.54, "width_m": 8.07 }, "obstacles": [ { "name": "blue hub", "polygon": [[-4, -1], [-3, -1], [-3, 1]] } ] }'],
      [
        SIDECAR_FILE,
        '{ "schema": 1, "paths": [], "namedPoints": [ { "id": "p1", "name": "Depot", "x": -7.3, "y": 2.2, "heading": 0 } ], "settings": {}, "view": { "centerX": -2, "centerY": 1 } }',
      ],
    ]);
    const loaded = fromFiles(old)!;
    expect(loaded.problems).toEqual([]);
    const w = loaded.project.paths[0]!.spec.waypoints;
    expect(w.map((p) => [p.xMeters, p.yMeters])).toEqual([[-6, -2], [-3, -1]]);
    expect(w[0]!.headingRadians).toBe(0);
    expect(w[1]!.headingRadians).toBeCloseTo(Math.PI / 2, 12);
    expect(loaded.project.field.obstacles[0]!.polygon).toEqual([[4, 1], [3, 1], [3, -1]]);
    const depot = loaded.project.namedPoints[0]!;
    expect([depot.x, depot.y, depot.heading]).toEqual([-7.3, 2.2, 0]);
    expect([loaded.view.alliance, loaded.view.centerX, loaded.view.centerY]).toEqual(["red", -2, 1]);
    // saved again it is marked so, and loads the same
    const saved = toFiles(loaded.project, loaded.view, { hadField: true });
    expect(JSON.parse(saved.get(`${PATHS_DIR}/Old.path.json`)!).schema).toBe(5);
    expect(JSON.parse(saved.get(FIELD_FILE)!).schema).toBe(2);
    expect(JSON.parse(saved.get(SIDECAR_FILE)!).schema).toBe(3);
    const again = fromFiles(saved)!;
    expect(again.project.paths[0]!.spec.waypoints.map((p) => [p.xMeters, p.yMeters])).toEqual([[-6, -2], [-3, -1]]);
    expect(again.project.field.obstacles[0]!.polygon).toEqual([[4, 1], [3, 1], [3, -1]]);
    expect([again.project.namedPoints[0]!.x, again.project.namedPoints[0]!.y]).toEqual([-7.3, 2.2]);
  });

  it("loads a project drawn for blue as red's version of it, turned or mirrored as its field is", () => {
    const saved = (redFrame: string) =>
      fromFiles(new Map([
        [`${PATHS_DIR}/Out.path.json`, '{ "schema": 4, "waypoints": [ { "x": 6, "y": 2, "headingDegrees": 150 }, { "x": 3, "y": 1 } ] }'],
        [FIELD_FILE, '{ "schema": 2, "field": { "length_m": 16.54, "width_m": 8.07 }, "obstacles": [ { "name": "blue hub", "polygon": [[4, 1], [3, 1], [3, -1]] } ] }'],
        [
          SIDECAR_FILE,
          `{ "schema": 2, "paths": [], "namedPoints": [ { "id": "p1", "name": "Depot", "x": 7.3, "y": -2.2, "heading": 0.5 } ], "settings": { "redFrame": "${redFrame}" }, "view": { "alliance": "blue", "centerX": 2, "centerY": 1 } }`,
        ],
      ]))!;
    const seen = ({ project, view }: ReturnType<typeof saved>) => {
      const [w, p] = [project.paths[0]!.spec.waypoints[0]!, project.namedPoints[0]!];
      return [w.xMeters, w.yMeters, Math.round((w.headingRadians * 180) / Math.PI), p.x, p.y, Number(p.heading!.toFixed(4)), view.alliance, view.centerX, view.centerY, project.settings.blueFrame];
    };
    const turned = saved("RED_HALF_TURN");
    expect(seen(turned)).toEqual([-6, -2, -30, -7.3, 2.2, -2.6416, "red", -2, -1, "BLUE_HALF_TURN"]);
    const mirrored = saved("RED_MIRROR");
    expect(seen(mirrored)).toEqual([-6, 2, 30, -7.3, -2.2, 2.6416, "red", -2, 1, "BLUE_MIRROR"]);
    // the field itself is the same field
    expect(mirrored.project.field.obstacles[0]!.polygon).toEqual([[4, 1], [3, 1], [3, -1]]);
    for (const p of [turned, mirrored]) {
      const text = toFiles(p.project, p.view, { hadField: true });
      expect(text.get(SIDECAR_FILE)).not.toContain("redFrame");
      expect(seen(fromFiles(text)!)).toEqual(seen(p));
    }
  });

  it("keeps pins and the drawing view settings in the sidecar", () => {
    const project = sampleProject();
    const auto = project.paths[1]!;
    const pinned = { ...project, paths: [project.paths[0]!, { ...auto, pinned: auto.pinned.map((_, i) => i === 1), shaped: auto.shaped.map((_, i) => i === 0) }] };
    const loaded = fromFiles(toFiles(pinned, { ...DEFAULT_VIEW, gridSnap: true }))!;
    expect(loaded.project.paths[1]!.pinned).toEqual(auto.pinned.map((_, i) => i === 1));
    expect(loaded.project.paths[1]!.shaped).toEqual(auto.shaped.map((_, i) => i === 0));
    expect(loaded.project.paths[0]!.pinned.every((p) => !p)).toBe(true);
    expect(loaded.view.gridSnap).toBe(true);
  });

  it("new paths plan to the robot's limits; the defaults save blank and read back blank", () => {
    const project = starterProject();
    expect(project.paths[0]!.spec.maxMetersPerSecond).toBe(Infinity);
    expect(project.paths[0]!.spec.maxMetersPerSecondSquared).toBe(Infinity);
    const files = toFiles(project, DEFAULT_VIEW);
    expect(files.get(`${PATHS_DIR}/Path1${PATH_SUFFIX}`)).not.toContain("maxMetersPerSecond");
    const loaded = fromFiles(files)!.project.settings.pathDefaults;
    expect(loaded.maxMetersPerSecond).toBe(Infinity);
    expect(loaded.maxMetersPerSecondSquared).toBe(Infinity);
  });

  it("clears the old fixed 4 m/s and 6 m/s² from the defaults and the paths that still have them, and keeps chosen ones", () => {
    const base = sampleProject();
    const old = { maxMetersPerSecond: 4, maxMetersPerSecondSquared: 6 };
    const project: Project = {
      ...base,
      paths: [withSpec(base.paths[0]!, old), withSpec(base.paths[1]!, { maxMetersPerSecond: 3, maxMetersPerSecondSquared: 6 })],
      settings: { ...base.settings, pathDefaults: { ...base.settings.pathDefaults, ...old } },
    };
    expect(hasOldPathLimits(project.settings.pathDefaults)).toBe(true);
    const fixed = withRobotLimits(project);
    expect(fixed.paths[0]!.spec.maxMetersPerSecondSquared).toBe(Infinity);
    expect(fixed.paths[0]!.spec.maxMetersPerSecond).toBe(Infinity);
    expect(fixed.paths[1]!.spec.maxMetersPerSecond).toBe(3);
    expect(fixed.paths[1]!.spec.maxMetersPerSecondSquared).toBe(6);
    expect(hasOldPathLimits(fixed.settings.pathDefaults)).toBe(false);
  });

  it("keeps the tab order from the sidecar and adds new files after", () => {
    const files = toFiles(sampleProject(), DEFAULT_VIEW);
    files.set(`${PATHS_DIR}/Aaa.path.json`, writePath(starterProject().paths[0]!.spec));
    expect(fromFiles(files)!.project.paths.map((p) => p.name)).toEqual(["Path1", "AutoRoute", "Aaa"]);
  });

  it("skips a bad path file and says why", () => {
    const files = toFiles(sampleProject(), DEFAULT_VIEW);
    files.set(`${PATHS_DIR}/Broken.path.json`, '{ "schema": 7 }');
    const loaded = fromFiles(files)!;
    expect(loaded.project.paths).toHaveLength(2);
    expect(loaded.problems[0]).toMatch(/Broken\.path\.json: path file schema 7/);
  });

  it("reads schema 1 files", () => {
    const v1 = read("lib", "src", "test", "resources", "example.v1.path.json");
    const loaded = fromFiles(new Map([[`${PATHS_DIR}/Old.path.json`, v1]]))!;
    expect(loaded.project.paths[0]!.spec.events).toEqual([]);
  });
});

describe("field.json", () => {
  it("reads the format the Java FieldMap reads, and keeps keys it doesn't edit", () => {
    const field = parseField(BENCH_FIELD);
    expect(field.lengthMeters).toBe(16.54);
    expect(field.obstacles.length).toBeGreaterThan(3);
    const text = writeField(field);
    const tree = JSON.parse(text);
    expect(Object.keys(tree)).toEqual(Object.keys(JSON.parse(BENCH_FIELD)));
    expect(tree.schema).toBe(2);
    expect(tree.route).toEqual(JSON.parse(BENCH_FIELD).route);
    expect(tree.field.origin).toBe("centre");
    expect(tree.obstacles[0].polygon[0]).toEqual(field.obstacles[0]!.polygon[0]);
    expect(writeField(parseField(text))).toBe(text);
  });
});

describe("robot.json", () => {
  it("round-trips RobotConfig plus bumpers and keeps unknown keys", () => {
    const text = '{ "massKg": 52, "maxAngularRadPerSec": 9, "teamNote": "comp bot", "bumperWidthMeters": 0.8 }';
    const robot = parseRobot(text);
    expect(robot.config.massKg).toBe(52);
    expect(robot.config.maxAngularRadPerSec).toBe(9);
    expect(robot.bumperWidthMeters).toBe(0.8);
    expect(robot.bumperLengthMeters).toBe(0.85);
    const cleared = { ...robot, config: { ...robot.config, maxAngularRadPerSec: Infinity } };
    const out = JSON.parse(writeRobot(cleared));
    expect(out.teamNote).toBe("comp bot");
    expect(out.maxAngularRadPerSec).toBeUndefined();
    expect(out.motor.stallTorqueNewtonMeters).toBe(DEFAULT_ROBOT.driveMotor.stallTorqueNewtonMeters);
    expect(writeRobot(parseRobot(writeRobot(cleared)))).toBe(writeRobot(cleared));
  });

  // A file written by hand, as a team does from Tuner X: the wheel cap is kSpeedAt12Volts (4.54 m/s), a little
  // above what the motor model gives (605.8 rad/s / 7.3636 x 0.05504 m = 4.528), and there is no 12 V speed or
  // share. Opening and saving it must not change what the robot reads.
  const HAND_WRITTEN = JSON.stringify({
    massKg: 60, wheelRadiusMeters: 0.05504, driveGearRatio: 7.3636, maxWheelMetersPerSecond: 4.54,
    motor: { nominalVolts: 12, stallTorqueNewtonMeters: 9.362, stallCurrentAmps: 476.1, freeSpeedRadPerSec: 605.8 },
    onTheFlyMaxMetersPerSecond: 4, onTheFlyMaxMetersPerSecondSquared: 9, follower: { easeInPerSecond: 8 },
  });

  it("keeps a hand-written wheel cap above the motor model's top speed, as a share past 100 %", () => {
    const robot = parseRobot(HAND_WRITTEN);
    expect(robot.config.maxWheelMetersPerSecond).toBe(4.54);
    expect(robot.speedAt12VoltsMetersPerSecond).toBeNaN(); // not guessed from the cap
    expect(robot.topSpeedShare * topSpeedMetersPerSecond(robot)).toBeCloseTo(4.54, 12);
    const saved = JSON.parse(writeRobot(robot));
    expect(saved.maxWheelMetersPerSecond).toBe(4.54);
    expect(saved.speedAt12VoltsMetersPerSecond).toBeUndefined();
    expect(writeRobot(parseRobot(writeRobot(robot)))).toBe(writeRobot(robot));
    // an edit that isn't to the speed keeps the cap too (the settings page runs every edit through withTopSpeed)
    expect(withTopSpeed({ ...robot, config: { ...robot.config, massKg: 61 } }).config.maxWheelMetersPerSecond).toBe(4.54);
    // an edit to the share or to what it is of does move it
    expect(withTopSpeed({ ...robot, topSpeedShare: 0.9 }).config.maxWheelMetersPerSecond).toBeCloseTo(0.9 * 4.52812, 4);
    expect(withTopSpeed({ ...robot, speedAt12VoltsMetersPerSecond: 4.4 }).config.maxWheelMetersPerSecond).toBeCloseTo(4.4 * (4.54 / 4.52812), 4);
  });

  // Opening and saving without an edit must not change anything the robot reads (RobotFile.fromJson). Every
  // file here is one a team could have: by hand, from an older editor, or edited by hand after the editor.
  const ROBOT_READS = [
    "massKg", "momentOfInertiaKgM2", "moduleRadiusMeters", "wheelRadiusMeters", "driveGearRatio", "driveMotorCount",
    "statorCurrentLimitAmps", "frictionCoefficient", "maxWheelMetersPerSecond", "maxAngularRadPerSec",
    "maxAngularRadPerSecSquared", "centerOfMassHeightMeters", "tipDistanceMeters", "tractionShare", "motor",
  ];
  const BASE = JSON.parse(HAND_WRITTEN) as Record<string, unknown>;
  const ROUND_TRIPS: [string, Record<string, unknown>][] = [
    ["cap above the model's top", {}],
    ["a typo'd cap far above it", { maxWheelMetersPerSecond: 6 }],
    ["cap equal to the model's top", { maxWheelMetersPerSecond: 4.52812 }],
    // (files hold 5 decimals, as Json.java writes them: a 6th is rounded away on the first save)
    ["cap a hair under the model's top", { maxWheelMetersPerSecond: 4.52811 }],
    ["cap a hair over the model's top", { maxWheelMetersPerSecond: 4.52813 }],
    ["cap below it", { maxWheelMetersPerSecond: 3.5 }],
    ["cap under 5 % of it", { maxWheelMetersPerSecond: 0.1 }],
    ["cap with a share that no longer gives it (cap edited by hand)", { topSpeedShare: 0.9, maxWheelMetersPerSecond: 4 }],
    ["gearing edited by hand after the editor saved", { topSpeedShare: 0.9, maxWheelMetersPerSecond: 4.07531, driveGearRatio: 6.75 }],
    ["share past the top speed", { topSpeedShare: 0.8, maxWheelMetersPerSecond: 4.54 }],
    ["share of 0", { topSpeedShare: 0 }],
    ["12 V speed, cap above it, no share", { speedAt12VoltsMetersPerSecond: 4.2 }],
    ["12 V speed, cap below it, no share", { speedAt12VoltsMetersPerSecond: 4.2, maxWheelMetersPerSecond: 3.5 }],
    ["12 V speed and share that give the cap", { speedAt12VoltsMetersPerSecond: 4.2, topSpeedShare: 0.9, maxWheelMetersPerSecond: 3.78 }],
    ["12 V speed of 0", { speedAt12VoltsMetersPerSecond: 0 }],
    ["no motor", { motor: undefined }],
    ["no gearing or wheel", { driveGearRatio: undefined, wheelRadiusMeters: undefined }],
  ];
  it.each(ROUND_TRIPS)("opening and saving keeps what the robot reads: %s", (_, change) => {
    const file = JSON.parse(JSON.stringify({ ...BASE, ...change })) as Record<string, unknown>;
    const once = writeRobot(parseRobot(JSON.stringify(file)));
    expect(writeRobot(parseRobot(once))).toBe(once);
    const saved = JSON.parse(once) as Record<string, unknown>;
    for (const key of ROBOT_READS) if (key in file) expect([key, saved[key]]).toEqual([key, file[key]]);
  });

  it("gives a file without a wheel cap the share's cap, as a new project has (the one value a first save adds)", () => {
    const top = topSpeedMetersPerSecond(parseRobot("{}"));
    const capOf = (file: object) => JSON.parse(writeRobot(parseRobot(JSON.stringify(file)))).maxWheelMetersPerSecond as number;
    expect(capOf({})).toBeCloseTo(0.9 * top, 4);
    expect(capOf({ topSpeedShare: 0.8 })).toBeCloseTo(0.8 * top, 4);
    expect(capOf({ topSpeedShare: 0.8, speedAt12VoltsMetersPerSecond: 4 })).toBeCloseTo(3.2, 5);
    // a share the slider can't give is the default's
    expect(capOf({ topSpeedShare: 0 })).toBeCloseTo(0.9 * top, 4);
    expect(capOf({ topSpeedShare: 1.5 })).toBeCloseTo(0.9 * top, 4);
  });

  it("keeps the on-the-fly limits it has no field for, after an edit too", () => {
    const robot = parseRobot(HAND_WRITTEN);
    const edited = JSON.parse(writeRobot({ ...robot, config: { ...robot.config, massKg: 61 } }));
    expect(edited.massKg).toBe(61);
    expect(edited.onTheFlyMaxMetersPerSecond).toBe(4);
    expect(edited.onTheFlyMaxMetersPerSecondSquared).toBe(9);
    expect(edited.follower).toEqual({ easeInPerSecond: 8 });
  });

  it("still keeps a lower wheel cap as its share of the motor model's top speed", () => {
    const robot = parseRobot(HAND_WRITTEN.replace('"maxWheelMetersPerSecond":4.54', '"maxWheelMetersPerSecond":3.5'));
    expect(robot.speedAt12VoltsMetersPerSecond).toBeNaN();
    expect(robot.config.maxWheelMetersPerSecond).toBe(3.5);
    expect(JSON.parse(writeRobot(robot)).speedAt12VoltsMetersPerSecond).toBeUndefined();
  });
});

describe("saving to a folder", () => {
  it("writes changed files only and removes the files of deleted or renamed paths", async () => {
    const files = new MemoryFiles("robot");
    const project = sampleProject();
    const first = await saveTo(files, project, DEFAULT_VIEW);
    expect(first.written).toContain(`${PATHS_DIR}/AutoRoute.path.json`);
    const loaded = (await loadFrom(files))!;
    const second = await saveTo(files, loaded.project, loaded.view, { hadField: true, hadRobot: true });
    expect(second.written).toEqual([]);

    const renamed = { ...loaded.project, paths: [loaded.project.paths[0]!, { ...loaded.project.paths[1]!, name: "Renamed" }] };
    const known = [`${PATHS_DIR}/Path1.path.json`, `${PATHS_DIR}/AutoRoute.path.json`];
    const third = await saveTo(files, renamed, loaded.view, { hadField: true, hadRobot: true, knownPathFiles: known });
    expect(third.removed).toEqual([`${PATHS_DIR}/AutoRoute.path.json`]);
    expect(await files.list(PATHS_DIR)).toContain("Renamed.path.json");
    expect(await files.read(`${PATHS_DIR}/AutoRoute.path.json`)).toBeNull();
    expect(await files.read(javaPath("frc.robot"))).toContain('RENAMED("Renamed")');
  });

  it("with its only path's points deleted, the project opens empty and keeps its field, robot and points", async () => {
    const files = new MemoryFiles("robot");
    const project = sampleProject();
    await saveTo(files, project, DEFAULT_VIEW);
    const undrawn = { ...project, paths: [{ ...project.paths[1]!, spec: { ...project.paths[1]!.spec, waypoints: [] } }] };
    const known = project.paths.map((p) => `${PATHS_DIR}/${p.name}${PATH_SUFFIX}`);
    expect((await saveTo(files, undrawn, DEFAULT_VIEW, { hadRobot: true, knownPathFiles: known })).removed).toEqual(known);
    const loaded = (await loadFrom(files))!;
    expect(loaded.project.paths.map((p) => p.spec.waypoints)).toEqual([[]]);
    expect(loaded.project.namedPoints.map((p) => p.name)).toEqual(project.namedPoints.map((p) => p.name));
    expect(loaded.project.robot.bumperLengthMeters).toBe(0.9);
    expect((await saveTo(files, loaded.project, loaded.view, { hadField: true, hadRobot: true })).written).toEqual([]);
    expect(await loadFrom(new MemoryFiles("empty"))).toBeNull();
  });

  it("an event added in the editor survives the round trip", async () => {
    const files = new MemoryFiles("robot");
    const project = starterProject();
    const path = project.paths[0]!;
    const withEvent = { ...project, paths: [{ ...path, spec: { ...path.spec, events: [eventAtMeters("intakeDown", 1.23457)] } }] };
    await saveTo(files, withEvent, DEFAULT_VIEW);
    const text = (await files.read(`${PATHS_DIR}/Path1.path.json`))!;
    expect(text).toContain('{ "name": "intakeDown", "atMeters": 1.23457 }');
    const loaded = (await loadFrom(files))!;
    expect(loaded.project.paths[0]!.spec.events).toEqual([eventAtMeters("intakeDown", 1.23457)]);
  });
});

describe("the generated names (PathEditorNames)", () => {
  it("makes Java constants from names", () => {
    expect(constantName("ToReef")).toBe("TO_REEF");
    expect(constantName("intake-2")).toBe("INTAKE_2");
    expect(constantName("HTTPLink")).toBe("HTTP_LINK");
    expect(constantName("leftL4Score")).toBe("LEFT_L4_SCORE");
    expect(constantName("Score L (mirror)")).toBe("SCORE_L_MIRROR");
    expect(constantName("2nd")).toBe("N_2ND");
    expect(javaPath("frc.robot.auto")).toBe("src/main/java/frc/robot/auto/PathEditorNames.java");
  });

  it("writes one class of three sorted enums, each constant carrying its exact name, clashes numbered", () => {
    const java = namesFile("frc.robot", { paths: ["b-path", "A", "b_path"], events: ["shoot", "intakeDown", "shoot"], points: ['Score "L"'] });
    expect(java).toContain("package frc.robot;");
    expect(java).toContain("public final class PathEditorNames {");
    expect(java).toContain('  public enum Paths implements PathId {\n    A("A"),\n    B_PATH("b-path"),\n    B_PATH_2("b_path");');
    expect(java).toContain('  public enum Events implements EventId {\n    INTAKE_DOWN("intakeDown"),\n    SHOOT("shoot");');
    expect(java).toContain('    SCORE_L("Score \\"L\\"");');
    expect(java).toContain("public String pointName()");
    expect(namesFile("frc.robot", { paths: [], events: [], points: [] })).toContain("public enum Events implements EventId {\n;");
  });

  it("have the footprints as strings, the bumpers too, only where the robot has some", () => {
    const names = { paths: [], events: [], points: [] };
    expect(namesFile("frc.robot", { ...names, footprints: ["intakeOut"] })).toContain(
      '    public static final String BUMPERS = "bumpers";\n    public static final String INTAKE_OUT = "intakeOut";\n  }\n}\n',
    );
    expect(namesFile("frc.robot", { ...names, footprints: [] })).toBe(namesFile("frc.robot", names));
    expect(namesFile("frc.robot", names)).not.toContain("Footprints");
  });

  it("are written on save, from every path's events and the named points, and the old PathName.java goes", async () => {
    const files = new MemoryFiles("robot");
    await files.write("src/main/java/frc/robot/PathName.java", "// Generated by the 5712 path editor from src/main/deploy/paths. Don't edit.\n");
    await files.write("src/main/java/frc/robot/Robot.java", "class Robot {}\n");
    const project = starterProject();
    const path = project.paths[0]!;
    const robot = { ...project.robot, footprints: [{ name: "armUp", frontMeters: 0.2, backMeters: 0, leftMeters: 0, rightMeters: 0, retractSeconds: 0 }] };
    const [withPoint] = addNamedPoint({ ...project, robot, paths: [{ ...path, spec: { ...path.spec, events: [eventAtMeters("intakeDown", 1)] } }] }, "Score L", 1, 2);
    const r = await saveTo(files, withPoint, DEFAULT_VIEW);
    expect(r.removed).toEqual(["src/main/java/frc/robot/PathName.java"]);
    const java = (await files.read(javaPath("frc.robot")))!;
    expect(java).toContain('PATH1("Path1")');
    expect(java).toContain('INTAKE_DOWN("intakeDown")');
    expect(java).toContain('SCORE_L("Score L")');
    expect(java).toContain('ARM_UP = "armUp"');
    expect(await files.read("src/main/java/frc/robot/Robot.java")).toBe("class Robot {}\n");
  });
});

describe("zip", () => {
  it("computes the standard CRC-32 and writes a readable archive", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const bytes = zip(new Map([["a/b.txt", "hello"]]));
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(bytes.length - 22, true)).toBe(0x06054b50);
    expect(new TextDecoder().decode(bytes.slice(30 + 7, 30 + 12))).toBe("hello");
  });
});

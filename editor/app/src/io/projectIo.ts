// A project on disk, in a robot project folder:
//
//   src/main/deploy/paths/<name>.path.json   one per path, written by the core's writePath
//   src/main/deploy/paths/<name>.auto.json   one per auto (autoFile.ts)
//   src/main/deploy/paths/field.json         obstacles, in the format the Java FieldMap reads
//   src/main/deploy/paths/robot.json         RobotConfig (RobotFile) plus the bumper size
//   src/main/deploy/paths/.pathproject.json  editor-only: tab order, colours, named points, links, pins, view,
//                                            and how long each command takes in an auto's preview
//   src/main/java/<package>/PathEditorNames.java    the generated names (paths, autos, events, named points)
//
// toFiles/fromFiles are pure (text in, text out); loadFrom/saveTo move them through ProjectFiles.

import {
  exact,
  readPath,
  turnOfSchema,
  wrap,
  writeJson,
  writePath,
  type BlueFrame,
  type JsonValue,
  type Turn,
} from "../../../core/src/index.ts";
import {
  DEFAULT_FIELD,
  DEFAULT_ROBOT_SETTINGS,
  DEFAULT_SETTINGS,
  emptyProject,
  eventNames,
  isDrawn,
  makeEditorPath,
  type NamedPoint,
  type Project,
  type ProjectSettings,
} from "../model/project.ts";
import { makeAuto, type Auto, type AutoStep } from "../model/autos.ts";
import type { Transform } from "../model/mirror.ts";
import { DEFAULT_VIEW, type ViewState } from "../state/editor.ts";
import type { ProjectFiles } from "./files.ts";
import { readAuto, writeAuto, type FileStep } from "./autoFile.ts";
import { isValidPackage, javaPath, LEGACY_ENUM, namesFile } from "./javaEnum.ts";
import { parseField, parseRobot, writeField, writeRobot } from "./robotField.ts";

export { parseField, parseRobot, writeField, writeRobot };

export const PATHS_DIR = "src/main/deploy/paths";
export const PATH_SUFFIX = ".path.json";
export const AUTO_SUFFIX = ".auto.json";
export const FIELD_FILE = `${PATHS_DIR}/field.json`;
export const ROBOT_FILE = `${PATHS_DIR}/robot.json`;
export const SIDECAR_FILE = `${PATHS_DIR}/.pathproject.json`;
/**
 * Schema 3 is for red. Schema 2 was for blue, and schema 1 for blue with +X towards red: their points and view become
 * red's version, as the paths do.
 */
export const SIDECAR_SCHEMA = 3;
const FRAME_2027_SIDECAR = 2;

type JsonObject = { [key: string]: JsonValue };

export interface LoadedProject {
  readonly project: Project;
  readonly view: ViewState;
  /** Files that couldn't be read, with why. The rest of the project still loads. */
  readonly problems: readonly string[];
  /** Whether field.json and robot.json were there (saving only writes them if so, or if edited). */
  readonly hadField: boolean;
  readonly hadRobot: boolean;
}

/** The sim preview's drivetrain from the sidecar, each value checked (older files had none). */
const finiteOrNull = (v: number) => (Number.isFinite(v) ? v : null);

/** The saved path defaults; a limit saved blank (null: JSON has no Infinity) is the robot's own. */
function pathDefaultsOf(stored: unknown): ProjectSettings["pathDefaults"] {
  const saved = stored as Partial<Record<string, unknown>> | undefined;
  const d = DEFAULT_SETTINGS.pathDefaults;
  const limit = (v: unknown) => (typeof v === "number" && v > 0 ? v : Infinity);
  return {
    maxMetersPerSecond: limit(saved?.maxMetersPerSecond),
    maxMetersPerSecondSquared: limit(saved?.maxMetersPerSecondSquared),
    headingMode: saved?.headingMode === "hold" || saved?.headingMode === "faceTravel" ? saved.headingMode : d.headingMode,
  };
}

function simPreviewOf(stored: unknown): ProjectSettings["simPreview"] {
  const saved = stored as Partial<Record<string, unknown>> | undefined;
  const d = DEFAULT_SETTINGS.simPreview;
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback);
  return {
    latencyMs: num(saved?.latencyMs, d.latencyMs),
    lagMs: num(saved?.lagMs, d.lagMs),
    gripMu: typeof saved?.gripMu === "number" && saved.gripMu > 0 ? saved.gripMu : null,
  };
}

function commandSecondsOf(stored: unknown): ProjectSettings["commandSeconds"] {
  return Object.fromEntries(Object.entries((stored ?? {}) as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === "number" && e[1] >= 0));
}

// ------------------------------------------------------------------------------ sidecar

interface Sidecar {
  readonly schema: number;
  readonly paths: readonly {
    readonly name: string;
    readonly colour?: string;
    readonly links?: readonly (string | null)[];
    readonly pinned?: readonly boolean[];
    readonly shaped?: readonly boolean[];
    /** A linked copy: the source path's name and the transform. */
    readonly mirrorOf?: { readonly name: string; readonly transform: Transform } | null;
  }[];
  readonly namedPoints: readonly NamedPoint[];
  readonly settings: Partial<ProjectSettings>;
  readonly view: Partial<ViewState>;
}

export function writeSidecar(project: Project, view: ViewState): string {
  const root: JsonObject = {
    schema: SIDECAR_SCHEMA,
    paths: project.paths.filter((p) => isDrawn(p.spec)).map((p) => {
      const meta: JsonObject = { name: p.name, colour: p.colour, links: [...p.links], pinned: [...p.pinned], shaped: [...p.shaped] };
      const source = p.mirrorOf ? project.paths.find((q) => q.id === p.mirrorOf!.id) : undefined;
      if (source) meta.mirrorOf = { name: source.name, transform: p.mirrorOf!.transform };
      return meta;
    }),
    namedPoints: project.namedPoints.map((p) => {
      const meta: JsonObject = { id: p.id, name: p.name, x: p.x, y: p.y };
      if (p.heading !== undefined && !Number.isNaN(p.heading)) meta.heading = p.heading;
      if (p.kind) meta.kind = p.kind;
      if (p.twin) meta.twin = { id: p.twin.id, transform: p.twin.transform };
      return meta;
    }),
    settings: {
      blueFrame: project.settings.blueFrame,
      javaPackage: project.settings.javaPackage,
      pathDefaults: {
        ...project.settings.pathDefaults,
        // blank (the robot's own limit) is null: JSON has no Infinity
        maxMetersPerSecond: finiteOrNull(project.settings.pathDefaults.maxMetersPerSecond),
        maxMetersPerSecondSquared: finiteOrNull(project.settings.pathDefaults.maxMetersPerSecondSquared),
      },
      simPreview: { latencyMs: project.settings.simPreview.latencyMs, lagMs: project.settings.simPreview.lagMs, gripMu: project.settings.simPreview.gripMu },
      // left out with none, as in a project from before autos
      ...(Object.keys(project.settings.commandSeconds).length > 0 ? { commandSeconds: { ...project.settings.commandSeconds } } : {}),
    },
    view: {
      alliance: view.alliance,
      zoom: view.zoom,
      centerX: view.centerX,
      centerY: view.centerY,
      footprintSpacing: view.footprintSpacing,
      gridSnap: view.gridSnap,
    },
  };
  return writeJson(root, exact);
}

/** A heading in radians through `turn`; one that stays put keeps its digits. */
function turnedHeading(turn: Turn, radians: number): number {
  const [from, to] = [(radians * 180) / Math.PI, turn.degrees((radians * 180) / Math.PI)];
  return from === to ? radians : wrap((to * Math.PI) / 180);
}

function parseSidecar(text: string): Sidecar {
  const root = JSON.parse(text) as Partial<Sidecar>;
  if (root.schema !== SIDECAR_SCHEMA && root.schema !== 2 && root.schema !== 1) throw new RangeError(`sidecar schema ${String(root.schema)}`);
  const { redFrame, ...settings } = (root.settings ?? {}) as Partial<ProjectSettings> & { readonly redFrame?: unknown };
  const forBlue = root.schema < SIDECAR_SCHEMA;
  // it was called redFrame while paths were drawn for blue
  const mirrored = forBlue ? redFrame === "RED_MIRROR" : settings.blueFrame === "BLUE_MIRROR";
  const blueFrame: BlueFrame = mirrored ? "BLUE_MIRROR" : "BLUE_HALF_TURN";
  const turn = turnOfSchema(root.schema, FRAME_2027_SIDECAR, SIDECAR_SCHEMA, blueFrame);
  const namedPoints: readonly NamedPoint[] = Array.isArray(root.namedPoints) ? root.namedPoints : [];
  const view = root.view ?? {};
  return {
    schema: SIDECAR_SCHEMA,
    paths: Array.isArray(root.paths) ? root.paths : [],
    namedPoints: forBlue
      ? namedPoints.map((p) => ({
          ...p,
          x: turn.x(p.x),
          y: turn.y(p.y),
          ...(typeof p.heading === "number" ? { heading: turnedHeading(turn, p.heading) } : {}),
        }))
      : namedPoints,
    settings: { ...settings, blueFrame },
    // the view that showed the paths as drawn still does
    view: forBlue
      ? {
          ...view,
          alliance: view.alliance === "red" ? "blue" : "red",
          ...(typeof view.centerX === "number" ? { centerX: turn.x(view.centerX) } : {}),
          ...(typeof view.centerY === "number" ? { centerY: turn.y(view.centerY) } : {}),
        }
      : view,
  };
}

// ------------------------------------------------------------------------------ whole project

/** What to write for a project: relative path → text. A Rust project (`rust`) gets no generated Java. */
export function toFiles(
  project: Project,
  view: ViewState,
  options: { hadField?: boolean; hadRobot?: boolean; rust?: boolean } = {},
): Map<string, string> {
  const out = new Map<string, string>();
  // a path still being drawn (no end yet) isn't a path file until it has one
  const paths = project.paths.filter((p) => isDrawn(p.spec));
  for (const p of paths) out.set(`${PATHS_DIR}/${p.name}${PATH_SUFFIX}`, writePath(p.spec));
  for (const a of project.autos) {
    const steps = a.steps.flatMap((s): FileStep[] => (s.kind === "command" ? [{ command: s.name }] : paths.filter((p) => p.id === s.id).map((p) => ({ path: p.name }))));
    out.set(`${PATHS_DIR}/${a.name}${AUTO_SUFFIX}`, writeAuto({ steps, resetPose: a.resetPose }));
  }
  // always: the robot's FieldMap must load the obstacles the editor planned around (the 2026 field's by
  // default; a project's own field.json stays as it is)
  out.set(FIELD_FILE, writeField(project.field));
  if (options.hadRobot || project.robot !== DEFAULT_ROBOT_SETTINGS) out.set(ROBOT_FILE, writeRobot(project.robot));
  out.set(SIDECAR_FILE, writeSidecar(project, view));
  const pkg = project.settings.javaPackage;
  if (!options.rust && pkg !== "" && isValidPackage(pkg)) {
    out.set(
      javaPath(pkg),
      namesFile(pkg, {
        paths: paths.map((p) => p.name),
        autos: project.autos.map((a) => a.name),
        events: eventNames({ paths, autos: project.autos }),
        points: project.namedPoints.map((p) => p.name),
        footprints: project.robot.footprints.map((f) => f.name),
      }),
    );
  }
  return out;
}

/**
 * Builds a project from file texts (relative path → text). With no path that reads it has an empty one to draw,
 * beside the field, robot and named points saved there. Null if there is nothing of the editor's.
 */
export function fromFiles(files: ReadonlyMap<string, string>): LoadedProject | null {
  const problems: string[] = [];
  const pathTexts = [...files.entries()]
    .filter(([p]) => p.startsWith(`${PATHS_DIR}/`) && p.endsWith(PATH_SUFFIX) && !p.slice(PATHS_DIR.length + 1).includes("/"))
    .map(([p, text]) => ({ name: p.slice(PATHS_DIR.length + 1, -PATH_SUFFIX.length), text }))
    .sort((a, b) => a.name.localeCompare(b.name));

  let sidecar: Sidecar | null = null;
  const sidecarText = files.get(SIDECAR_FILE);
  if (sidecarText !== undefined) {
    try {
      sidecar = parseSidecar(sidecarText);
    } catch (e) {
      problems.push(`.pathproject.json: ${(e as Error).message}`);
    }
  }

  // tab order from the sidecar, then any new files alphabetically
  const order = new Map((sidecar?.paths ?? []).map((p, i) => [p.name, i]));
  pathTexts.sort((a, b) => (order.get(a.name) ?? 1e9) - (order.get(b.name) ?? 1e9));

  const paths = [];
  for (const { name, text } of pathTexts) {
    try {
      const spec = readPath(text, sidecar?.settings.blueFrame);
      const meta = sidecar?.paths.find((p) => p.name === name);
      const links = meta?.links?.length === spec.waypoints.length ? meta.links : undefined;
      const pinned = meta?.pinned?.length === spec.waypoints.length ? meta.pinned : undefined;
      const shaped = meta?.shaped?.length === spec.waypoints.length ? meta.shaped : undefined;
      const path = makeEditorPath(name, spec, paths.length, links, pinned, shaped);
      paths.push(meta?.colour ? { ...path, colour: meta.colour } : path);
    } catch (e) {
      problems.push(`${name}${PATH_SUFFIX}: ${(e as Error).message}`);
    }
  }
  if (paths.length === 0) {
    if (pathTexts.length === 0 && ![SIDECAR_FILE, FIELD_FILE, ROBOT_FILE].some((f) => files.has(f))) return null;
    paths.push(...emptyProject().paths);
  }

  let field = DEFAULT_FIELD;
  const fieldText = files.get(FIELD_FILE);
  if (fieldText !== undefined) {
    try {
      field = parseField(fieldText);
    } catch (e) {
      problems.push(`field.json: ${(e as Error).message}`);
    }
  }
  let robot = DEFAULT_ROBOT_SETTINGS;
  const robotText = files.get(ROBOT_FILE);
  if (robotText !== undefined) {
    try {
      robot = parseRobot(robotText);
    } catch (e) {
      problems.push(`robot.json: ${(e as Error).message}`);
    }
  }

  const pointIds = new Set((sidecar?.namedPoints ?? []).map((p) => p.id));
  // linked copies name their source; ids are made fresh on every load
  const idOf = new Map(paths.map((p) => [p.name, p.id]));
  const mirrorOf = (name: string) => {
    const m = sidecar?.paths.find((q) => q.name === name)?.mirrorOf;
    const id = m ? idOf.get(m.name) : undefined;
    return m && id && id !== idOf.get(name) ? { id, transform: m.transform } : null;
  };
  // an auto that can't be read, or drives a path that isn't here, is left as it is on disk
  const autos: Auto[] = [];
  for (const [file, text] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    if (!file.startsWith(`${PATHS_DIR}/`) || !file.endsWith(AUTO_SUFFIX)) continue;
    const name = file.slice(PATHS_DIR.length + 1, -AUTO_SUFFIX.length);
    try {
      const read = readAuto(text);
      const steps = read.steps.map((s): AutoStep => {
        if ("command" in s) return { kind: "command", name: s.command };
        const id = idOf.get(s.path);
        if (!id) throw new RangeError(`no path ${s.path}`);
        return { kind: "path", id };
      });
      autos.push(makeAuto(name, steps, read.resetPose));
    } catch (e) {
      problems.push(`${name}${AUTO_SUFFIX}: ${(e as Error).message}`);
    }
  }
  const project: Project = {
    autos,
    paths: paths.map((p) => ({ ...p, links: p.links.map((l) => (l !== null && pointIds.has(l) ? l : null)), mirrorOf: mirrorOf(p.name) })),
    // a robot project the editor hasn't saved in yet starts with the field's, as a new one does
    namedPoints: (sidecar?.namedPoints ?? (sidecarText === undefined ? emptyProject().namedPoints : [])).map((p) => ({
      ...p,
      heading: typeof p.heading === "number" ? p.heading : Number.NaN,
      twin: p.twin && pointIds.has(p.twin.id) ? p.twin : null,
    })),
    field,
    robot,
    settings: {
      ...DEFAULT_SETTINGS,
      ...(sidecar?.settings ?? {}),
      pathDefaults: pathDefaultsOf(sidecar?.settings?.pathDefaults),
      simPreview: simPreviewOf(sidecar?.settings?.simPreview),
      commandSeconds: commandSecondsOf(sidecar?.settings?.commandSeconds),
    },
  };
  return {
    project,
    view: { ...DEFAULT_VIEW, ...(sidecar?.view ?? {}) },
    problems,
    hadField: fieldText !== undefined,
    hadRobot: robotText !== undefined,
  };
}

/** Reads every file fromFiles looks at. */
export async function loadFrom(files: ProjectFiles): Promise<LoadedProject | null> {
  const texts = new Map<string, string>();
  for (const name of await files.list(PATHS_DIR)) {
    const text = await files.read(`${PATHS_DIR}/${name}`);
    if (text !== null) texts.set(`${PATHS_DIR}/${name}`, text);
  }
  return fromFiles(texts);
}

export interface SaveResult {
  readonly written: readonly string[];
  readonly removed: readonly string[];
}

/**
 * Writes the project. Path and auto files that this session loaded or saved but the project no longer has
 * (deleted or renamed tabs) are removed; nothing else in the folder is touched.
 */
export async function saveTo(
  files: ProjectFiles,
  project: Project,
  view: ViewState,
  options: { hadField?: boolean; hadRobot?: boolean; knownPathFiles?: Iterable<string> } = {},
): Promise<SaveResult> {
  const out = toFiles(project, view, { ...options, rust: files.rust });
  const written: string[] = [];
  for (const [path, text] of out) {
    if ((await files.read(path)) === text) continue;
    await files.write(path, text);
    written.push(path);
  }
  const removed: string[] = [];
  for (const path of options.knownPathFiles ?? []) {
    if (!out.has(path) && (path.endsWith(PATH_SUFFIX) || path.endsWith(AUTO_SUFFIX))) {
      await files.remove(path);
      removed.push(path);
    }
  }
  // the enum the editor generated before PathEditorNames replaced it (only if the editor wrote it)
  const pkg = project.settings.javaPackage;
  if (!files.rust && pkg !== "" && isValidPackage(pkg)) {
    const legacy = javaPath(pkg, LEGACY_ENUM);
    const text = await files.read(legacy).catch(() => undefined);
    if (text?.startsWith("// Generated by the 5712 path editor")) {
      await files.remove(legacy);
      removed.push(legacy);
    }
  }
  return { written, removed };
}

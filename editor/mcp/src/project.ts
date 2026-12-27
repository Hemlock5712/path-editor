// A project folder on disk, and saving new paths into it. The rules:
//   - a file that is there is never replaced without `seen`, which only the user's own yes carries (server.ts);
//   - a save writes the new paths, the copies linked to them, the editor's sidecar and the generated names, and nothing
//     else: never robot.json, and field.json only when there is none;
//   - a project with a file that doesn't read isn't saved to at all, as that would drop what is in it.

import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { syncLinked } from "../../app/src/model/mirror.ts";
import { analyse } from "../../app/src/compute/analysis.ts";
import type { ProjectFiles } from "../../app/src/io/files.ts";
import { isValidPackage, javaPath } from "../../app/src/io/javaEnum.ts";
import { FIELD_FILE, loadFrom, PATH_SUFFIX, PATHS_DIR, SIDECAR_FILE, toFiles, type LoadedProject } from "../../app/src/io/projectIo.ts";
import { isValidPathName, makeEditorPath, starterSpec, type EditorPath, type Project } from "../../app/src/model/project.ts";
import { writePath, type PathSpec } from "../../core/src/index.ts";
import { inputFor } from "../../app/src/plan/cycles.ts";
import type { Taken } from "../../app/src/plan/wire.ts";

/** The files under one folder. */
export class DiskFiles implements ProjectFiles {
  readonly label: string;

  constructor(readonly root: string) {
    this.label = basename(root);
  }

  async list(dir: string): Promise<string[]> {
    try {
      return (await readdir(join(this.root, dir), { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name).sort();
    } catch (e) {
      if (isMissing(e)) return [];
      throw e;
    }
  }

  async read(path: string): Promise<string | null> {
    try {
      return await readFile(join(this.root, path), "utf8");
    } catch (e) {
      if (isMissing(e)) return null;
      throw e;
    }
  }

  /** Writes beside the file and renames over it, so a crash can't leave half of one. */
  async write(path: string, text: string): Promise<void> {
    const to = join(this.root, path);
    await mkdir(dirname(to), { recursive: true });
    const part = `${to}.${process.pid}.part`;
    try {
      await writeFile(part, text);
      await rename(part, to);
    } catch (e) {
      await rm(part, { force: true });
      throw e;
    }
  }

  async remove(path: string): Promise<void> {
    await rm(join(this.root, path), { force: true });
  }
}

const isMissing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";

export interface OpenProject {
  readonly files: DiskFiles;
  readonly loaded: LoadedProject;
}

const BLANK = "MyelinBlank";

/** Reads a folder as the editor does; one with no paths yet still gives its robot, field and named points. */
export async function openFolder(folder: string): Promise<OpenProject> {
  const root = resolve(folder);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`There is no folder at ${root}.`);
  const files = new DiskFiles(root);
  const withBlank: ProjectFiles = {
    label: files.label,
    list: async (dir) => [...(await files.list(dir)), BLANK + PATH_SUFFIX],
    read: async (path) => (path === fileOf(BLANK) ? writePath(starterSpec()) : files.read(path)),
    write: () => Promise.reject(new Error("read only")),
    remove: () => Promise.reject(new Error("read only")),
  };
  const loaded = (await loadFrom(withBlank))!;
  return { files, loaded: { ...loaded, project: { ...loaded.project, paths: loaded.project.paths.filter((p) => p.name !== BLANK) } } };
}

/** Whether a folder is one the editor or a robot project uses. */
export const looksLikeProject = (folder: string): boolean =>
  existsSync(join(folder, "build.gradle")) || existsSync(join(folder, "build.gradle.kts")) || existsSync(join(folder, PATHS_DIR));

const fileOf = (name: string) => `${PATHS_DIR}/${name}${PATH_SUFFIX}`;

export interface NewPath {
  readonly name: string;
  readonly spec: PathSpec;
}

export type SaveOutcome =
  | { readonly kind: "saved"; readonly names: readonly string[]; readonly copies: readonly string[]; readonly note: string; readonly undo: Undo }
  | { readonly kind: "taken"; readonly taken: readonly Taken[]; readonly seen: string };

/** Every file a save wrote: its text before (null: it wasn't there) and after. */
export interface Undo {
  readonly files: DiskFiles;
  readonly changes: ReadonlyMap<string, { readonly before: string | null; readonly after: string }>;
}

/**
 * Saves new paths. When a name is taken it writes nothing and says what is there, with a `seen` for the user's yes;
 * called again with it, it replaces them, as long as they are still what the user was shown.
 */
export async function savePaths(folder: string, wanted: readonly NewPath[], seen: string | null): Promise<SaveOutcome> {
  // read again: the editor or a person may have changed it since
  const { files, loaded } = await openFolder(folder);
  if (loaded.problems.length > 0) {
    throw new Error(`Nothing was saved: this project has files that don't read, and saving could lose what is in them. Fix these first: ${loaded.problems.join("; ")}.`);
  }
  if (wanted.length === 0) throw new Error("Nothing was saved: give a name for at least one path.");
  const project = loaded.project;
  // Windows and macOS take Path and path for the same file
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const paths = wanted.map((w) => ({ ...w, name: project.paths.find((p) => same(p.name, w.name))?.name ?? w.name }));
  for (const [i, p] of paths.entries()) {
    if (!isValidPathName(p.name)) throw new Error(`Nothing was saved: "${p.name}" can't be a path name. Use letters, digits, _ and -, starting with a letter.`);
    if (paths.some((q, j) => j < i && same(q.name, p.name))) throw new Error(`Nothing was saved: two paths are called "${p.name}".`);
  }

  const after = withPaths(project, paths);
  const changedCopies = after.paths.filter((p) => p.mirrorOf && !paths.some((w) => w.name === p.name) && project.paths.find((q) => q.name === p.name)?.spec !== p.spec);
  const old = paths.flatMap((w) => project.paths.filter((p) => p.name === w.name).map((p) => ({ w, p })));
  if (old.length > 0) {
    const texts = await Promise.all([...old.map(({ p }) => p), ...changedCopies].map((p) => files.read(fileOf(p.name))));
    const shown = createHash("sha256").update(JSON.stringify([old.map(({ w }) => [w.name, writePath(w.spec)]), texts])).digest("hex");
    if (seen !== shown) {
      const seconds = (spec: PathSpec) => {
        const a = analyse(inputFor(spec, project));
        return a.ok ? a.totalTimeSeconds : null;
      };
      return {
        kind: "taken",
        seen: shown,
        taken: old.map(({ w, p }) => ({
          name: p.name,
          nowSeconds: seconds(p.spec),
          newSeconds: seconds(w.spec)!,
          loses: losses(p),
          copies: changedCopies.filter((c) => c.mirrorOf!.id === p.id).map((c) => c.name),
        })),
      };
    }
  }

  // the names class only where the project has one, or the editor has saved here: it is the editor's to start
  const java = isValidPackage(project.settings.javaPackage) ? javaPath(project.settings.javaPackage) : null;
  const hasNames = java !== null && ((await files.read(java)) !== null || (await files.read(SIDECAR_FILE)) !== null);
  const robotProject = existsSync(join(files.root, "build.gradle")) || existsSync(join(files.root, "build.gradle.kts"));
  const write = new Set([...paths, ...changedCopies].map((p) => fileOf(p.name)));
  write.add(SIDECAR_FILE);
  if ((await files.read(FIELD_FILE)) === null) write.add(FIELD_FILE);
  if (java !== null && hasNames && robotProject) write.add(java);

  const changes = new Map<string, { before: string | null; after: string }>();
  try {
    for (const [path, text] of toFiles(after, loaded.view, loaded)) {
      if (!write.has(path)) continue;
      const before = await files.read(path);
      if (before === text) continue;
      await files.write(path, text);
      changes.set(path, { before, after: text });
    }
  } catch (e) {
    await undoSave({ files, changes });
    throw new Error(`Nothing was saved: ${(e as Error).message}`);
  }
  return {
    kind: "saved",
    names: paths.map((p) => p.name),
    copies: changedCopies.map((p) => p.name),
    note: robotProject && !hasNames ? "Open the project in Myelin and save once to make the names your robot code uses." : "",
    undo: { files, changes },
  };
}

/** Puts back what a save changed. Throws, changing nothing, if a file was changed since. */
export async function undoSave({ files, changes }: Undo): Promise<void> {
  for (const [path, { after }] of changes) {
    if ((await files.read(path)) !== after) throw new Error(`Nothing was undone: ${path} has changed since it was saved.`);
  }
  for (const [path, { before }] of changes) {
    if (before === null) await files.remove(path);
    else await files.write(path, before);
  }
}

function withPaths(project: Project, wanted: readonly NewPath[]): Project {
  const paths: EditorPath[] = [...project.paths];
  for (const w of wanted) {
    const at = paths.findIndex((p) => p.name === w.name);
    const made = makeEditorPath(w.name, w.spec, paths.length);
    if (at < 0) paths.push(made);
    // keeps its id, so copies linked to it follow it; no longer a copy itself
    else paths[at] = { ...made, id: paths[at]!.id, colour: paths[at]!.colour, mirrorOf: null };
  }
  return syncLinked(project, { ...project, paths });
}

/** What a path has, drawn by hand, that a new one in its place wouldn't. */
function losses(p: EditorPath): string[] {
  const { events, constraintZones, facePointZones } = p.spec;
  const count = (n: number, one: string) => (n === 0 ? [] : [`${n} ${one}${n === 1 ? "" : "s"}`]);
  return [
    ...(events.length > 0 ? [`${events.length === 1 ? "the event" : "the events"} ${events.map((e) => e.name).join(", ")}`] : []),
    ...count(constraintZones.length, "slow zone"),
    ...count(facePointZones.length, "aim-at zone"),
  ];
}

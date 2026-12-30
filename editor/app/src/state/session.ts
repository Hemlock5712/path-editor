// Where the project came from and how it saves: a robot project folder (File System Access API),
// or, where the browser can't write folders, an uploaded folder saved back as a zip download.

import { lastNativeFolder } from "../io/native.ts";
import { askConfirm } from "./confirm.ts";
import { canOpenFolders, filesFromUpload, pickFolder, type ProjectFiles } from "../io/files.ts";
import { AUTO_SUFFIX, loadFrom, PATH_SUFFIX, PATHS_DIR, saveTo, toFiles } from "../io/projectIo.ts";
import { rustPath, withLayout } from "../io/rustProject.ts";
import { download, zip } from "../io/zip.ts";
import { emptyProject, isDrawn } from "../model/project.ts";
import { hasOldDefaultMu, SPIKE_GRIP_MU } from "../model/traction.ts";
import { editor, editProject, isDirty, loadProject, markSaved, notify } from "./editor.ts";
import { createStore } from "./store.ts";
import { openSettings, toast } from "./ui.ts";

export interface SessionState {
  readonly files: ProjectFiles | null;
  /** Saving writes in place (a folder) or downloads a zip (an upload, or nothing opened). */
  readonly writable: boolean;
  readonly hadField: boolean;
  readonly hadRobot: boolean;
  /** Path and auto files this session has loaded or saved: a tab deleted or renamed removes its file on save. */
  readonly knownPathFiles: ReadonlySet<string>;
  readonly busy: boolean;
}

export const session = createStore<SessionState>({
  files: null,
  writable: false,
  hadField: false,
  hadRobot: false,
  knownPathFiles: new Set(),
  busy: false,
});

function pathFilesOf(): Set<string> {
  const { paths, autos } = editor.get().project;
  return new Set([...paths.filter((p) => isDrawn(p.spec)).map((p) => `${PATHS_DIR}/${p.name}${PATH_SUFFIX}`), ...autos.map((a) => `${PATHS_DIR}/${a.name}${AUTO_SUFFIX}`)]);
}

/** What a new project starts with; plan.ts adds the spots kept on this computer. */
export const fresh = { project: emptyProject };

async function confirmDiscard(): Promise<boolean> {
  return !isDirty(editor.get()) || (await askConfirm("Discard the unsaved changes?", "Discard"));
}

async function openFiles(folder: ProjectFiles, writable: boolean): Promise<void> {
  session.set({ busy: true });
  let files = folder;
  try {
    files = await withLayout(folder);
    const loaded = await loadFrom(files);
    // first, so that its spots aren't taken for the ones kept with no project open
    session.set({ files, writable });
    if (loaded) {
      loadProject(loaded.project, loaded.view);
      session.set({ files, writable, hadField: loaded.hadField, hadRobot: loaded.hadRobot, knownPathFiles: pathFilesOf() });
      const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
      const { paths, autos } = loaded.project;
      const held = count(paths.filter((p) => isDrawn(p.spec)).length, "path") + (autos.length > 0 ? `, ${count(autos.length, "auto")}` : "");
      notify(
        loaded.problems.length > 0
          ? `Opened ${files.label} (${held}). Skipped: ${loaded.problems.join("; ")}`
          : `Opened ${files.label}: ${held}.`,
        loaded.problems.length > 0 ? "error" : "info",
      );
      if (loaded.hadRobot && hasOldDefaultMu(loaded.project.robot.config)) offerTreadMu();
    } else {
      loadProject(emptyProject());
      session.set({ files, writable, hadField: false, hadRobot: false, knownPathFiles: new Set() });
      notify(`No path files in ${files.label}/${files.rust ? rustPath(PATHS_DIR) : PATHS_DIR}. Saving will create them there.`);
    }
  } catch (e) {
    notify(`Couldn't open ${files.label}: ${(e as Error).message}`, "error");
  } finally {
    session.set({ busy: false });
  }
}

/** robot.json still has the old 0.7 planning μ: offer the tread's 1.5 (Settings > Robot keeps the offer). */
function offerTreadMu(): void {
  toast("robot.json has μ 0.7, the old planning default. Spike Grip tread is about 1.5, and the plan now keeps its own 0.9 margin.", "info", 12000, {
    label: "Use 1.5",
    run: () => {
      editProject("Tread μ", (p) => ({ ...p, robot: { ...p.robot, config: { ...p.robot.config, frictionCoefficient: SPIKE_GRIP_MU } } }));
      openSettings("robot");
    },
  });
}

/** Opens a robot project folder (Chrome and Edge). */
export async function openFolder(): Promise<void> {
  if (!canOpenFolders()) {
    notify("This browser can't open folders; use Upload instead (and save as a zip).", "error");
    return;
  }
  if (!(await confirmDiscard())) return;
  const files = await pickFolder();
  if (files) await openFiles(files, true);
}

/** Loads an uploaded folder (any browser); saving it gives a zip to unpack over the project. */
export async function openUpload(list: FileList): Promise<void> {
  if (!(await confirmDiscard())) return;
  await openFiles(await filesFromUpload(list), false);
}

/** The desktop app: reopens the project from last time, if it's still there. */
export async function reopenLastProject(): Promise<void> {
  const files = await lastNativeFolder().catch(() => null);
  if (files && !session.get().files && !isDirty(editor.get())) await openFiles(files, true);
}

export async function save(): Promise<void> {
  const s = session.get();
  if (s.busy) return;
  if (!s.files || !s.writable) {
    if (canOpenFolders() && !s.files) {
      const files = await pickFolder();
      if (!files) return;
      session.set({ files: await withLayout(files), writable: true });
    } else {
      downloadZip();
      return;
    }
  }
  const { files, hadField, hadRobot, knownPathFiles } = session.get();
  session.set({ busy: true });
  try {
    const { project, view } = editor.get();
    const result = await saveTo(files!, project, view, { hadField, hadRobot, knownPathFiles });
    markSaved();
    const fieldWritten = result.written.some((p) => p.endsWith("field.json"));
    const robotWritten = result.written.some((p) => p.endsWith("robot.json"));
    session.set({ knownPathFiles: pathFilesOf(), hadField: hadField || fieldWritten, hadRobot: hadRobot || robotWritten });
    const parts = [`${result.written.length} written`];
    if (result.removed.length > 0) parts.push(`${result.removed.length} removed`);
    notify(`Saved to ${files!.label}: ${parts.join(", ")}.`);
  } catch (e) {
    notify(`Save failed: ${(e as Error).message}`, "error");
  } finally {
    session.set({ busy: false });
  }
}

/** Every file the project saves, zipped with paths from the robot project's root. */
export function downloadZip(): void {
  const { project, view } = editor.get();
  const s = session.get();
  const rust = s.files?.rust ?? false;
  const files = toFiles(project, view, { hadField: s.hadField, hadRobot: s.hadRobot, rust });
  download("paths.zip", zip(rust ? new Map([...files].map(([path, text]) => [rustPath(path), text])) : files), "application/zip");
  markSaved();
  notify("Downloaded paths.zip: unzip it over the robot project's folder.");
}

export async function newProject(): Promise<void> {
  if (!(await confirmDiscard())) return;
  loadProject(fresh.project());
  session.set({ files: null, writable: false, hadField: false, hadRobot: false, knownPathFiles: new Set() });
  notify("New project. Open a robot project folder or save to choose one.");
}

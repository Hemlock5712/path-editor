import "../../core/src/rustInNode.ts";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PATHS_DIR, SIDECAR_FILE, toFiles } from "../../app/src/io/projectIo.ts";
import { transformPath } from "../../app/src/model/mirror.ts";
import { DEFAULT_FIELD, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS, makeEditorPath, starterSpec, type Project } from "../../app/src/model/project.ts";
import { DEFAULT_VIEW } from "../../app/src/state/editor.ts";
import { makePathEvent, makePathSpec, readPath } from "../../core/src/index.ts";
import { openFolder, savePaths, undoSave } from "../src/project.ts";

let root = "";
const at = (path: string) => join(root, path);
const read = (path: string) => readFile(at(path), "utf8");
const pathFile = (name: string) => `${PATHS_DIR}/${name}.path.json`;
const plain = starterSpec(6, 2);
const fresh = starterSpec(5, -1);
const JAVA = "src/main/java/frc/robot/PathEditorNames.java";

/** Every file and its text. */
async function everything(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (e.isFile()) out[join(e.parentPath, e.name)] = await readFile(join(e.parentPath, e.name), "utf8");
  }
  return out;
}

async function put(project: Project, robotProject = true): Promise<void> {
  if (robotProject) await writeFile(at("build.gradle"), "");
  for (const [path, text] of toFiles(project, DEFAULT_VIEW, { hadRobot: true })) {
    await mkdir(join(at(path), ".."), { recursive: true });
    await writeFile(at(path), text);
  }
}

const base: Project = {
  paths: [makeEditorPath("CenterCycle", makePathSpec({ ...plain, events: [makePathEvent("Intake", 0.5, Number.NaN)] }), 0), makeEditorPath("DepotRun", plain, 1)],
  autos: [],
  namedPoints: [],
  field: DEFAULT_FIELD,
  robot: DEFAULT_ROBOT_SETTINGS,
  settings: DEFAULT_SETTINGS,
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "myelin-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("saving", () => {
  it("adds a new path and its constant, and leaves everything else as it was", async () => {
    await put(base);
    const robotAsWritten = `${await read(`${PATHS_DIR}/robot.json`)}\n\n`; // not how the editor would write it
    await writeFile(at(`${PATHS_DIR}/robot.json`), robotAsWritten);
    const before = await everything();
    const r = await savePaths(root, [{ name: "ToMiddle", spec: fresh }], null);
    if (r.kind !== "saved") throw new Error("not saved");
    const after = await everything();
    const changed = Object.keys(after).filter((f) => after[f] !== before[f]);
    expect(changed.sort()).toEqual([at(pathFile("ToMiddle")), at(SIDECAR_FILE), at(JAVA)].sort());
    expect(await read(`${PATHS_DIR}/robot.json`)).toBe(robotAsWritten);
    expect(readPath(await read(pathFile("ToMiddle"))).waypoints).toEqual(fresh.waypoints);
    expect(await read(JAVA)).toContain('TO_MIDDLE("ToMiddle")');

    await undoSave(r.undo);
    expect(await everything()).toEqual(before);
  });

  it("never replaces a path without a yes to exactly what is there", async () => {
    await put(base);
    const before = await everything();
    const ask = async (name: string, seen: string | null) => savePaths(root, [{ name, spec: fresh }], seen);
    // the same file on Windows, whatever the capitals
    for (const name of ["CenterCycle", "centercycle"]) {
      const r = await ask(name, null);
      if (r.kind !== "taken") throw new Error("replaced without asking");
      expect(r.taken).toMatchObject([{ name: "CenterCycle", loses: ["the event Intake"], copies: [] }]);
      expect(r.taken[0]!.nowSeconds).toBeGreaterThan(0);
    }
    expect((await ask("CenterCycle", "made up")).kind).toBe("taken");
    expect(await everything()).toEqual(before);

    const asked = await ask("CenterCycle", null);
    if (asked.kind !== "taken") throw new Error();
    // someone edits it between the question and the answer: it asks again
    const edited = (await read(pathFile("CenterCycle"))).replace("Intake", "Outtake");
    await writeFile(at(pathFile("CenterCycle")), edited);
    const again = await ask("CenterCycle", asked.seen);
    if (again.kind !== "taken") throw new Error("replaced an edited file");
    expect(await read(pathFile("CenterCycle"))).toBe(edited);

    const done = await ask("CenterCycle", again.seen);
    expect(done.kind).toBe("saved");
    expect(readPath(await read(pathFile("CenterCycle"))).events).toEqual([]);
    expect(await read(pathFile("DepotRun"))).toBe(before[at(pathFile("DepotRun"))]);
    if (done.kind === "saved") await undoSave(done.undo);
    expect(await read(pathFile("CenterCycle"))).toBe(edited);
  });

  it("says a linked copy changes with its source, and changes it", async () => {
    const [linked] = transformPath(base, base.paths[1]!.id, "mirrorTopBottom", "linked");
    await put(linked);
    const copy = linked.paths.at(-1)!.name;
    const r = await savePaths(root, [{ name: "DepotRun", spec: fresh }], null);
    if (r.kind !== "taken") throw new Error();
    expect(r.taken[0]!.copies).toEqual([copy]);
    const before = await read(pathFile(copy));
    const done = await savePaths(root, [{ name: "DepotRun", spec: fresh }], r.seen);
    expect(done).toMatchObject({ kind: "saved", copies: [copy] });
    expect(await read(pathFile(copy))).not.toBe(before);
  });

  it("won't undo over a later edit", async () => {
    await put(base);
    const r = await savePaths(root, [{ name: "ToMiddle", spec: fresh }], null);
    if (r.kind !== "saved") throw new Error();
    await writeFile(at(pathFile("ToMiddle")), "{}");
    await expect(undoSave(r.undo)).rejects.toThrow(/changed since/);
    expect(await read(pathFile("ToMiddle"))).toBe("{}");
  });

  it("saves nothing into a project with a file that doesn't read", async () => {
    await put(base);
    await writeFile(at(`${PATHS_DIR}/robot.json`), "{ broken");
    const before = await everything();
    await expect(savePaths(root, [{ name: "ToMiddle", spec: fresh }], null)).rejects.toThrow(/Nothing was saved.*robot\.json/);
    expect(await everything()).toEqual(before);
  });

  it("turns down bad names", async () => {
    await put(base);
    const before = await everything();
    for (const names of [["../../evil"], ["1st"], ["a b"], ["Same", "same"]]) {
      await expect(savePaths(root, names.map((name) => ({ name, spec: fresh })), null)).rejects.toThrow(/Nothing was saved/);
    }
    expect(await everything()).toEqual(before);
  });
});

describe("folders", () => {
  it("open with no paths, keeping the robot, and take the first path", async () => {
    await put({ ...base, paths: [], robot: { ...DEFAULT_ROBOT_SETTINGS, bumperLengthMeters: 0.7 } });
    const o = await openFolder(root);
    expect(o.loaded.project.paths).toEqual([]);
    expect(o.loaded.project.robot.bumperLengthMeters).toBe(0.7);
    expect((await savePaths(root, [{ name: "First", spec: fresh }], null)).kind).toBe("saved");
    expect((await openFolder(root)).loaded.project.paths.map((p) => p.name)).toEqual(["First"]);
  });

  it("can be empty: a team without a robot project gets the paths and field, and no Java", async () => {
    await savePaths(root, [{ name: "First", spec: fresh }], null);
    expect((await readdir(at(PATHS_DIR))).sort()).toEqual([".pathproject.json", "First.path.json", "field.json"]);
    expect(await readdir(at("src/main"))).toEqual(["deploy"]);
    await expect(openFolder(at("nowhere"))).rejects.toThrow(/no folder/);
  });

  it("a robot project the editor hasn't saved to gets no Java it didn't ask for", async () => {
    await writeFile(at("build.gradle"), "");
    const r = await savePaths(root, [{ name: "First", spec: fresh }], null);
    expect(r).toMatchObject({ kind: "saved", note: expect.stringMatching(/Open the project in Myelin/) });
    expect(await readdir(at("src/main"))).toEqual(["deploy"]);
  });
});

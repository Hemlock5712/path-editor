import { describe, expect, it } from "vitest";
import { filesFromUpload, MemoryFiles } from "../src/io/files.ts";
import { loadFrom, saveTo, toFiles } from "../src/io/projectIo.ts";
import { rustPath, withLayout } from "../src/io/rustProject.ts";
import { DEFAULT_VIEW } from "../src/state/editor.ts";
import { emptyProject, makeEditorPath } from "../src/model/project.ts";
import { makePathSpec, makeWaypoint } from "../../core/src/index.ts";

const project = { ...emptyProject(), paths: [makeEditorPath("Out", makePathSpec({ waypoints: [makeWaypoint(-6, 1), makeWaypoint(-3, 1)] }), 0)] };
const javaFiles = toFiles(project, DEFAULT_VIEW);
const PATH = "deploy/paths/Out.path.json";
const text = javaFiles.get(`src/main/${PATH}`)!;

describe("a Rust robot project", () => {
  it("opens from deploy/paths, and saves there with no Java", async () => {
    const disk = new MemoryFiles("robot", [["Cargo.toml", ""], [PATH, text]]);
    const files = await withLayout(disk);
    const loaded = (await loadFrom(files))!;
    expect(loaded.project.paths.map((p) => p.name)).toEqual(["Out"]);

    const renamed = { ...loaded.project, paths: [{ ...loaded.project.paths[0]!, name: "Away" }] };
    await saveTo(files, renamed, loaded.view, { knownPathFiles: [`src/main/${PATH}`] });
    expect([...disk.files.keys()].sort()).toEqual(["Cargo.toml", "deploy/paths/.pathproject.json", "deploy/paths/Away.path.json", "deploy/paths/field.json"]);
    expect(await disk.read("deploy/paths/Away.path.json")).toBe(text);
  });

  it("with no paths yet is still Rust", async () => {
    expect((await withLayout(new MemoryFiles("robot", [["Cargo.toml", ""]]))).rust).toBe(true);
  });

  it("isn't one with a Gradle build, Java paths, or no Cargo.toml", async () => {
    for (const files of [[["Cargo.toml", ""], ["build.gradle", ""]], [["Cargo.toml", ""], [`src/main/${PATH}`, text]], [[PATH, text]]] as [string, string][][]) {
      expect((await withLayout(new MemoryFiles("robot", files))).rust).toBeUndefined();
    }
  });

  it("only moves the deploy folder", () => {
    expect(rustPath("src/main/deploy/paths")).toBe("deploy/paths");
    expect(rustPath("src/main/deployed/x")).toBe("src/main/deployed/x");
  });

  it("uploads without reading its build output", async () => {
    const file = (webkitRelativePath: string, read: () => Promise<string>) => ({ name: webkitRelativePath.split("/").pop(), webkitRelativePath, text: read });
    const list = [
      file("robot/Cargo.toml", async () => ""),
      file(`robot/${PATH}`, async () => text),
      file("robot/target/big", () => Promise.reject(new Error("read target/"))),
    ];
    const upload = await filesFromUpload(list as unknown as FileList);
    expect(upload.label).toBe("robot");
    expect((await loadFrom(await withLayout(upload)))!.project.paths.map((p) => p.name)).toEqual(["Out"]);
  });
});

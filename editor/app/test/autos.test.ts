import { describe, expect, it } from "vitest";
import { makePathEvent, makePathSpec, makeWaypoint, type PathSpec } from "../../core/src/index.ts";
import { analyse } from "../src/compute/analysis.ts";
import { MemoryFiles } from "../src/io/files.ts";
import { AUTO_SUFFIX, fromFiles, loadFrom, PATHS_DIR, saveTo, SIDECAR_FILE, toFiles } from "../src/io/projectIo.ts";
import { autoProblems, insertStep, makeAuto, moveStep, removePath, removeStep, replaceStep, setCommandSeconds, setResetPose, uniqueAutoName, type AutoStep } from "../src/model/autos.ts";
import { emptyProject, eventNames, makeEditorPath, type Project } from "../src/model/project.ts";
import { playAuto, type PathRun } from "../src/plan/autoItem.ts";
import { driveSeconds, totalSeconds } from "../src/plan/player.ts";
import { simulate } from "../src/sim/preview.ts";
import { DEFAULT_SIM_SETTINGS, simInput } from "../src/sim/state.ts";
import { activeAuto, editor, editProject, loadProject, openAuto, redo, setActivePath, undo, DEFAULT_VIEW } from "../src/state/editor.ts";
import { deleteItem, newAuto, removeActivePath } from "../src/state/actions.ts";
import { gapAt } from "../src/ui/pages/AutoSteps.tsx";
import { analysisInput } from "../src/state/analysis.ts";
import { autoRuns, startAutoRuns } from "../src/state/autoRuns.ts";
import { AnalysisRunner, type WorkerLike } from "../src/compute/runner.ts";
import { SimRunner } from "../src/sim/runner.ts";

const line = (from: number, to: number, parts: Partial<PathSpec> = {}) =>
  makePathSpec({ waypoints: [makeWaypoint(from, 2.5, Number.NaN, 1, 0), makeWaypoint(to, 2.5, Number.NaN, 1, 0)], maxMetersPerSecond: 3, maxMetersPerSecondSquared: 5, ...parts });

const command = (name: string): AutoStep => ({ kind: "command", name });

/** Out and Back, and an auto that shoots, drives out, drives back and shoots. */
function sample(parts: { out?: Partial<PathSpec>; back?: Partial<PathSpec> } = {}): Project {
  const out = makeEditorPath("Out", line(-2, 0, { events: [makePathEvent("intake", Number.NaN, 1)], ...parts.out }), 0);
  const back = makeEditorPath("Back", line(0, -2, parts.back), 1);
  const auto = makeAuto("Cycle", [command("shoot"), { kind: "path", id: out.id }, { kind: "path", id: back.id }, command("shoot")]);
  return setCommandSeconds({ ...emptyProject(), paths: [out, back], autos: [auto] }, "shoot", 1.5);
}

const file = (name: string) => `${PATHS_DIR}/${name}${AUTO_SUFFIX}`;
const stepNames = (p: Project, i = 0) => p.autos[i]!.steps.map((s) => (s.kind === "command" ? s.name : p.paths.find((q) => q.id === s.id)!.name));
const problems = (p: Project) => autoProblems(p, p.autos[0]!).map((q) => q.text);

function runsOf(project: Project): (spec: PathSpec) => PathRun {
  return (spec) => {
    const analysis = analyse(analysisInput(project, spec));
    const run = simulate(simInput(project, spec, DEFAULT_SIM_SETTINGS));
    return analysis.ok && run.ok ? { ok: true, analysis, run } : { ok: false, error: "no" };
  };
}

describe("auto files", () => {
  it("holds the steps by name and nothing the robot doesn't use", () => {
    const files = toFiles(sample(), DEFAULT_VIEW);
    expect(JSON.parse(files.get(file("Cycle"))!)).toEqual({ schema: 1, steps: [{ command: "shoot" }, { path: "Out" }, { path: "Back" }, { command: "shoot" }] });
    expect(JSON.parse(files.get(SIDECAR_FILE)!).settings.commandSeconds).toEqual({ shoot: 1.5 });
  });

  it("comes back as it was saved, and saves the same again", () => {
    const files = toFiles(sample(), DEFAULT_VIEW);
    const loaded = fromFiles(files)!;
    expect(loaded.problems).toEqual([]);
    expect(stepNames(loaded.project)).toEqual(["shoot", "Out", "Back", "shoot"]);
    expect(loaded.project.settings.commandSeconds).toEqual({ shoot: 1.5 });
    expect(toFiles(loaded.project, loaded.view)).toEqual(files);
  });

  it("resets the pose unless switched off, and only then says so in the file", () => {
    const on = sample();
    expect(on.autos[0]!.resetPose).toBe(true);
    const files = toFiles(setResetPose(on, on.autos[0]!.id, false), DEFAULT_VIEW);
    expect(JSON.parse(files.get(file("Cycle"))!)).toMatchObject({ schema: 1, resetPose: false });
    const loaded = fromFiles(files)!;
    expect(loaded.project.autos[0]!.resetPose).toBe(false);
    expect(toFiles(loaded.project, loaded.view)).toEqual(files);
    const odd = fromFiles(new Map([...files, [file("Cycle"), '{"schema":1,"resetPose":"no","steps":[]}']]))!;
    expect(odd.problems).toEqual(["Cycle.auto.json: 'resetPose' must be true or false"]);
  });

  it("changes nothing in a project without autos, so an older library still builds with it", () => {
    const text = [...toFiles({ ...sample(), autos: [], settings: emptyProject().settings }, DEFAULT_VIEW).values()].join("\n");
    expect(text).not.toMatch(/auto|commandSeconds/i);
  });

  it("puts autos, and the commands they run, in the generated names", () => {
    const names = toFiles(sample(), DEFAULT_VIEW).get("src/main/java/frc/robot/PathEditorNames.java")!;
    expect(names).toContain("import frc.team5712.myelin.AutoId;");
    expect(names).toContain("public enum Autos implements AutoId {\n    CYCLE(\"Cycle\");");
    expect(names).toContain('SHOOT("shoot")');
    expect(eventNames(sample())).toEqual(["intake", "shoot"]);
  });

  it("leaves an auto it can't open as it is on disk, and says so", async () => {
    const files = toFiles(sample(), DEFAULT_VIEW);
    const bad = { Lost: '{"schema":1,"steps":[{"path":"Gone"}]}', Newer: '{"schema":2,"steps":[]}', Odd: '{"schema":1,"steps":[{"wait":1}]}' };
    const disk = new MemoryFiles("disk", new Map([...files, ...Object.entries(bad).map(([n, t]) => [file(n), t] as const)]));
    const loaded = (await loadFrom(disk))!;
    expect(loaded.project.autos.map((a) => a.name)).toEqual(["Cycle"]);
    expect(loaded.problems).toEqual(["Lost.auto.json: no path Gone", "Newer.auto.json: auto schema 2", "Odd.auto.json: step 1 is neither a path nor a command"]);
    await saveTo(disk, loaded.project, loaded.view, { knownPathFiles: [file("Cycle")] });
    for (const [n, t] of Object.entries(bad)) expect(await disk.read(file(n))).toBe(t);
  });

  it("removes the file of an auto that was deleted or renamed", async () => {
    const project = sample();
    const disk = new MemoryFiles("disk", toFiles(project, DEFAULT_VIEW));
    const renamed = { ...project, autos: [{ ...project.autos[0]!, name: "TwoShots" }] };
    const { removed } = await saveTo(disk, renamed, DEFAULT_VIEW, { knownPathFiles: [file("Cycle")] });
    expect(removed).toEqual([file("Cycle")]);
    expect(await disk.read(file("TwoShots"))).toContain('"Out"');
  });
});

describe("an auto's steps", () => {
  it("are added, changed, moved and removed", () => {
    let p = sample();
    const id = p.autos[0]!.id;
    p = insertStep(p, id, 1, command("stow"));
    expect(stepNames(p)).toEqual(["shoot", "stow", "Out", "Back", "shoot"]);
    p = moveStep(p, id, 1, 3);
    expect(stepNames(p)).toEqual(["shoot", "Out", "Back", "stow", "shoot"]);
    p = replaceStep(p, id, 3, command("aim"));
    p = removeStep(p, id, 0);
    expect(stepNames(p)).toEqual(["Out", "Back", "aim", "shoot"]);
    expect(uniqueAutoName(p)).toBe("Auto1");
    expect(uniqueAutoName(p, "Cycle")).toBe("Cycle1");
  });

  it("keep a renamed path, and lose a deleted one until it is undone", () => {
    loadProject(sample());
    openAuto(editor.get().project.autos[0]!.id);
    const out = editor.get().project.paths[0]!.id;
    editProject("Rename", (p) => ({ ...p, paths: p.paths.map((q) => (q.id === out ? { ...q, name: "Away" } : q)) }));
    expect(stepNames(editor.get().project)).toEqual(["shoot", "Away", "Back", "shoot"]);
    removeActivePath();
    expect(stepNames(editor.get().project)).toEqual(["shoot", "Back", "shoot"]);
    expect(editor.get().status!.text).toContain("took it out of Cycle");
    undo();
    expect(stepNames(editor.get().project)).toEqual(["shoot", "Away", "Back", "shoot"]);
    expect(removePath(sample(), "nothing").autos[0]!.steps).toHaveLength(4);
  });

  it("say so when a path's points are deleted, and have it back once undone", () => {
    loadProject(sample());
    deleteItem({ kind: "waypoint", index: 1 });
    expect(editor.get().status!.text).toBe("Out needs a start and an end to be a path, so what was on it is gone too: Ctrl+Z brings it back (saving removes its file).");
    deleteItem({ kind: "waypoint", index: 0 });
    expect(editor.get().project.paths[0]!.spec.waypoints).toEqual([]);
    expect(problems(editor.get().project)).toContain("Out isn't drawn yet, so it won't be saved in the auto.");
    undo();
    undo();
    expect(problems(editor.get().project)).toEqual([]);
    expect(editor.get().project.paths[0]!.spec.events).toHaveLength(1);
  });

  it("start with the open path, and undoing the new auto closes it", () => {
    loadProject(sample());
    newAuto();
    expect(activeAuto()!.name).toBe("Auto1");
    expect(stepNames(editor.get().project, 1)).toEqual(["Out"]);
    undo();
    expect(activeAuto()).toBeNull();
    redo();
    openAuto(editor.get().project.autos[1]!.id);
    setActivePath(editor.get().project.paths[1]!.id);
    expect(activeAuto(), "opening a path leaves the auto").toBeNull();
  });
});

describe("what an auto warns of", () => {
  it("is nothing when each path starts where the last ended", () => expect(problems(sample())).toEqual([]));

  it("is a path that starts somewhere else, or turned", () => {
    expect(problems(sample({ back: { waypoints: line(1, -2).waypoints } }))).toEqual(["Back starts 1.0 m from where Out ends."]);
    const turned = [makeWaypoint(0, 2.5, Number.NaN, 1, Math.PI / 2), makeWaypoint(-2, 2.5, Number.NaN, 1, 0)];
    expect(problems(sample({ back: { waypoints: turned } }))).toEqual(["Back starts turned 90° from how Out ends."]);
  });

  it("is a moving end with nothing to take its speed", () => {
    expect(problems(sample({ back: { endMetersPerSecond: 2 } }))).toEqual(["Back ends at 2 m/s with no path after it: the robot brakes past its end."]);
    expect(problems(sample({ out: { endMetersPerSecond: 2 } }))).toEqual(["Out ends at 2 m/s but Back starts at 0 m/s."]);
  });
});

describe("an auto played", () => {
  it("takes its commands' time and its paths' until each finishes, in order", () => {
    const p = sample();
    const auto = insertStep(p, p.autos[0]!.id, 4, command("stow")).autos[0]!;
    const runOf = runsOf(p);
    const played = playAuto(p, auto, runOf)!;
    const [out, back] = p.paths.map((q) => (runOf(q.spec) as Extract<PathRun, { ok: true }>).run.finishSeconds) as [number, number];
    expect(played.steps.map((s) => s.seconds)).toEqual([1.5, out, back, 1.5, 1]);
    expect(played.steps[3]!.from).toBeCloseTo(1.5 + out + back, 9);
    expect(played.seconds).toBeCloseTo(4 + out + back, 9);
    // what the player shows is the same time
    expect(totalSeconds(played.item!)).toBeCloseTo(played.seconds, 9);
    expect(driveSeconds(played.item!)).toBeCloseTo(out + back, 9);
    expect(played.item!.before!.parts!.map((x) => x.what)).toEqual(["shoot"]);
    expect(played.item!.legs[1]!.then!.parts!.map((x) => [x.what, x.seconds])).toEqual([["shoot", 1.5], ["stow", 1]]);
    expect(played.item!.legs[0]!.events!.map((e) => e.name)).toEqual(["intake"]);
  });

  it("waits for its paths, and has nothing to play with none", () => {
    const p = sample();
    expect(playAuto(p, p.autos[0]!, () => undefined)).toBeNull();
    expect(playAuto(p, makeAuto("Stops", [command("shoot")]), () => undefined)).toMatchObject({ item: null, seconds: 1.5 });
    expect(playAuto(p, makeAuto("Empty"), () => undefined)).toMatchObject({ item: null, seconds: 0 });
  });
});

/** A worker that answers a moment later, as a real one does. */
function later<In, Out>(work: (input: In) => Out): () => WorkerLike<In, Out> {
  return () => {
    const worker: WorkerLike<In, Out> = { postMessage: ({ id, input }) => void setTimeout(() => worker.onmessage?.({ data: { id, result: work(input) } } as MessageEvent)), terminate: () => {}, onmessage: null, onerror: null };
    return worker;
  };
}

describe("an open auto's paths", () => {
  it("are each run once, those added later too, and all again with another robot", async () => {
    let planned = 0;
    loadProject(sample());
    openAuto(editor.get().project.autos[0]!.id);
    const stop = startAutoRuns(new AnalysisRunner(later((i) => (planned++, analyse(i)))), new SimRunner(later(simulate)));
    const all = () => editor.get().project.paths.every((p) => autoRuns.get().runs.get(p.spec)?.ok);
    await expect.poll(all).toBe(true);
    expect(planned).toBe(2);

    const extra = makeEditorPath("Extra", line(-2, 1), 2);
    editProject("Add", (p) => insertStep({ ...p, paths: [...p.paths, extra] }, p.autos[0]!.id, 0, { kind: "path", id: extra.id }));
    await expect.poll(all).toBe(true);
    expect(planned).toBe(3);

    const before = autoRuns.get().runs.get(extra.spec);
    // two changes at once: what was started with the first is thrown away
    for (const massKg of [55, 40]) editProject("Mass", (p) => ({ ...p, robot: { ...p.robot, config: { ...p.robot.config, massKg } } }));
    await expect.poll(() => all() && autoRuns.get().runs.get(extra.spec) !== before).toBe(true);
    expect(autoRuns.get().runs.size).toBe(3);
    stop();
  });
});

describe("where a dragged step lands", () => {
  // two rows of steps, as a long auto wraps: 0 and 1 above, 2 below
  const box = (left: number, top: number) => ({ left, right: left + 100, top, bottom: top + 36 });
  const rows = [box(0, 0), box(124, 0), box(0, 40)];

  it("is the gap nearest the pointer, on the row it is over", () => {
    expect(gapAt(rows, 10, 18)).toBe(0);
    expect(gapAt(rows, 90, 18)).toBe(1);
    expect(gapAt(rows, 130, 18)).toBe(1);
    expect(gapAt(rows, 900, 18)).toBe(2);
    expect(gapAt(rows, 10, 60)).toBe(2);
    expect(gapAt(rows, 900, 300)).toBe(3);
  });
});

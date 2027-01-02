// The built server, spoken to over stdio.
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MADE_UP } from "../../app/test/madeUpPartners.ts";
import { startClaude } from "./claude.ts";

const PATHS = "src/main/deploy/paths";
let root = "";
beforeAll(async () => {
  // its real name: a Mac's /var is a link to /private/var, and the server says the real one
  root = await realpath(await mkdtemp(join(tmpdir(), "myelin-server-")));
});
afterAll(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

async function robotProject(name: string): Promise<string> {
  const dir = join(root, name);
  await mkdir(dir);
  await writeFile(join(dir, "build.gradle"), "");
  return dir;
}
const idIn = (text: string) => /\[(cycle-[\w-]+)\]/.exec(text)![1]!;
const middle = { pickup: ["upper middle"], score: ["upper shot"] };

describe("the server", () => {
  it("compares a module's ratios beside other what-ifs, on a tired battery too", async () => {
    const empty = join(root, "gears");
    await mkdir(empty);
    const claude = await startClaude({ home: join(root, "gears-home"), cwd: empty });
    try {
      const on = { pickup: ["outpost"], score: ["lower shot"] };
      await claude.call("describe_robot", { drive_motor: "neo" });
      const made = await claude.call("compare_what_ifs", { module: "mk5n", what_ifs: [{ name: "Ours, light", robot: { weight_pounds: 90 } }], tired_battery: true, ...on });
      expect(made.text.split("\n").filter((l) => /^\d+\. /.test(l)).map((l) => /^\d+\. (As it is|Ours, light|R\d, [\d.]+:1)/.exec(l)?.[1])).toEqual(["As it is", "Ours, light", "R1, 7.03:1", "R2, 6.03:1", "R3, 5.27:1"]);
      expect(made.text).toMatch(/Quickest: |too close to call/);
      expect(made.text).toMatch(/All on a tired battery/);
      expect(made.text).toMatch(/Robot .*NEO, /);
      expect((await claude.call("compare_what_ifs", { module: "x2", what_ifs: [{ name: "Light", robot: { weight_pounds: 90 } }], ...on })).text).toMatch(/12 is the most at once/);
      expect((await claude.call("compare_what_ifs", on)).text).toMatch(/nothing to compare/);
    } finally {
      await claude.close();
    }
  });

  it("keeps the game's answers for the next chat and the next project, and nothing else", async () => {
    const [home, cwd] = [join(root, "sheet-home"), join(root, "sheet")];
    await mkdir(cwd);
    const first = await startClaude({ home, cwd });
    try {
      const r = await first.call("describe_robot", { holds: 30, scores_per_second: 10, fits_trench: true, intake_out_inches: 8, weight_pounds: 101 });
      expect(r.text).toMatch(/8 in more at the front with the intake out.*101 lb.*fits the trench/);
      expect(r.text).not.toMatch(/Blank/);
    } finally {
      await first.close();
    }
    const next = await startClaude({ home, cwd });
    try {
      const opened = await next.call("open_project", { folder: cwd });
      expect(opened.text).toMatch(/Fuel it holds: 30; Fuel it shoots a second: 10; Fits under the trench: yes; Inches longer with the intake out: 8/);
      expect(opened.text).not.toMatch(/101 lb/);
      const auto = await next.call("find_route", { limit_seconds: 15 });
      expect(auto.text).toMatch(/fills it up to 30,/);
      expect(auto.text).toMatch(/planned with its intake out/);
      expect(auto.text).not.toMatch(/Nobody said/);
    } finally {
      await next.close();
    }
  }, 120_000);

  it("names the ways through, and compares any what-ifs side by side", async () => {
    const empty = join(root, "whatifs");
    await mkdir(empty);
    const claude = await startClaude({ home: join(root, "whatifs-home"), cwd: empty });
    try {
      const field = (await claude.call("look_at_field")).text;
      expect(field).toMatch(/"upper trench": 50\.3 in wide.*Only for robots under 22\.25 in tall; nobody said if this one fits/);
      expect(field).toMatch(/"lower bump": .*A bump 6\.5 in high/);
      await claude.call("describe_robot", { fits_trench: false });
      expect((await claude.call("look_at_field")).text).toMatch(/"upper trench": .*this one is too tall/);

      const on = { pickup: ["upper middle"], score: ["upper shot", "lower shot"] };
      const r = await claude.call("compare_what_ifs", { ...on, what_ifs: [{ name: "Blocked", blocked: ["upper bump"] }, { name: "Low", robot: { fits_trench: true }, blocked: ["upper bump"] }] });
      expect(r.isError).toBe(false);
      expect(r.text).toMatch(/^Blocked: [\d.]+ s slower than "As it is"/m);
      expect(r.text).toMatch(/^2\. Blocked \(a robot parked at upper bump\): planned to at most/m);
      expect(r.text).toMatch(/- upper middle: [\d.]+ \| [\d.]+ \(goes by the lower bump.* \| [\d.]+ \(goes by the upper trench/);
      expect(r.text).toMatch(/view-[0-9a-f-]{36}/);
      // each what-if has its own robot: the one described is as it was
      expect((await claude.call("see_plan_page")).text).toMatch(/No Plan page/);
      expect((await claude.call("myelin_version")).text).toMatch(/^Myelin [\d.]+\. This copy doesn't update itself\.$/);
      expect((await claude.call("look_at_field")).text).toMatch(/too tall for the trench\./);
      const route = await claude.call("compare_what_ifs", { stops: ["upper shot", "upper middle"], with_current: false, what_ifs: [{ name: "Light", robot: { weight_pounds: 90 } }, { name: "Heavy", robot: { weight_pounds: 150 } }] });
      expect(route.text).toMatch(/^Heavy: .*"Light"/m);
      expect(await claude.call("compare_what_ifs", { what_ifs: [{ name: "Where", blocked: ["moon"] }] })).toMatchObject({ isError: true, text: expect.stringMatching(/nowhere called "moon"/) });
    } finally {
      await claude.close();
    }
  });

  it("plans with no project, from a few answers, and has nowhere to save", async () => {
    const empty = join(root, "empty");
    await mkdir(empty);
    const claude = await startClaude({ home: join(root, "home"), cwd: empty });
    try {
      expect(claude.client.getInstructions()).toMatch(/fastest cycle/);
      const all = await claude.call("find_cycles");
      expect(all.isError).toBe(false);
      expect(all.text.split("\n").filter((l) => /^\d+\. /.test(l))).toHaveLength(15);
      const seconds = (t: string) => Number(/([\d.]+) s driving/.exec(t)![1]);
      const slow = seconds((await claude.call("find_cycles", middle)).text);
      expect((await claude.call("describe_robot", { drive_gear_ratio: 5.5 })).text).toMatch(/user's answers.*5\.50:1/s);
      const quick = await claude.call("find_cycles", { ...middle, pickup_seconds: 2, score_seconds: 0 });
      expect(seconds(quick.text)).toBeLessThan(slow);
      expect(quick.text).toMatch(/over the bumps/);
      // Claude Code shows Claude nothing but structuredContent when there is any
      expect(quick.raw.structuredContent).toBeUndefined();
      expect(quick.text).toMatch(/view-[0-9a-f-]{36}/);
      expect(await claude.call("save_paths", { id: idIn(quick.text), names: ["A"] })).toMatchObject({ isError: true, text: expect.stringMatching(/No project is open/) });
      expect(await claude.call("find_cycles", { pickup: ["moon"] })).toMatchObject({ isError: true, text: expect.stringMatching(/no point called/) });
      expect(await readdir(empty)).toEqual([]);
    } finally {
      await claude.close();
    }
  });

  it("saves in the project a cycle was planned for, whichever copy is asked and whatever that one has open", async () => {
    const [planned, other] = [await robotProject("planned"), await robotProject("other")];
    const [one, two] = await Promise.all([startClaude({ home: join(root, "home"), cwd: planned }), startClaude({ home: join(root, "home"), cwd: other })]);
    try {
      const id = idIn((await one.call("find_cycles", middle)).text);
      await two.call("open_project", { folder: other });
      expect((await two.call("save_paths", { id, names: ["Go"] })).text).toContain(`Saved Go in ${planned}`);
      expect(await readdir(join(planned, PATHS))).toContain("Go.path.json");
      expect(await readdir(other)).toEqual(["build.gradle"]);
      // the same file either copy writes, so nothing was lost on the way
      expect((await one.call("save_paths", { id, names: ["Same"] })).text).toMatch(/Saved Same/);
      const body = async (n: string) => JSON.parse(await readFile(join(planned, PATHS, `${n}.path.json`), "utf8"));
      expect(await body("Go")).toEqual(await body("Same"));
      expect(await two.call("save_paths", { id: "../../../planned/build", names: ["X"] })).toMatchObject({ isError: true });
    } finally {
      await Promise.all([one.close(), two.close()]);
    }
  });

  it("can't replace a path itself: with no way to ask, it refuses", async () => {
    const dir = await robotProject("refuse");
    const claude = await startClaude({ home: join(root, "home"), cwd: dir });
    try {
      const id = idIn((await claude.call("find_cycles", middle)).text);
      expect((await claude.call("save_paths", { id, names: ["Go", "Back"] })).text).toMatch(/Saved Go and Back/);
      const go = await readFile(join(dir, PATHS, "Go.path.json"), "utf8");
      const again = await claude.call("save_paths", { id, names: ["", "Go"] });
      expect(again).toMatchObject({ isError: true, text: expect.stringMatching(/Nothing was saved.*already a path called Go.*Only the user/s) });
      // the viewer's tools are no way round it
      expect(await claude.call("viewer_save", { id, names: ["", "Go"], seen: null })).toMatchObject({ isError: true, text: expect.stringMatching(/Only Myelin's viewer/) });
      expect(await readFile(join(dir, PATHS, "Go.path.json"), "utf8")).toBe(go);
      expect((await claude.call("show_path", { names: ["go"] })).text).toMatch(/^Go: [\d.]+ s/);
    } finally {
      await claude.close();
    }
  });

  it("finds a whole route, says how far it gets in the time, and saves each drive once", async () => {
    const dir = await robotProject("route");
    const claude = await startClaude({ home: join(root, "home"), cwd: dir });
    try {
      const shot = { at: "upper shot" };
      const stops = [shot, { at: "any pickup" }, shot, { at: "any pickup" }, shot];
      const twice = await claude.call("find_route", { stops, limit_seconds: 5 });
      expect(twice.isError).toBe(false);
      // the same quickest pickup both times, so the two laps are the same two paths
      expect(twice.text).toMatch(/1\. upper shot > ([\w ]+) > upper shot > \1 > upper shot: [\d.]+ s driving/);
      expect(twice.text).toMatch(/Too long for 5 s by [\d.]+ s: done with 2 of 5 stops by then/);
      expect(twice.raw.structuredContent).toBeUndefined();
      const id = /\[(route-[\w-]+)\]/.exec(twice.text)![1]!;
      expect(await claude.call("save_paths", { id, names: ["A", "B", "C"] })).toMatchObject({ isError: true, text: expect.stringMatching(/it has 2 paths, and 3 names/) });
      expect((await claude.call("save_paths", { id, names: ["A", "B"] })).text).toMatch(/Saved A and B/);
      const other = await claude.call("find_route", { stops, no_repeats: true, limit_seconds: 60 });
      expect(other.text).not.toMatch(/upper shot > ([\w ]+) > upper shot > \1 > upper shot:/);
      expect(other.text).toMatch(/Fits in 60 s, with [\d.]+ s left/);
    } finally {
      await claude.close();
    }
  });

  it("plans beside partners' autos, says when they could touch, and what keeping clear costs", async () => {
    const empty = join(root, "partners");
    await mkdir(empty);
    const claude = await startClaude({ home: join(root, "partners-home"), cwd: empty });
    try {
      const partners = MADE_UP.filter((p) => p.name !== "99901");
      const on = { stops: [{ at: "upper shot" }, { at: "any pickup" }, { at: "upper shot" }] };
      const r = await claude.call("find_route", { ...on, partners });
      expect(r.isError).toBe(false);
      expect(r.text).toMatch(/^The first keeps clear of 99902 and 99903/);
      expect(r.text).toMatch(/upper bump start > upper shot > [\w ]+ > upper shot: .*\[route-/);
      expect(r.text).toMatch(/99902: closest [\d.]+ m between centres, at [\d.]+ s; clear all the way/);
      expect(r.text).toMatch(/The partners with each other, 99902 and 99903: closest 0\.0\d m .* would touch from .*try_mirrored/);
      expect(r.text).toMatch(/The first stop asked for isn't on it/);
      expect(r.text).toMatch(/Ours should score about \d+ fuel: 8 it starts with, then \d+\. No total for the alliance: 99902 and 99903's shots weren't tracked\./);
      expect(r.text).toMatch(/nothing at the outpost \(99903\)/);
      expect(r.text).toMatch(/Nobody said, so it is assumed our robot holds 60 .* shoots 4\.6 a second.* taken to pick up 10 a second/);
      const fuel = [{ from: 5, to: 8, scored: 23, low: 14, high: 35, runs: 9 }];
      const told = await claude.call("find_route", { ...on, partners: [{ ...partners[0], fuel }, { ...partners[1], fuel: [] }], hopper: 30, preload: 5, pickup_seconds: 3, score_seconds: 3 });
      expect(told.text).toMatch(/depot > .*\n.*\n.*about 29 fuel: 5 it starts with, then 24\. The alliance should score about 52: ours and 99902's 23 \(14 to 35, over 9 runs\)\. Not in it: 99903's shots weren't tracked\./);
      expect(told.text).not.toMatch(/Nobody said/);
      // one that runs through where ours wants to be
      const lower = { stops: [{ at: "lower shot" }, { at: "lower middle" }, { at: "lower shot" }], partners: [partners[1]] };
      const held = await claude.call("find_route", lower);
      expect(held.text).toMatch(/Against the quickest with nobody there: [\d.]+ s longer/);
      expect(held.text).toMatch(/As if they weren't there: .*(would|could) touch/s);
      const mixes = await claude.call("find_route", { ...on, partners, try_mirrored: true });
      expect(mixes.text).toMatch(/best 3 of 4 mixes/);
      expect(mixes.text).toMatch(/^1\. 99902.*mirrored/m);
      expect(await claude.call("find_route", { ...on, partners: [{ name: "99902", path: [[0, 4.2, 3, 0.3], [1, 0, 0, 0.3]] }] })).toMatchObject({ isError: true, text: expect.stringMatching(/"99902" starts at x = 4\.20/) });
      // the best auto starts on the line with no partners too, and stops given are as they are
      const auto = await claude.call("find_route", {});
      expect(auto.text).toMatch(/1\. (upper|lower) (bump|trench) start > /);
      expect(auto.text).toMatch(/start > [\w ]*middle > .*\n.* In the middle at [\d.]+ s\./);
      expect((await claude.call("find_route", { any_first: true, hopper: 10 })).text).toMatch(/At its first pickup at [\d.]+ s, having scored what it starts with first/);
      expect(auto.text).toMatch(/Fits in 20 s.*starts with its bumpers over the starting line/s);
      expect((await claude.call("find_route", { ...on, partners: [] })).text).toMatch(/1\. upper shot > /);
    } finally {
      await claude.close();
    }
  });

  it("plans an alliance: one robot as scouted, one new, with what it assumed and what to type in", async () => {
    const claude = await startClaude({ home: join(root, "alliance"), cwd: root });
    try {
      const [, a, b] = MADE_UP;
      const fuel = [{ from: 5, to: 8, scored: 20, low: 14, high: 35, runs: 9 }];
      const seen = (bump: string) => ({ trench: { seen: "yes", times: 116, inMatches: 19 }, bump: { seen: bump, times: 1, inMatches: 1 } });
      // quick enough to be worth going to the middle for
      const robots = [{ name: "99902", new_auto: true, pickup_seconds: 1, score_seconds: 1, path: a!.path, fuel, getsThrough: seen("rarely"), trench: false }, { name: "99903", new_auto: false, path: b!.path, fuel, getsThrough: seen("yes") }];
      const r = await claude.call("plan_alliance", { robots, limit_seconds: 12 });
      expect(r.isError).toBe(false);
      expect(r.text).toMatch(/^The alliance should score about \d+ fuel in 12 s\. (No two|Some)/);
      expect(r.text).toMatch(/With everyone's scouted autos it is about 40 \(28 to 70\)/);
      expect(r.text).toMatch(/later trips' are less sure/);
      expect(r.text).toMatch(/not proven best: .* in 1 of 1 order,/);
      expect(r.text).toMatch(/99902 goes over the bump, which is assumed/);
      expect(r.text).not.toMatch(/through the trench/);
      expect(r.text).toMatch(/- 99902: the editor's default size, weight and gearing, .*20 fuel a load, the most it was seen to score in one burst; 8 fuel to start with; .*paths with PathPlanner\./);
      expect(r.text).toMatch(/11% longer with PathPlanner/);
      expect(r.text).toMatch(/ {2}Path 1, .*: \([\d.]+, [\d.]+, going -?\d+, facing -?\d+\)/);
      expect(r.text).toMatch(/^- 99902 and 99903: closest/m);
      const wrong = async (robots: unknown[]) => (await claude.call("plan_alliance", { robots })).text;
      expect(await wrong([{ name: "1", new_auto: false }, { name: "2", new_auto: true }])).toMatch(/"1" keeps its auto, so give it a scouted auto or its path/);
      expect(await wrong([{ name: "1", new_auto: true }, { name: "1", new_auto: true }])).toMatch(/same name/);
      expect(await wrong([{ name: "1", new_auto: false, path: a!.path }, { name: "2", new_auto: false, path: b!.path }])).toMatch(/nothing to plan/);
    } finally {
      await claude.close();
    }
  }, 120_000);

  it("takes how a robot crosses the bump, and says what it took for granted", async () => {
    const claude = await startClaude({ home: join(root, "corner"), cwd: root });
    try {
      const cycle = { pickup: ["middle"], score: ["lower shot"] };
      expect((await claude.call("find_cycles", cycle)).text).toMatch(/taken to cross the bump facing any way \(bump_corner_first/);
      expect((await claude.call("describe_robot", { bump_corner_first: true })).text).toMatch(/corner first, with its intake \(front\) behind/);
      const assumed = (await claude.call("find_cycles", cycle)).text;
      expect(assumed).toMatch(/over the bump \(held to [\d.]+ m\/s back\)/);
      expect(assumed).toMatch(/its intake is taken to be at the front.*; and its speed over the bump is the quickest.*bump_max_speed holds it lower/);
      await claude.call("describe_robot", { intake_side: "front", bump_max_speed: 3, fits_trench: true });
      const told = (await claude.call("find_cycles", cycle)).text;
      expect(told).toMatch(/at most 3 m\/s over the bump/);
      expect(told).not.toMatch(/taken to/);
    } finally {
      await claude.close();
    }
  }, 60_000);

  it("plans an auto with a full load's times, and says the rates it took for granted", async () => {
    const claude = await startClaude({ home: join(root, "rates"), cwd: root });
    try {
      const told = (await claude.call("find_route", { hopper: 30, preload: 8, pickup_seconds: 3, score_seconds: 6, limit_seconds: 15 })).text;
      // all it picks up at 10 a second
      const loads = /8 it starts with, then ([\d +]+)\./.exec(told)![1]!.split(" + ").map(Number);
      expect(told).toMatch(new RegExp(`${(loads[0]! / 10).toFixed(2)} s at `));
      expect(told).not.toMatch(/a second/);
      const assumed = (await claude.call("find_route", { hopper: 30, limit_seconds: 15 })).text;
      expect(assumed).toMatch(/our robot shoots 4\.6 a second.* taken to pick up 10 a second/);
    } finally {
      await claude.close();
    }
  }, 60_000);

  it("asks the user before replacing, and does as they say", async () => {
    const dir = await robotProject("ask");
    let answer: { replace: boolean } | null = null;
    const claude = await startClaude({ home: join(root, "home"), cwd: dir, answer: () => answer });
    try {
      const id = idIn((await claude.call("find_cycles", middle)).text);
      await claude.call("save_paths", { id, names: ["Go"] });
      const file = join(dir, PATHS, "Go.path.json");
      const before = await readFile(file, "utf8");
      const replace = () => claude.call("save_paths", { id, names: ["", "Go"] });
      for (answer of [null, { replace: false }]) {
        expect((await replace()).text).toMatch(/chose not to replace/);
        expect(await readFile(file, "utf8")).toBe(before);
      }
      expect(claude.questions).toHaveLength(2);
      expect(claude.questions[0]).toMatch(/already a path called Go \([\d.]+ s now, [\d.]+ s new\)\..* Replace\?/);
      answer = { replace: true };
      expect((await replace()).text).toMatch(/Saved Go/);
      expect(claude.questions).toHaveLength(3);
      expect(await readFile(file, "utf8")).not.toBe(before);
    } finally {
      await claude.close();
    }
  });
});

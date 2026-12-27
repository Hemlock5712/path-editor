// The built server, spoken to over stdio.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startClaude } from "./claude.ts";

const PATHS = "src/main/deploy/paths";
let root = "";
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "myelin-server-"));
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
      expect(await claude.call("save_cycle", { cycle: idIn(quick.text), out_name: "A" })).toMatchObject({ isError: true, text: expect.stringMatching(/No project is open/) });
      expect(await claude.call("find_cycles", { pickup: ["moon"] })).toMatchObject({ isError: true, text: expect.stringMatching(/no spot called/) });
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
      expect((await two.call("save_cycle", { cycle: id, out_name: "Go" })).text).toContain(`Saved Go in ${planned}`);
      expect(await readdir(join(planned, PATHS))).toContain("Go.path.json");
      expect(await readdir(other)).toEqual(["build.gradle"]);
      // the same file either copy writes, so nothing was lost on the way
      expect((await one.call("save_cycle", { cycle: id, out_name: "Same" })).text).toMatch(/Saved Same/);
      const body = async (n: string) => JSON.parse(await readFile(join(planned, PATHS, `${n}.path.json`), "utf8"));
      expect(await body("Go")).toEqual(await body("Same"));
      expect(await two.call("save_cycle", { cycle: "../../../planned/build", out_name: "X" })).toMatchObject({ isError: true });
    } finally {
      await Promise.all([one.close(), two.close()]);
    }
  });

  it("can't replace a path itself: with no way to ask, it refuses", async () => {
    const dir = await robotProject("refuse");
    const claude = await startClaude({ home: join(root, "home"), cwd: dir });
    try {
      const id = idIn((await claude.call("find_cycles", middle)).text);
      expect((await claude.call("save_cycle", { cycle: id, out_name: "Go", back_name: "Back" })).text).toMatch(/Saved Go and Back/);
      const go = await readFile(join(dir, PATHS, "Go.path.json"), "utf8");
      const again = await claude.call("save_cycle", { cycle: id, back_name: "Go" });
      expect(again).toMatchObject({ isError: true, text: expect.stringMatching(/Nothing was saved.*already a path called Go.*Only the user/s) });
      // the viewer's tools are no way round it
      expect(await claude.call("viewer_save", { cycle: id, out: "", back: "Go", seen: null })).toMatchObject({ isError: true, text: expect.stringMatching(/Only Myelin's viewer/) });
      expect(await readFile(join(dir, PATHS, "Go.path.json"), "utf8")).toBe(go);
      expect((await claude.call("show_path", { names: ["go"] })).text).toMatch(/^Go: [\d.]+ s/);
    } finally {
      await claude.close();
    }
  });

  it("asks the user before replacing, and does as they say", async () => {
    const dir = await robotProject("ask");
    let answer: { replace: boolean } | null = null;
    const claude = await startClaude({ home: join(root, "home"), cwd: dir, answer: () => answer });
    try {
      const id = idIn((await claude.call("find_cycles", middle)).text);
      await claude.call("save_cycle", { cycle: id, out_name: "Go" });
      const file = join(dir, PATHS, "Go.path.json");
      const before = await readFile(file, "utf8");
      const replace = () => claude.call("save_cycle", { cycle: id, back_name: "Go" });
      for (answer of [null, { replace: false }]) {
        expect((await replace()).text).toMatch(/chose not to replace/);
        expect(await readFile(file, "utf8")).toBe(before);
      }
      expect(claude.questions).toHaveLength(2);
      expect(claude.questions[0]).toMatch(/already a path called Go \([\d.]+ s now, [\d.]+ s new\)\. Replace\?/);
      answer = { replace: true };
      expect((await replace()).text).toMatch(/Saved Go/);
      expect(claude.questions).toHaveLength(3);
      expect(await readFile(file, "utf8")).not.toBe(before);
    } finally {
      await claude.close();
    }
  });
});

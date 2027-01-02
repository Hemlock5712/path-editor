// Events from FRC Vision Scout, kept on this computer, and what Claude gets of them. How a match is read is tested in the app.
import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_FIELD as FIELD } from "../../app/src/model/project.ts";
import { EVENT_ZIP as zip } from "../../app/test/madeUpEvent.ts";
import { VisionScout } from "../src/visionScout.ts";
import { startClaude } from "./claude.ts";

describe("fetching an event", async () => {
  const root = await mkdtemp(join(tmpdir(), "myelin-scout-"));
  afterAll(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  it("asks once, then again when it is old, and keeps what it had when that fails", async () => {
    const asked: (string | undefined)[] = [];
    let answer = () => new Response(new Uint8Array(zip), { headers: { "last-modified": "Wed, 30 Dec 2026 03:31:00 GMT" } });
    const get = (async (url: string, init: { headers: Record<string, string> }) => {
      expect(url).toBe("https://data.frcscout.app/downloads/2026fake.zip");
      asked.push(init.headers["If-Modified-Since"]);
      return answer();
    }) as unknown as typeof fetch;
    const folder = join(root, "kept");
    const scout = new VisionScout(folder, get);
    const [a, b] = await Promise.all([scout.event("2026fake", FIELD), scout.event(" 2026FAKE ", FIELD)]);
    expect([a.runs.length, b.runs.length, asked]).toEqual([6, 6, [undefined]]);
    expect(await new VisionScout(folder, get).event("2026fake", FIELD)).toEqual(a);
    expect([asked.length, await readdir(folder)]).toEqual([1, ["2026fake.json"]]);
    const old = new Date(Date.now() - 24 * 3600 * 1000);
    await utimes(join(folder, "2026fake.json"), old, old);
    answer = () => new Response(null, { status: 500 });
    expect(await scout.event("2026fake", FIELD)).toEqual(a);
    answer = () => new Response(null, { status: 304 });
    expect(await scout.event("2026fake", FIELD)).toEqual(a);
    expect(asked.slice(1)).toEqual(["Wed, 30 Dec 2026 03:31:00 GMT", "Wed, 30 Dec 2026 03:31:00 GMT"]);
  });

  it("says what is wrong: another year, no such event, no internet, or a slow one", async () => {
    const say = (given: string, answer: () => Promise<Response>, wait?: number) => new VisionScout(join(root, "none"), answer as unknown as typeof fetch, wait).event(given, FIELD).then(() => "", (e: Error) => e.message);
    const missing = async () => new Response(null, { status: 404 });
    expect(await say("2025mimas", missing)).toMatch(/isn't from 2026/);
    expect(await say("../2026x", missing)).toMatch(/isn't an event's code/);
    expect(await say("2026nope", missing)).toMatch(/has no data for 2026nope/);
    expect(await say("2026nope", () => Promise.reject(new Error("x")))).toMatch(/can't be reached/);
    expect(await say("2026nope", () => new Promise(() => {}), 10)).toMatch(/still downloading/);
  });

  it("gives Claude autos to plan beside by their ids", async () => {
    const home = join(root, "home");
    await new VisionScout(join(home, "vision-scout"), (async () => new Response(new Uint8Array(zip))) as unknown as typeof fetch).event("2026fake", FIELD);
    const claude = await startClaude({ home, cwd: root });
    try {
      expect((await claude.call("scouted_autos", { event: "2026fake" })).text).toMatch(/Teams with an auto seen: 99901, 99902, 99903\./);
      // every team in one table, whole matches and not only autos
      const table = await claude.call("team_map", { event: "2026fake" });
      expect([table.isError, ...["99901", "99902", "99903"].map((t) => new RegExp(`\\| ${t} \\|`).test(table.text)), /Not tracked: climbing/.test(table.text)]).toEqual([false, true, true, true, true]);
      const { text } = await claude.call("scouted_autos", { event: "2026fake", teams: [99901, "99999"] });
      expect(text).toMatch(/\[2026fake\/99901\/qm\d\] run 3 times \(qm1, qm2, qm3\), 1 of them from the other side: from about the \w+ trench start; picks up at .*middle/);
      expect(text).toMatch(/99999: no auto seen/);
      const id = /\[(2026fake\/99901\/qm\d)\]/.exec(text)![1]!;
      const beside = await claude.call("find_route", { limit_seconds: 12, partners: [{ name: "99901", scouted: id }] });
      expect([beside.isError, /99901/.test(beside.text)]).toEqual([false, true]);
      const alliance = await claude.call("plan_alliance", { limit_seconds: 12, robots: [{ name: "us", ours: true, new_auto: true }, { name: "99901", new_auto: false, scouted: id }] });
      expect(alliance.isError).toBe(false);
      // as they have them: 99901 and 99903 run the same auto from the same place
      const same = (await claude.call("compare_autos", { event: "2026fake", robots: [{ autos: [id], side: "as_run" }, { teams: [99903], side: "as_run" }] })).text;
      expect(same).toMatch(/1 combination .*: 0 clear, 0 close .*, 0 touch .*, 1 collide for longer\./);
      expect(same).toMatch(/99901 and 99903 start in the same place/);
      expect(same).toMatch(/If 99901 runs its auto from the other side, they don't/);
      const waits = (await claude.call("compare_autos", { event: "2026fake", robots: [{ autos: [id], side: "as_run" }, { teams: [99903], side: "as_run", wait: 4 }] })).text;
      expect(waits).toMatch(/99903 after 4 s \[2026fake/);
      // who fits with one of ours, the best for each team
      const open = (await claude.call("compare_autos", { event: "2026fake", robots: [{ autos: [id] }, {}] })).text;
      expect(open).toMatch(/The best for each set of teams, by fuel:\n1\. About \d+ fuel/);
      expect(open).toMatch(/99903 \(mirrored\) \[2026fake/);
      expect(open).not.toMatch(/99901 and 99901/);
      expect((await claude.call("compare_autos", { event: "2026fake", robots: [{ autos: [id] }, {}], leave_out: [99903] })).text).not.toMatch(/99903/);
      const given = (await claude.call("compare_autos", { robots: [{ autos: [id], side: "as_run" }, { teams: ["7"], path: [[0, -4.7, -3.4, 0.1], [20, -4.7, -3.4, 0.1]], fuel: 8 }] })).text;
      expect(given).toMatch(/1 clear.*7 \[7 as given\], as given, 8 fuel/s);
      expect((await claude.call("compare_autos", { robots: [{ teams: [99901] }, {}] })).text).toMatch(/Which event\?/);
      expect((await claude.call("compare_autos", { event: "2026fake", robots: [{ teams: [99901], min_runs: 9 }, {}] })).text).toMatch(/No auto to use for 99901 run 9 times or more/);
      expect((await claude.call("find_route", { partners: [{ name: "x", scouted: "2026fake/99901/qm77" }] })).text).toMatch(/There is no scouted auto/);
      expect((await claude.call("find_route", { partners: [{ name: "x" }] })).text).toMatch(/needs its auto/);
    } finally {
      await claude.close();
    }
  }, 90_000);
});

// The live link to the Plan page, with a stand-in for the page: the same requests state/claude.ts makes.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_FIELD, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS } from "../../app/src/model/project.ts";
import { version } from "../package.json";
import { DEFAULT_BOARD, PROTOCOL, type Board, type PageState } from "../../app/src/plan/board.ts";
import type { Setup } from "../../app/src/plan/setup.ts";
import { pack, unpack, type ViewData } from "../../app/src/plan/wire.ts";
import { startClaude } from "./claude.ts";

const SITE = "https://paths.frc5712.com";
let root = "";
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "myelin-link-"));
});
afterAll(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });

const soon = <T>(fn: () => T | Promise<T>) => vi.waitFor(fn, { timeout: 15_000, interval: 50 });

async function openPage(port: number) {
  const got: { event: string; data: any }[] = [];
  const stop = new AbortController();
  const a = await fetch(`http://127.0.0.1:${port}/events`, { headers: { origin: SITE }, signal: stop.signal });
  expect(a.headers.get("access-control-allow-origin")).toBe(SITE);
  void (async () => {
    let left = "";
    for await (const part of a.body!.pipeThrough(new TextDecoderStream())) {
      left += part;
      for (let end = left.indexOf("\n\n"); end >= 0; end = left.indexOf("\n\n")) {
        const [event, data] = left.slice(0, end).split("\n").map((l) => l.slice(l.indexOf(": ") + 2));
        got.push({ event: event!, data: unpack(data!) });
        left = left.slice(end + 2);
      }
    }
  })().catch(() => {});
  const last = (event: string) => got.filter((g) => g.event === event).at(-1)?.data;
  return {
    got,
    last,
    close: () => stop.abort(),
    async send(board: Partial<Board>, more: Partial<NonNullable<PageState["project"]>> = {}, event: string | null = null) {
      const project = { robot: DEFAULT_ROBOT_SETTINGS, field: DEFAULT_FIELD, settings: DEFAULT_SETTINGS, namedPoints: [], label: "Practice", alliance: "blue" as const, ...more };
      const state: PageState = { protocol: PROTOCOL, board: { ...DEFAULT_BOARD, rev: Date.now(), ...board }, project, looking: null, event };
      return (await fetch(`http://127.0.0.1:${port}/page`, { method: "POST", headers: { origin: SITE, "content-type": "application/json" }, body: pack(state) })).status;
    },
  };
}

describe("the link to the Plan page", () => {
  it("plans with what the page has, shows it there, and carries on through whichever copy is left", async () => {
    const port = await freePort();
    const options = { home: join(root, "two"), cwd: root, port };
    const still = Array.from({ length: 160 }, () => [-600, 0]).flat();
    const event = { kept: 5, results: [], event: "2026fake", changed: "Wed, 30 Dec 2026 03:31:00 GMT", matches: 1, left: [], runs: [], drives: ["99901", "99902"].map((team) => ({ team, match: "qm1", alliance: "red", at: 0, cm: still, shots: [], fuel: { auto: null, teleop: null } })) };
    await mkdir(join(options.home, "vision-scout"), { recursive: true });
    await writeFile(join(options.home, "vision-scout", "2026fake.json"), JSON.stringify(event));
    const first = await startClaude(options);
    await soon(async () => expect((await fetch(`http://127.0.0.1:${port}/status`)).ok).toBe(true));
    const second = await startClaude(options);
    try {
      expect((await second.call("see_plan_page")).text).toMatch(/No Plan page is connected/);
      const page = await openPage(port);
      await soon(() => expect(page.last("hello")).toBe(PROTOCOL));
      expect(page.got.slice(0, 2)).toMatchObject([{ event: "version", data: version }, { event: "hello" }]);
      expect(await page.send({ pickupSeconds: 2, scoreSeconds: 3, answers: { driveGearRatio: 5.5 } })).toBe(204);

      // the copy without the port: it knows the page through the files
      const seen = await second.call("see_plan_page");
      expect(seen.text).toMatch(/from the Plan page, Practice, with the user's answers in.*5\.50:1/);
      expect(seen.text).toContain("2 s to pick up, 3 s to score");
      const found = await second.call("find_cycles", { score: ["upper shot"], pickup: [{ name: "our spot", x: 0.5, y: 2, headingDegrees: 90 }] });
      expect(found.text.split("\n").filter((l) => /^\d+\. /.test(l))).toHaveLength(1);
      expect(found.text).toMatch(/on their Plan page/);
      const view = await soon(() => {
        const v = page.last("view") as { id: string; data: ViewData } | undefined;
        expect(v).toBeDefined();
        return v!;
      });
      expect(found.text).toContain(view.id);
      expect(view.data.view.alliance).toBe("blue");
      expect(view.data.project.robot.config.driveGearRatio).toBe(5.5);
      const [leg] = view.data.items[0]!.legs;
      const end = leg!.path.spec.waypoints.at(-1)!;
      expect([end.xMeters, end.yMeters]).toEqual([0.5, 2]);
      expect([leg!.then?.seconds, view.data.items[0]!.legs[1]!.then?.seconds]).toEqual([2, 3]);
      expect(page.got.some((g) => g.event === "busy" && typeof g.data === "string")).toBe(true);
      expect(page.last("busy")).toBeNull();

      // a page that connects later gets the plan once, or a second copy would stop what the user does with it
      const late = await openPage(port);
      await soon(() => expect(late.last("view")?.id).toBe(view.id));
      await new Promise((done) => setTimeout(done, 800));
      expect(late.got.filter((g) => g.event === "view")).toHaveLength(1);
      late.close();

      // what Claude changes reaches the page, and an older page state doesn't undo it
      await second.call("describe_robot", { fits_trench: true });
      await soon(() => expect(page.last("board").answers).toEqual({ driveGearRatio: 5.5, fitsTrench: true }));
      await page.send({ rev: 5 });
      expect((await second.call("see_plan_page")).text).toMatch(/fits the trench/);

      // two asked for at once both reach the Alliances view, in order
      await page.send({}, {}, "2026fake");
      const [who, drawn] = await Promise.all([
        second.call("set_up_alliances", { part: "teleop", theirs: [{ team: 99901, wait: 2 }], show: "shots", only: [99901] }),
        second.call("set_up_alliances", { part: "teleop", draw: [{ kind: "circle", points: [[-6, 1]], from_their_end: true, text: "Block here" }] }),
      ]);
      expect(who.text).toMatch(/in Alliances at 2026fake, Teleop/);
      expect(drawn.text).toMatch(/1 drawing in pink/);
      const setups = await soon(() => {
        const all = page.last("alliances") as Setup[] | undefined;
        expect(all).toHaveLength(2);
        return [...all!].sort((a, b) => a.marks.length - b.marks.length);
      });
      expect(setups[0]).toMatchObject({ event: "2026fake", show: "shots", lineup: { theirs: [{ team: "99901", auto: null, mirrored: false, wait: 2 }] }, off: ["99902"] });
      expect(setups[0]!.lineup.ours).toBeUndefined();
      expect(setups[1]!.marks).toMatchObject([{ by: "claude", kind: "circle", points: [[6, -1]], text: "Block here" }]);
      expect(setups[0]!.at).not.toBe(setups[1]!.at);
      for (const [wrong, says] of [[{ ours: [{ team: 1 }] }, /1 wasn't seen at 2026fake/], [{ ours: [{ team: 99901, auto: "x" }] }, /no auto x/], [{ draw: [{ kind: "circle", points: [[60, 0]] }] }, /isn't on the field/], [{ draw: [{ kind: "arrow", points: [[0, 0]] }] }, /two points/]] as const) {
        const no = await second.call("set_up_alliances", { part: "auto", ...wrong });
        expect([no.isError, no.text]).toEqual([true, expect.stringMatching(says)]);
      }

      // an error leaves nothing saying Claude is busy
      expect((await second.call("find_route", { stops: [{ at: "moon" }, { at: "depot" }] })).isError).toBe(true);
      await soon(() => expect(page.last("busy")).toBeNull());

      // the copy with the port ends: the other takes over
      page.close();
      await first.close();
      await soon(async () => expect((await fetch(`http://127.0.0.1:${port}/status`)).ok).toBe(true));
      const again = await openPage(port);
      await soon(() => expect(again.last("view")?.id).toBe(view.id));
      await new Promise((done) => setTimeout(done, 800));
      expect(again.got.filter((g) => g.event === "view")).toHaveLength(1);
      again.close();
      await soon(async () => expect((await second.call("see_plan_page")).text).toMatch(/No Plan page is connected/));
    } finally {
      await Promise.all([first.close(), second.close()]);
    }
  });

  it("keeps the user's spots with no page or project, and gives them to a page that opens later", async () => {
    const port = await freePort();
    const options = { home: join(root, "spots"), cwd: root, port };
    const first = await startClaude(options);
    expect((await first.call("edit_spots", { changes: [{ name: "Steal 1", for: "pickup", x: "blue depot", y: 1, heading_degrees: 180 }] })).text).toMatch(/"Steal 1" \(pickup\) at 7\.60, 1\.00, facing 180/);
    await first.close();

    const claude = await startClaude(options);
    try {
      expect((await claude.call("look_at_field")).text).toMatch(/"Steal 1" \(pickup\) at 7\.60, 1\.00/);
      await soon(async () => expect((await fetch(`http://127.0.0.1:${port}/status`)).ok).toBe(true));
      const page = await openPage(port);
      await soon(() => expect(page.last("board").spots.at(-1)).toMatchObject({ name: "Steal 1" }));

      // a page with a project open: its points are the spots, and a change goes to it by name
      const points = [{ id: "a", name: "Ours", x: 1, y: 1, heading: 0 }];
      await page.send({}, { namedPoints: points });
      expect((await claude.call("edit_spots", { changes: [{ name: "ours", by_y: 0.5 }, { name: "New", x: 2, y: "ours" }] })).text).toMatch(/In Practice on the Plan page/);
      await soon(() => expect(page.last("board").points).toMatchObject({ of: "Practice", list: [{ id: "a", y: 1.5 }, { name: "New", y: 1.5 }] }));
      expect((await claude.call("edit_spots", { changes: [{ name: "New", remove: true }] })).text).toMatch(/Their spots: "Ours"/);
      expect((await claude.call("edit_spots", { changes: [{ name: "Steal 1", remove: true }] })).isError).toBe(true);
      page.close();
    } finally {
      await claude.close();
    }
  });

  it("finds the most fuel in the time", async () => {
    const claude = await startClaude({ home: join(root, "auto"), cwd: root });
    try {
      const a = await claude.call("find_route", { limit_seconds: 14 });
      expect(a.isError).toBe(false);
      const whole = Number(/([\d.]+) s in all/.exec(a.text)![1]);
      expect(whole).toBeLessThanOrEqual(14);
      expect(a.text).toMatch(/later trips' are less sure/);
      // it has a way from every start
      expect(a.text).not.toMatch(/no clear way/);
      const late = (await claude.call("find_route", { limit_seconds: 2 })).text;
      expect(late).toMatch(/Too long for 2 s.*It isn't done in the time, so no fuel is counted\./);
      // blue's spots are only for asking for by name
      const any = await claude.call("find_route", { stops: [{ at: "upper shot" }, { at: "any pickup" }, { at: "any pickup" }], no_repeats: true });
      expect([any.isError, /blue (?!alliance)/.test(any.text.split("Robot (")[0]!)]).toEqual([false, false]);
      const shorter = await claude.call("find_route", { limit_seconds: 7 });
      const fuel = (t: string) => Number(/about (\d+) fuel: 8 it starts with/.exec(t)![1]);
      expect(fuel(shorter.text)).toBeLessThan(fuel(a.text));
      // at 4.6 a second it can't have shot a whole 60
      expect(fuel(a.text)).toBeLessThan(14 * 4.6);
      expect(a.text).toMatch(/assumed our robot holds 60/);
      const quick = (await claude.call("find_route", { limit_seconds: 14, hopper: 40, pickup_seconds: 1, score_seconds: 1 })).text;
      expect(quick).toMatch(/8 it starts with, then (32|40) \+ 40/);
    } finally {
      await claude.close();
    }
  });

  it("answers only Myelin's own pages, at its own address", async () => {
    const port = await freePort();
    const claude = await startClaude({ home: join(root, "guard"), cwd: root, port });
    try {
      await soon(async () => expect((await fetch(`http://127.0.0.1:${port}/status`)).ok).toBe(true));
      const ask = (method: string, path: string, headers: Record<string, string>) =>
        new Promise<number>((done, fail) => {
          const q = request({ host: "127.0.0.1", port, method, path, headers }, (a) => (a.destroy(), done(a.statusCode!)));
          q.on("error", fail);
          q.end();
        });
      for (const origin of ["https://evil.example", "https://paths.frc5712.com.evil.example", "https://xpaths.frc5712.com", "http://localhost.evil.example", "null"]) {
        expect(await ask("GET", "/events", { origin }), origin).toBe(403);
        expect(await ask("POST", "/page", { origin }), origin).toBe(403);
        expect(await ask("OPTIONS", "/page", { origin }), origin).toBe(403);
      }
      expect(await ask("GET", "/events", {})).toBe(403);
      expect(await ask("GET", "/events", { origin: SITE, host: `evil.example:${port}` })).toBe(403);
      expect(await ask("OPTIONS", "/page", { origin: SITE })).toBe(204);
      for (const origin of [SITE, "http://localhost:5173", "http://127.0.0.1:5712", "tauri://localhost", "http://tauri.localhost"]) expect(await ask("GET", "/events", { origin }), origin).toBe(200);
      expect(await ask("POST", "/page", { origin: SITE })).toBe(400);
    } finally {
      await claude.close();
    }
  });
});

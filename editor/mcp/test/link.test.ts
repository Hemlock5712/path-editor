// The live link to the Plan page, with a stand-in for the page: the same requests state/claude.ts makes.
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_FIELD, DEFAULT_ROBOT_SETTINGS, DEFAULT_SETTINGS } from "../../app/src/model/project.ts";
import { DEFAULT_BOARD, PROTOCOL, type Board, type PageState } from "../../app/src/plan/board.ts";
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
    async send(board: Partial<Board>, more: Partial<NonNullable<PageState["project"]>> = {}) {
      const project = { robot: DEFAULT_ROBOT_SETTINGS, field: DEFAULT_FIELD, settings: DEFAULT_SETTINGS, namedPoints: [], label: "Practice", alliance: "red" as const, ...more };
      const state: PageState = { protocol: PROTOCOL, board: { ...DEFAULT_BOARD, rev: Date.now(), ...board }, project, looking: null };
      return (await fetch(`http://127.0.0.1:${port}/page`, { method: "POST", headers: { origin: SITE, "content-type": "application/json" }, body: pack(state) })).status;
    },
  };
}

describe("the link to the Plan page", () => {
  it("plans with what the page has, shows it there, and carries on through whichever copy is left", async () => {
    const port = await freePort();
    const options = { home: join(root, "two"), cwd: root, port };
    const first = await startClaude(options);
    await soon(async () => expect((await fetch(`http://127.0.0.1:${port}/status`)).ok).toBe(true));
    const second = await startClaude(options);
    try {
      expect((await second.call("see_plan_page")).text).toMatch(/No Plan page is connected/);
      const page = await openPage(port);
      await soon(() => expect(page.last("hello")).toBe(PROTOCOL));
      const ticks = Object.fromEntries(["lower shot", "front shot", "lower middle", "middle", "depot", "outpost"].map((s) => [s, false]));
      expect(await page.send({ ticks, pickupSeconds: 2, scoreSeconds: 3, answers: { driveGearRatio: 5.5 }, moved: { "upper middle": { x: 0.5, y: 2, headingDegrees: 90 } } })).toBe(204);

      // the copy without the port: it knows the page through the files
      const seen = await second.call("see_plan_page");
      expect(seen.text).toMatch(/from the Plan page, Practice, with the user's answers in.*5\.50:1/);
      expect(seen.text).toContain('Scores from: "upper shot". Picks up at: "upper middle" (moved to 0.50, 2.00 m, facing 90 degrees)');
      const found = await second.call("find_cycles");
      expect(found.text.split("\n").filter((l) => /^\d+\. /.test(l))).toHaveLength(1);
      expect(found.text).toMatch(/on their Plan page/);
      const view = await soon(() => {
        const v = page.last("view") as { id: string; data: ViewData } | undefined;
        expect(v).toBeDefined();
        return v!;
      });
      expect(found.text).toContain(view.id);
      expect(view.data.view.alliance).toBe("red");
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
      await second.call("describe_robot", { height_inches: 21 });
      await soon(() => expect(page.last("board").answers).toEqual({ driveGearRatio: 5.5, heightInches: 21 }));
      await page.send({ rev: 5 });
      expect((await second.call("see_plan_page")).text).toMatch(/21 in tall/);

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

  it("finds the most pickups that fit in the time", async () => {
    const claude = await startClaude({ home: join(root, "auto"), cwd: root });
    try {
      const a = await claude.call("find_route", { limit_seconds: 14 });
      expect(a.isError).toBe(false);
      const whole = Number(/([\d.]+) s in all/.exec(a.text)![1]);
      expect(whole).toBeLessThanOrEqual(14);
      const shorter = await claude.call("find_route", { limit_seconds: 7 });
      const stops = (t: string) => t.split("\n").find((l) => l.startsWith("1. "))!.split(">").length;
      expect(stops(shorter.text)).toBeLessThan(stops(a.text));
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

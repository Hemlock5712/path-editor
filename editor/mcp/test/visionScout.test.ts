// FRC Vision Scout's files, made up: the shape of theirs, with teams that don't exist.
import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_FIELD as FIELD } from "../../app/src/model/project.ts";
import { autosOf, eventFrom, matchIn, VisionScout, type Frames, type Meta } from "../src/visionScout.ts";
import { startClaude } from "./claude.ts";

const FPS = 30;
const START = 60;
const [L, W] = [FIELD.lengthMeters, FIELD.widthMeters];
type XY = readonly [number, number];
type Auto = (t: number) => XY;

/** From the upper trench start through the trench, to the middle and back, in the robot's own frame. */
const through = (side: number): Auto => (t) => {
  const stops: readonly (readonly [number, number, number])[] = [[0, -4.7, 3.4], [3, 0, 3.4], [5, 0, 2], [8, 0, 3.4], [11, -4.7, 3.4], [13, -6, 1.5], [99, -6, 1.5]];
  const i = stops.findIndex((s) => s[0] > t) - 1;
  const [a, b] = [stops[i]!, stops[i + 1]!];
  const k = (t - a[0]) / (b[0] - a[0]);
  return [a[1] + k * (b[1] - a[1]), side * (a[2] + k * (b[2] - a[2]))];
};

interface Robot { readonly team: string | null; readonly red: boolean; readonly auto: Auto; readonly seen?: (t: number) => boolean; readonly id?: string; readonly shots?: readonly number[] }
/** One nobody could name, going round and round: its turns say which way the field runs. */
const turning: Robot = { team: null, red: false, auto: (t) => [-4 + Math.cos(t), Math.sin(t)] };
function match(id: string, named: readonly Robot[], { flipped = false, time = 1 } = {}): [Meta, Frames] {
  const robots = [...named, turning];
  const count = 21 * FPS;
  const slots = robots.map((r, i) => [`${r.red ? "R" : "B"}${i + 1}`, r] as const);
  const meta: Meta = {
    id: `2026fake_${id}`, fps: FPS, events: { match_start: START + 40, auto_end: START + 20 * FPS },
    robots: Object.fromEntries(slots.map(([slot, r]) => [slot, { team: r.team, alliance: r.red ? "red" : "blue" }])),
    tables: { robot_fuel: slots.map(([slot]) => ({ slot, period: "auto", fuel_est: 20, fuel_low: 10, fuel_high: 30 })) },
    tba: { time },
  };
  const tracks = Object.fromEntries(slots.map(([slot, r]) => {
    const at = Array.from({ length: count }, (_, i): XY => {
      const [x, y] = r.auto(i / FPS);
      return r.red ? [L / 2 - x, W / 2 - y] : [L / 2 + x, W / 2 + y];
    });
    const status = at.map((_, i) => (r.seen && !r.seen(i / FPS) ? "c" : "d")).join("");
    // a picture from above with v down
    return [slot, { x: at.map((p) => p[0]), y: at.map((p) => (flipped ? W - p[1] : p[1])), u: at.map((p) => 100 * p[0]), v: at.map((p) => -100 * p[1]), status, id_state: (r.id ?? "C").repeat(count) }];
  }));
  return [meta, {
    tracks_f0: START, tracks,
    overlay: { timer_s: Array.from({ length: 19 }, (_, i) => [START + (i + 1) * FPS, 19 - i] as const) },
    launches: { fields: ["launch_frame", "slot", "target"], rows: slots.flatMap(([slot, r]) => (r.shots ?? []).map((t) => [START + t * FPS, slot, "own_hub"])) },
  }];
}

/** A zip of these files, as theirs is. */
function zipOf(files: Record<string, unknown>): Buffer {
  const [local, central]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  for (const [name, value] of Object.entries(files)) {
    const [n, raw] = [Buffer.from(name), Buffer.from(JSON.stringify(value))];
    const data = deflateRawSync(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(8, 8); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42);
    local.push(head, n, data);
    central.push(entry, n);
    at += 30 + n.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(at, 16);
  return Buffer.concat([...local, ...central, end]);
}
const eventZip = (matches: readonly (readonly [Meta, Frames])[]) => zipOf(Object.fromEntries(matches.flatMap(([m, f]) => [[`2026fake/${m.id}/meta.json`, m], [`2026fake/${m.id}/frames.json`, f]])));
/** The autos in a match. */
const runsIn = (m: Meta, f: Frames) => {
  const found = matchIn(m, f, FIELD);
  return typeof found === "string" ? found : found.runs;
};
const still: Auto = () => [-4.7, -1.3];

const MATCHES = [
  match("qm1", [{ team: "99901", red: true, auto: through(1), shots: [13.5, 14, 14.5, 18] }, { team: "99902", red: false, auto: still }], { time: 1 }),
  match("qm2", [{ team: "99901", red: false, auto: through(1), shots: [13.5, 14, 14.5, 18] }], { time: 2 }),
  match("qm3", [{ team: "99901", red: true, auto: through(-1) }], { time: 3 }),
  match("qm4", [{ team: "99901", red: true, auto: still }, { team: "99903", red: false, auto: through(1) }], { time: 4 }),
];

describe("FRC Vision Scout's matches", () => {
  it("come out in the robot's own frame, whichever side it was on, by the clock on screen", () => {
    const runs = [MATCHES[0]!, MATCHES[1]!].map(([m, f]) => (runsIn(m, f) as Exclude<ReturnType<typeof runsIn>, string>)[0]!);
    for (const r of runs) {
      expect(r.path[0]).toEqual([0, -4.7, 3.4, 0.4]);
      for (const [t, x, y] of r.path) expect(Math.hypot(x - through(1)(t)[0], y - through(1)(t)[1])).toBeLessThan(0.06);
      expect([r.trench, r.bump]).toEqual([2, 0]);
      // 20 over four shots, in two goes
      expect(r.fuel).toEqual([[13.5, 14.5, 15, 7.5, 22.5], [18, 18, 5, 2.5, 7.5]]);
    }
  });

  it("leave out robots nobody is sure of, and a field that runs the other way", () => {
    const [m, f] = match("qm9", [{ team: "99904", red: true, auto: through(1), id: "U" }, { team: null, red: false, auto: through(1) }, { team: "99905", red: false, auto: through(1), seen: (t) => t < 5 }]);
    expect(runsIn(m, f)).toEqual([]);
    expect(runsIn(...match("qm9", [{ team: "99904", red: true, auto: through(1) }], { flipped: true }))).toBe("no telling which way its field runs");
  });

  it("keep a stretch nobody saw as a hole, and are less sure of a start that was filled in", () => {
    const [m, f] = match("qm9", [{ team: "99904", red: true, auto: through(1), seen: (t) => t > 0.8 && !(t > 6 && t < 9) }]);
    const [r] = runsIn(m, f) as Exclude<ReturnType<typeof runsIn>, string>;
    expect(r!.path[0]![3]).toBeGreaterThan(1.5);
    expect(r!.path.some(([t]) => t > 6.1 && t < 8.9)).toBe(false);
  });

  it("keep the whole match of each named robot, with its shots, the same from either side", () => {
    const [red, blue] = [MATCHES[0]!, MATCHES[1]!].map(([m, f]) => (matchIn(m, f, FIELD) as Exclude<ReturnType<typeof matchIn>, string>).drives);
    expect(red!.map((d) => d.team)).toEqual(["99901", "99902"]);
    expect(red![0]!.cm.slice(0, 2)).toEqual([-470, 340]);
    expect(red![0]!.cm.length).toBe(2 * 42); // 21 s of video
    expect(red![0]!.shots).toEqual([[27, 1, 0], [28, 1, 0], [29, 1, 0], [36, 1, 0]]);
    red![0]!.cm.forEach((v, i) => expect(Math.abs(v! - blue![0]!.cm[i]!)).toBeLessThanOrEqual(1));
  });

  it("are put together by auto, the other side's with it", () => {
    const event = eventFrom("2026fake", eventZip(MATCHES), "", FIELD);
    expect([event.matches, event.left]).toEqual([4, []]);
    const [most, ...rest] = autosOf(event, "99901");
    expect(most).toMatchObject({ matches: ["qm1", "qm2", "qm3"], mirrored: 1, getsThrough: { trench: { seen: "yes", times: 6 }, bump: { seen: "unsure", times: 0 } } });
    expect(rest.map((a) => a.matches)).toEqual([["qm4"]]);
    expect(autosOf(event, "1")).toEqual([]);
  });

  it("score the average of both sides, and go as another run did where nobody saw them", () => {
    const run = (name: string, flip: number, fuel: number, hidden: boolean) => ({
      team: "7", match: name, alliance: "red" as const, at: Number(name.slice(2)), trench: 0, bump: 0, fuel: [[5, 6, fuel, fuel, fuel]] as const,
      // out to the middle and back, curving round the hub
      path: Array.from({ length: 41 }, (_, i) => i / 2).filter((t) => !hidden || t <= 8 || t >= 13).map((t) => [t, -4.7 + 4 * Math.sin((Math.PI * t) / 20), flip * (3 - 2 * Math.sin((Math.PI * t) / 10)), 0.4] as const),
    });
    const [auto, ...rest] = autosOf({ kept: 3, event: "2026fake", changed: "", matches: 3, left: [], drives: [], runs: [run("qm1", -1, 100, false), run("qm2", 1, 40, true), run("qm3", 1, 40, true)] }, "7");
    expect(rest).toEqual([]);
    expect(auto).toMatchObject({ mirrored: 1, scored: { mid: 60, low: 40, high: 100 } });
    const at = auto!.path.find(([t]) => t === 10.5)!;
    expect(at[1]).toBeCloseTo(-4.7 + 4 * Math.sin((Math.PI * 10.5) / 20), 1);
    expect(Math.max(...auto!.path.slice(1).map((p, i) => p[0]! - auto!.path[i]![0]!))).toBeLessThanOrEqual(0.5);
  });
});

describe("fetching an event", async () => {
  const root = await mkdtemp(join(tmpdir(), "myelin-scout-"));
  afterAll(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const zip = eventZip(MATCHES);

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

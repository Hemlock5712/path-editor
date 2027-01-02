// Any team's matches from FRC Vision Scout (https://frcscout.app/data): robots tracked in match video, one zip per event, free
// to use and with no sign-in. What is known of its files is all here. Their fuel numbers are estimates, and how far its
// positions are off isn't published.

import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { FieldDoc } from "../../app/src/model/project.ts";
import { partnerAt, UNSEEN_SECONDS, type Burst, type PartnerPoint } from "../../app/src/plan/partners.ts";
import { AUTO_SECONDS, DRIVE_STEP, type Drive } from "../../app/src/plan/teamMap.ts";
import { startLineOf } from "../../app/src/plan/startLine.ts";
import { SEASON } from "../../app/src/season/current.ts";

const urlOf = (event: string) => `https://data.frcscout.app/downloads/${event}.zip`;
/** Raised when what is kept of an event changes. */
const KEPT_AS = 3;
/** Matches are added and done again while an event is on. */
const FRESH_MS = 6 * 60 * 60 * 1000;
/** A tool call waits this long for a download, then says to ask again: some apps give a tool a minute. */
const WAIT_MS = 45_000;
/** Points are this far apart, seconds. */
const STEP = 0.5;
/** Taken as how far off a seen position is, metres. At Mason three teams' runs were 0.3 to 0.5 from a second tracking of the same auto. */
const OFF = 0.4;
/** Before it was first seen it may have moved this fast, m/s. */
const UNSEEN_SPEED = 2;
/** Shots further apart than this are two bursts, seconds. */
const BURST_GAP = 1.5;
/** Two runs this near each other on average, metres, where both were seen, are the same auto, from either side. At 1, 254's from its two sides at
 *  Curie were two autos, 77 and 103 fuel. */
const SAME = 1.3;

/** One robot's auto in one match, and how it crossed the field in all of it. */
export interface Run {
  readonly team: string;
  readonly match: string;
  readonly alliance: "red" | "blue";
  /** Unix seconds; 0 when not known. */
  readonly at: number;
  /** [seconds, x, y, off], metres from the field's centre with its own wall at -x. */
  readonly path: readonly (readonly [number, number, number, number])[];
  /** What it scored each time it shot, [from, to, scored, low, high]; null when its shots weren't tracked. */
  readonly fuel: readonly (readonly [number, number, number, number, number])[] | null;
  readonly trench: number;
  readonly bump: number;
}

/** One auto a team ran, in one match or more. */
export interface ScoutedAuto {
  readonly id: string;
  readonly team: string;
  readonly matches: readonly string[];
  /** How many of them were run from the other side. */
  readonly mirrored: number;
  readonly path: number[][];
  readonly fuel: Burst[];
  /** What it scored: the average of its runs from either side, with the least and the most; of one run, their own range. Null when no shots were tracked. */
  readonly scored: { readonly mid: number; readonly low: number; readonly high: number } | null;
  readonly getsThrough: Record<"trench" | "bump", { seen: "yes" | "rarely" | "unsure"; times: number; inMatches: number }>;
}

// ---------------------------------------------------------------- their files

/** The files of a zip, by name. */
export function unzip(zip: Buffer): Map<string, () => Buffer> {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("the download isn't a whole zip file");
  const files = new Map<string, () => Buffer>();
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    const [how, size, name, extra, comment, start] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)];
    files.set(zip.toString("utf8", at + 46, at + 46 + name), () => {
      const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
      const data = zip.subarray(from, from + size);
      return how === 0 ? data : inflateRawSync(data);
    });
    at += 46 + name + extra + comment;
  }
  return files;
}

/** What is read of a match's meta.json and frames.json. Tracks have one value a video frame, from `tracks_f0` on. */
export interface Meta {
  readonly id: string;
  readonly fps: number;
  readonly events: { readonly match_start: number | null; readonly auto_end: number | null; readonly match_end?: number | null };
  readonly robots: Readonly<Record<string, { readonly team: string | number | null; readonly alliance: "red" | "blue"; readonly doubtful?: boolean }>>;
  readonly teams_schedule?: { readonly red?: readonly number[]; readonly blue?: readonly number[] } | null;
  readonly broadcast_stalls?: { readonly cuts?: readonly unknown[] } | null;
  readonly launches_false_slots?: readonly string[];
  readonly tables: { readonly robot_fuel?: readonly { readonly slot: string; readonly period: string; readonly fuel_est?: number | null; readonly fuel_low?: number | null; readonly fuel_high?: number | null }[] | null };
  readonly tba?: { readonly time?: number | null } | null;
}
type Values = readonly (number | null)[];
export interface Frames {
  readonly tracks_f0: number;
  /** x from the blue wall. u and v: where it is in the picture. pos_state d and v: seen; c: filled in. id_state C and P: its team is sure or likely. */
  readonly tracks: Readonly<Record<string, { readonly x: Values; readonly y: Values; readonly u?: Values; readonly v?: Values; readonly status: string; readonly pos_state?: string; readonly id_state?: string }>>;
  readonly overlay?: { readonly timer_s?: readonly (readonly [number, number | null])[] };
  readonly launches?: { readonly fields: readonly string[]; readonly rows: readonly (readonly unknown[])[] } | null;
}
type Track = Frames["tracks"][string];

const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const median = (of: readonly number[]) => [...of].sort((a, b) => a - b)[Math.floor(of.length / 2)]!;
const seenAt = (t: Track, i: number) => "dv".includes((t.pos_state ?? t.status)[i] ?? "-") && t.x[i] != null && t.y[i] != null;

/** Whether y runs the way ours does: the same turn is seen the other way round in the picture, where v runs down. Their README has it the wrong way. */
function runsOurWay(frames: Frames, fps: number): boolean {
  let [ours, not] = [0, 0];
  const second = Math.round(fps);
  for (const t of Object.values(frames.tracks)) {
    const { x, y, u, v } = t;
    if (!u || !v) continue;
    const turn = (a: Values, b: Values, i: number) => (a[i + second]! - a[i]!) * (b[i + 2 * second]! - b[i]!) - (b[i + second]! - b[i]!) * (a[i + 2 * second]! - a[i]!);
    for (let i = 0; i + 2 * second < x.length; i += second) {
      if (![i, i + second, i + 2 * second].every((k) => seenAt(t, k) && u[k] != null && v[k] != null)) continue;
      const onField = turn(x, y, i);
      if (Math.abs(onField) < 0.5) continue;
      if (onField * turn(u, v, i) < 0) ours++;
      else not++;
    }
  }
  return ours >= 10 && ours > 2 * not;
}

/** What a match's robots whose team is known did, and those of their autos that can be planned beside; or why it can't be used. */
export function matchIn(meta: Meta, frames: Frames, field: FieldDoc): { runs: Run[]; drives: Drive[] } | string {
  const { match_start: start, auto_end: autoEnd } = meta.events;
  if (start === null || autoEnd === null) return "no start of auto";
  if (meta.broadcast_stalls?.cuts?.length) return "its video skips";
  if (!runsOurWay(frames, meta.fps)) return "no telling which way its field runs";
  // the match clock on screen says when auto began better than they do
  const says = (frames.overlay?.timer_s ?? []).flatMap(([f, left]) => (left !== null && left > 0 && left < AUTO_SECONDS && f > start && f < autoEnd ? [f - (AUTO_SECONDS - left) * meta.fps] : []));
  const began = says.length >= 5 ? median(says) : start;
  const f0 = frames.tracks_f0;
  const crossing = SEASON.crossing;
  const line = startLineOf(field);
  const runs: Run[] = [];
  const drives: Drive[] = [];
  for (const [slot, track] of Object.entries(frames.tracks)) {
    const robot = meta.robots[slot];
    if (!robot || robot.team === null || robot.doubtful) continue;
    if (meta.teams_schedule?.[robot.alliance]?.includes(Number(robot.team)) === false) continue;
    const named = (i: number) => "CP".includes(track.id_state?.[i] ?? "-");
    const ownWay = robot.alliance === "blue" ? 1 : -1;
    const at = (i: number) => [ownWay * (track.x[i]! - field.lengthMeters / 2), ownWay * (track.y[i]! - field.widthMeters / 2)] as const;
    /** The place it was seen at nearest to a time, within half a step. */
    const nearest = (t: number, step: number): number | undefined => {
      const middle = Math.round(began + t * meta.fps) - f0;
      for (let d = 0; d <= Math.floor((step / 2) * meta.fps); d++) {
        const i = [middle + d, middle - d].find((k) => k >= 0 && seenAt(track, k) && named(k));
        if (i !== undefined) return i;
      }
      return undefined;
    };
    const who = { team: String(robot.team), match: meta.id.split("_")[1] ?? meta.id, at: meta.tba?.time ?? 0 };

    const over = Math.min(meta.events.match_end ?? Infinity, f0 + track.x.length);
    const cm: (number | null)[] = [];
    for (let t = 0; began + t * meta.fps < over; t += DRIVE_STEP) {
      const i = nearest(t, DRIVE_STEP);
      cm.push(...(i === undefined ? [null, null] : at(i).map((v) => Math.round(100 * v) || 0)));
    }
    if (cm.some((v) => v !== null)) drives.push({ ...who, cm, shots: shotsIn(meta, frames, slot, began, cm.length / 2) });

    const path: [number, number, number, number][] = [];
    for (let t = 0; t <= AUTO_SECONDS; t += STEP) {
      const i = nearest(t, STEP);
      if (i === undefined) continue;
      const [x, y] = at(i);
      const seconds = r2(Math.max(0, (i + f0 - began) / meta.fps));
      if (seconds <= AUTO_SECONDS && seconds > (path.at(-1)?.[0] ?? -1)) path.push([seconds, r2(x), r2(y), OFF]);
    }
    // nobody saw it at the very start: where they take it to have been, and less sure for it
    const first = path[0];
    if (first && first[0] > 0) {
      const i = Math.max(0, Math.round(began) - f0);
      if (track.x[i] != null && track.y[i] != null) path.unshift([0, r2(at(i)[0]), r2(at(i)[1]), r2(OFF + UNSEEN_SPEED * Math.min(first[0], 1))]);
    }
    // seen for less than half of it, or not from the starting line: not an auto to plan beside
    if (path.length < AUTO_SECONDS / STEP / 2 || path[0]![0] > 0 || (line && Math.abs(path[0]![1] - (line.from + line.to) / 2) > 0.6 + path[0]![3])) continue;

    const crossed = { trench: 0, bump: 0 };
    if (crossing) {
      let last: readonly [number, number] | null = null;
      for (let i = 0, since = 0; i < track.x.length; i++, since++) {
        if (!seenAt(track, i) || !named(i)) continue;
        const now = at(i);
        if (last && since < meta.fps / 2) for (const x of [crossing.x, -crossing.x]) if (last[0] < x !== now[0] < x) {
          const out = Math.abs(now[1]);
          // between the two it could be either
          if (Math.abs(out - crossing.bumpTo) > OFF / 2) crossed[out < crossing.bumpTo ? "bump" : "trench"]++;
        }
        [last, since] = [now, 0];
      }
    }
    runs.push({ ...who, alliance: robot.alliance, path, fuel: burstsIn(meta, frames, slot, began), ...crossed });
  }
  return { runs, drives };
}

/** Its shots at its own goal and its passes, by step. Shots nobody could say the purpose of are left out. */
function shotsIn({ fps, launches_false_slots }: Meta, { launches }: Frames, slot: string, began: number, steps: number): Drive["shots"] {
  if (!launches || launches_false_slots?.includes(slot)) return null;
  const [frame, who, target] = ["launch_frame", "slot", "target"].map((f) => launches.fields.indexOf(f)) as [number, number, number];
  const by = new Map<number, [number, number]>();
  for (const l of launches.rows) {
    const kind = ["own_hub", "pass"].indexOf(l[target] as string);
    const step = Math.round(((l[frame] as number) - began) / fps / DRIVE_STEP);
    if (l[who] !== slot || kind < 0 || step < 0 || step >= steps) continue;
    const n = by.get(step) ?? [0, 0];
    n[kind as 0 | 1]++;
    by.set(step, n);
  }
  return [...by].sort((a, b) => a[0] - b[0]).map(([step, [scored, passed]]) => [step, scored, passed] as const);
}

/** When it shot at its own goal in auto, sharing out what they say it scored. */
function burstsIn(meta: Meta, frames: Frames, slot: string, began: number): Run["fuel"] {
  const scored = meta.tables.robot_fuel?.find((f) => f.slot === slot && f.period === "auto");
  const { launches } = frames;
  if (!launches || scored?.fuel_est == null || meta.launches_false_slots?.includes(slot)) return null;
  const [frame, who, target] = ["launch_frame", "slot", "target"].map((f) => launches.fields.indexOf(f)) as [number, number, number];
  const times = launches.rows
    .filter((l) => l[who] === slot && l[target] === "own_hub")
    .map((l) => ((l[frame] as number) - began) / meta.fps)
    .filter((t) => t >= 0 && t <= AUTO_SECONDS)
    .sort((a, b) => a - b);
  // what it scored can't be put to a time
  if (times.length === 0) return scored.fuel_est === 0 ? [] : null;
  const bursts: number[][] = [];
  for (const t of times) {
    const last = bursts.at(-1);
    if (last && t - last.at(-1)! <= BURST_GAP) last.push(t);
    else bursts.push([t]);
  }
  const share = (n: number | null | undefined, b: readonly number[]) => r2(((n ?? scored.fuel_est!) * b.length) / times.length);
  return bursts.map((b) => [r2(b[0]!), r2(b.at(-1)!), share(scored.fuel_est, b), share(scored.fuel_low, b), share(scored.fuel_high, b)] as const);
}

// ---------------------------------------------------------------- an event

export interface EventRuns {
  readonly kept: number;
  readonly event: string;
  /** When theirs was last changed, as they say it. */
  readonly changed: string;
  readonly matches: number;
  /** Matches left out, with why. */
  readonly left: readonly string[];
  readonly runs: readonly Run[];
  /** Every named robot's whole matches. */
  readonly drives: readonly Drive[];
}

export function eventFrom(event: string, zip: Buffer, changed: string, field: FieldDoc): EventRuns {
  const files = unzip(zip);
  const runs: Run[] = [];
  const drives: Drive[] = [];
  const left: string[] = [];
  let matches = 0;
  for (const name of files.keys()) {
    if (!name.endsWith("/meta.json")) continue;
    matches++;
    const frames = files.get(name.replace(/meta\.json$/, "frames.json"));
    const meta = JSON.parse(files.get(name)!().toString()) as Meta;
    const found = frames ? matchIn(meta, JSON.parse(frames().toString()) as Frames, field) : "no tracks";
    if (typeof found === "string") left.push(`${meta.id.split("_")[1] ?? meta.id} (${found})`);
    else {
      runs.push(...found.runs);
      drives.push(...found.drives);
    }
  }
  return { kept: KEPT_AS, event, changed, matches, left, runs, drives };
}

/** Events as they were fetched, kept on this computer with only what is used of them. */
export class VisionScout {
  private readonly fetching = new Map<string, Promise<EventRuns>>();
  constructor(
    readonly folder = join(process.env.MYELIN_HOME ?? join(homedir(), ".myelin"), "vision-scout"),
    private readonly get: typeof fetch = fetch,
    private readonly waitMs = WAIT_MS,
  ) {}

  async event(given: string, field: FieldDoc): Promise<EventRuns> {
    const event = given.trim().toLowerCase();
    if (!/^20\d\d[a-z][a-z0-9]{1,15}$/.test(event)) throw new Error(`"${given}" isn't an event's code. They are as The Blue Alliance has them, such as 2026mimas`);
    if (!event.startsWith(String(SEASON.year))) throw new Error(`${event} isn't from ${SEASON.year}, and Myelin has ${SEASON.year}'s field: autos from another game mean nothing on it`);
    const file = join(this.folder, `${event}.json`);
    const had = await readFile(file, "utf8").then((t) => JSON.parse(t) as EventRuns, () => null);
    const old = had?.kept === KEPT_AS ? had : null;
    if (old && Date.now() - (await stat(file)).mtimeMs < FRESH_MS) return old;
    let made = this.fetching.get(event);
    if (!made) {
      made = this.fetch(event, file, old, field).finally(() => this.fetching.delete(event));
      // it goes on after the call that asked has stopped waiting
      made.catch(() => {});
      this.fetching.set(event, made);
    }
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(`${event} is still downloading: an event is about 40 MB. Ask again in a minute`)), this.waitMs)));
    try {
      return await Promise.race([made, late]);
    } catch (e) {
      if (old) return old;
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetch(event: string, file: string, old: EventRuns | null, field: FieldDoc): Promise<EventRuns> {
    const reply = await this.get(urlOf(event), { headers: old ? { "If-Modified-Since": old.changed } : {} }).catch(() => null);
    if (!reply) throw new Error("FRC Vision Scout can't be reached: is this computer online?");
    if (reply.status === 404 || reply.status === 403) throw new Error(`FRC Vision Scout has no data for ${event}. Its events are at https://frcscout.app/data`);
    if (reply.status !== 304 && !reply.ok) throw new Error(`FRC Vision Scout answered with an error, ${reply.status}`);
    const made = reply.status === 304 && old ? old : eventFrom(event, Buffer.from(await reply.arrayBuffer()), reply.headers.get("last-modified") ?? "", field);
    await mkdir(this.folder, { recursive: true });
    const part = `${file}.${process.pid}.part`;
    await writeFile(part, JSON.stringify(made));
    await rename(part, file);
    return made;
  }
}

// ---------------------------------------------------------------- a team's autos

const points = (r: Run, flip = 1): PartnerPoint[] => r.path.map(([t, x, y, off]) => ({ t, x, y: flip * y, off }));
/** Where a run was at a time, or null when nobody saw. */
function seenIn(path: readonly PartnerPoint[], t: number): PartnerPoint | null {
  const p = partnerAt({ path }, t);
  return p.seen && t <= path.at(-1)!.t + STEP ? p : null;
}
/** How far apart two runs are, on average while both were seen, metres; over all of auto where that is less than half of it. */
function apart(a: readonly PartnerPoint[], b: readonly PartnerPoint[]): number {
  const both: number[] = [];
  const all: number[] = [];
  for (let t = 0; t <= AUTO_SECONDS; t += STEP) {
    const [p, q] = [partnerAt({ path: a }, t), partnerAt({ path: b }, t)];
    all.push(Math.hypot(p.x - q.x, p.y - q.y));
    if (seenIn(a, t) && seenIn(b, t)) both.push(all.at(-1)!);
  }
  const of = both.length >= all.length / 2 ? both : all;
  return of.reduce((sum, d) => sum + d, 0) / of.length;
}

/** A run with the stretches nobody saw, such as behind the hub, as another run of the same auto went, moved to meet it at both ends. */
function filled(path: readonly PartnerPoint[], others: readonly (readonly PartnerPoint[])[]): PartnerPoint[] {
  return path.flatMap((a, i) => {
    const b = path[i + 1];
    const to = b?.t ?? AUTO_SECONDS + STEP;
    if (to - a.t <= UNSEEN_SECONDS) return [a];
    const ways = others.map((o) => {
      const [from, until] = [seenIn(o, a.t), b ? seenIn(o, b.t) : null];
      if (!from || (b && !until)) return [];
      return o.filter((p) => p.t > a.t + STEP / 2 && p.t < to - STEP / 2).map((p): PartnerPoint => {
        const k = b ? (p.t - a.t) / (b.t - a.t) : 0;
        const by = (of: "x" | "y") => (1 - k) * (a[of] - from[of]) + k * (b ? b[of] - until![of] : 0);
        return { t: p.t, x: r2(p.x + by("x")), y: r2(p.y + by("y")), off: p.off };
      });
    });
    return [a, ...ways.reduce((most, w) => (w.length > most.length ? w : most), [])];
  });
}

/** What a team ran, the most often first: each as the run most like the others of it, as sure of as they agree. */
export function autosOf(event: EventRuns, team: string): ScoutedAuto[] {
  const runs = event.runs.filter((r) => r.team === team).sort((a, b) => a.at - b.at);
  const sides = runs.map((r) => [points(r), points(r, -1)] as const);
  const gap = runs.map((_, i) => runs.map((__, j) => {
    const [same, flipped] = [apart(sides[i]![0], sides[j]![0]), apart(sides[i]![0], sides[j]![1])];
    return flipped < same ? { m: flipped, flipped: true } : { m: same, flipped: false };
  }));
  const ways = (n: number, k: "trench" | "bump") => (n === 0 ? "unsure" : n >= 3 && runs.filter((r) => r[k] > 0).length >= 2 ? "yes" : "rarely");
  const through = (k: "trench" | "bump") => {
    const times = runs.reduce((n, r) => n + r[k], 0);
    return { seen: ways(times, k), times, inMatches: runs.filter((r) => r[k] > 0).length } as const;
  };
  const getsThrough = { trench: through("trench"), bump: through("bump") };
  const left = new Set(runs.keys());
  const out: ScoutedAuto[] = [];
  while (left.size > 0) {
    const like = (i: number) => [...left].filter((j) => gap[i]![j]!.m <= SAME);
    const spread = (i: number) => like(i).reduce((s, j) => s + gap[i]![j]!.m, 0) / like(i).length;
    const middle = [...left].sort((a, b) => like(b).length - like(a).length || spread(a) - spread(b) || b - a)[0]!;
    const group = like(middle);
    for (const j of group) left.delete(j);
    const others = group.map((j) => sides[j]![gap[middle]![j]!.flipped ? 1 : 0]);
    const path = filled(sides[middle]![0], others).map(({ t, x, y, off }) => {
      const gaps = others.flatMap((o) => seenIn(o, t) ?? []).map((o) => Math.hypot(o.x - x, o.y - y)).sort((a, b) => a - b);
      return [t, x, y, r2(Math.max(off, gaps[(gaps.length - 1) >> 1] ?? 0))];
    });
    const fuel = (runs[middle]!.fuel ?? []).map(([from, to, scored, low, high]): Burst => ({ from, to, scored, low, high, runs: 1 }));
    const tracked = group.flatMap((j) => runs[j]!.fuel ? [runs[j]!.fuel!] : []);
    const totals = (k: 2 | 3 | 4) => tracked.map((bursts) => bursts.reduce((n, b) => n + b[k], 0));
    const all = totals(2);
    const scored = all.length === 0 ? null : all.length === 1 ? { mid: all[0]!, low: totals(3)[0]!, high: totals(4)[0]! } : { mid: all.reduce((n, v) => n + v, 0) / all.length, low: Math.min(...all), high: Math.max(...all) };
    out.push({ id: `${event.event}/${team}/${runs[middle]!.match}`, team, matches: group.map((j) => runs[j]!.match), mirrored: group.filter((j) => gap[middle]![j]!.flipped).length, path, fuel, scored, getsThrough });
  }
  return out;
}

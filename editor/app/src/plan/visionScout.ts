// Any team's matches from FRC Vision Scout (https://frcscout.app/data): robots tracked in match video, one zip per event, free
// to use and with no sign-in. What is known of its files is all here. Their fuel numbers are estimates, and how far its
// positions are off isn't published. It reads the same in the browser, for the Plan page, and in Claude (editor/mcp).

import type { FieldDoc } from "../model/project.ts";
import { SEASON } from "../season/current.ts";
import { startLineOf } from "./startLine.ts";
import { AUTO_SECONDS, DRIVE_STEP, type Drive, type Fuel } from "./teamMap.ts";

const DATA = "https://data.frcscout.app";
const DOWNLOADS = `${DATA}/downloads`;
/** Raised when what is kept of an event changes. */
const KEPT_AS = 5;
/** Points are this far apart, seconds. */
export const STEP = 0.5;
/** Taken as how far off a seen position is, metres. At Mason three teams' runs were 0.3 to 0.5 from a second tracking of the same auto. */
const OFF = 0.4;
/** Before it was first seen it may have moved this fast, m/s. */
const UNSEEN_SPEED = 2;
/** Shots further apart than this are two bursts, seconds. */
const BURST_GAP = 1.5;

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

// ---------------------------------------------------------------- their files

/** The files of a zip, by name: each is read, as JSON, when it is asked for. */
function unzip(zip: Uint8Array<ArrayBuffer>): Map<string, () => Promise<unknown>> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const [u16, u32] = [(at: number) => view.getUint16(at, true), (at: number) => view.getUint32(at, true)];
  let end = zip.length - 22;
  while (end >= 0 && u32(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("the download isn't a whole zip file");
  const files = new Map<string, () => Promise<unknown>>();
  let at = u32(end + 16);
  for (let left = u16(end + 10); left > 0; left--) {
    const [how, size, name, extra, comment, start] = [u16(at + 10), u32(at + 20), u16(at + 28), u16(at + 30), u16(at + 32), u32(at + 42)];
    files.set(new TextDecoder().decode(zip.subarray(at + 46, at + 46 + name)), () => {
      const from = start + 30 + u16(start + 26) + u16(start + 28);
      const data = new Blob([zip.subarray(from, from + size)]);
      return new Response(how === 0 ? data : data.stream().pipeThrough(new DecompressionStream("deflate-raw"))).json();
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
  readonly tables: { readonly robot_fuel?: readonly { readonly slot: string; readonly period: string; readonly fuel_est?: number | null; readonly fuel_low?: number | null; readonly fuel_high?: number | null }[] | null; readonly scouting_summary?: readonly ({ readonly slot: string } & Readonly<Record<string, unknown>>)[] | null };
  readonly tba?: ({ readonly time?: number | null } & Readonly<Partial<Record<"red" | "blue", { readonly teams: readonly number[]; readonly score: number | null; readonly foul_points?: number | null }>>>) | null;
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
    if (cm.some((v) => v !== null)) drives.push({ ...who, alliance: robot.alliance, cm, shots: shotsIn(meta, frames, slot, began, cm.length / 2), fuel: { auto: fuelIn(meta, slot, "auto"), teleop: fuelIn(meta, slot, "teleop") } });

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

/** What they say a robot scored in a part of the match. No shot of theirs says if it went in. */
function fuelIn({ tables, launches_false_slots }: Pick<Meta, "tables" | "launches_false_slots">, slot: string, part: "auto" | "teleop"): Fuel | null {
  const of = tables.scouting_summary?.find((s) => s.slot === slot);
  if (launches_false_slots?.includes(slot)) return null;
  const fuel = ["est", "low", "high"].map((k) => of?.[`${part}_fuel_${k}`]);
  return fuel.every((n) => typeof n === "number") ? (fuel as unknown as Fuel) : null;
}

/** One alliance's match: its score without the other's fouls, and what each of its robots was tracked scoring. */
export interface Result {
  readonly match: string;
  readonly teams: readonly string[];
  readonly score: number;
  /** In the order of `teams`; null where it isn't known. */
  readonly fuel: readonly (number | null)[];
}
export function resultsIn(meta: Meta): Result[] {
  return (["red", "blue"] as const).flatMap((alliance) => {
    const of = meta.tba?.[alliance];
    if (!of || typeof of.score !== "number" || of.score < 0) return [];
    const teams = of.teams.map(String);
    const fuel = teams.map((team) => {
      const slot = Object.entries(meta.robots).find(([, r]) => r.alliance === alliance && String(r.team) === team && !r.doubtful)?.[0];
      const parts = slot ? [fuelIn(meta, slot, "auto"), fuelIn(meta, slot, "teleop")] : [null];
      return parts.every((p) => p !== null) ? parts.reduce((n, p) => n + p![0], 0) : null;
    });
    return [{ match: meta.id.split("_")[1] ?? meta.id, teams, score: of.score - (of.foul_points ?? 0), fuel }];
  });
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
  /** How each match came out, of those that are over. */
  readonly results: readonly Result[];
}

async function eventFrom(event: string, zip: Uint8Array<ArrayBuffer>, changed: string, field: FieldDoc): Promise<EventRuns> {
  const files = unzip(zip);
  const runs: Run[] = [];
  const drives: Drive[] = [];
  const left: string[] = [];
  const results: Result[] = [];
  let matches = 0;
  for (const [name, read] of files) {
    if (!name.endsWith("/meta.json")) continue;
    matches++;
    const frames = files.get(name.replace(/meta\.json$/, "frames.json"));
    const meta = (await read()) as Meta;
    results.push(...resultsIn(meta));
    const found = frames ? matchIn(meta, (await frames()) as Frames, field) : "no tracks";
    if (typeof found === "string") left.push(`${meta.id.split("_")[1] ?? meta.id} (${found})`);
    else {
      runs.push(...found.runs);
      drives.push(...found.drives);
    }
  }
  return { kept: KEPT_AS, event, changed, matches, left, runs, drives, results };
}

export interface EventListed {
  readonly code: string;
  /** As people say it, such as Rocket City, and in full. */
  readonly name: string;
  readonly fullName: string;
  /** How big its download is. */
  readonly bytes: number;
}

/** The events they have of this year, by name. */
export async function fetchEvents(get: typeof fetch = fetch): Promise<EventListed[]> {
  const list = async (url: string) => ((await (await get(url)).json()) as { events: Readonly<Record<string, { readonly bytes?: number; readonly name?: string; readonly short_name?: string }>> }).events;
  // the names are in a list for their own site: without it the codes will do
  const [files, names] = await Promise.all([list(`${DOWNLOADS}/index.json`), list(`${DATA}/lists/start.json`).catch(() => null)]);
  return Object.entries(files)
    .filter(([code]) => code.startsWith(String(SEASON.year)))
    .map(([code, { bytes = 0 }]) => ({ code, name: names?.[code]?.short_name || names?.[code]?.name || code, fullName: names?.[code]?.name ?? "", bytes }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** What was kept of an event, or null where this version keeps it another way. */
export const readKept = (v: unknown): EventRuns | null => ((v as EventRuns | null)?.kept === KEPT_AS ? (v as EventRuns) : null);

/** An event's code as they have it, or an error in plain words. */
export function eventCode(given: string): string {
  const event = given.trim().toLowerCase();
  if (!/^20\d\d[a-z][a-z0-9]{1,15}$/.test(event)) throw new Error(`"${given}" isn't an event's code. They are as The Blue Alliance has them, such as 2026mimas`);
  if (!event.startsWith(String(SEASON.year))) throw new Error(`${event} isn't from ${SEASON.year}, and Myelin has ${SEASON.year}'s field: autos from another game mean nothing on it`);
  return event;
}

/** An event by its code, downloaded; or what was kept of it, `old`, where theirs hasn't changed since. */
export async function fetchEvent(event: string, field: FieldDoc, old: EventRuns | null, get: typeof fetch = fetch): Promise<EventRuns> {
  const reply = await get(`${DOWNLOADS}/${event}.zip`, { headers: old ? { "If-Modified-Since": old.changed } : {} }).catch(() => null);
  if (!reply) throw new Error("FRC Vision Scout can't be reached: is this computer online?");
  if (reply.status === 404 || reply.status === 403) throw new Error(`FRC Vision Scout has no data for ${event}. Its events are at https://frcscout.app/data`);
  if (reply.status === 304 && old) return old;
  if (!reply.ok) throw new Error(`FRC Vision Scout answered with an error, ${reply.status}`);
  return eventFrom(event, new Uint8Array(await reply.arrayBuffer()), reply.headers.get("last-modified") ?? "", field);
}

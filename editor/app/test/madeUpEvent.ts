// An event in the shape of FRC Vision Scout's files, made up, with teams that don't exist.

import { deflateRawSync } from "node:zlib";
import { DEFAULT_FIELD as FIELD } from "../src/model/project.ts";
import type { Frames, Meta } from "../src/plan/visionScout.ts";

const FPS = 30;
const START = 60;
const [L, W] = [FIELD.lengthMeters, FIELD.widthMeters];
type XY = readonly [number, number];
type Auto = (t: number) => XY;

/** From the upper trench start through the trench, to the middle and back, in the robot's own frame. */
export const through = (side: number): Auto => (t) => {
  const stops: readonly (readonly [number, number, number])[] = [[0, -4.7, 3.4], [3, 0, 3.4], [5, 0, 2], [8, 0, 3.4], [11, -4.7, 3.4], [13, -6, 1.5], [99, -6, 1.5]];
  const i = stops.findIndex((s) => s[0] > t) - 1;
  const [a, b] = [stops[i]!, stops[i + 1]!];
  const k = (t - a[0]) / (b[0] - a[0]);
  return [a[1] + k * (b[1] - a[1]), side * (a[2] + k * (b[2] - a[2]))];
};

interface Robot { readonly team: string | null; readonly red: boolean; readonly auto: Auto; readonly seen?: (t: number) => boolean; readonly id?: string; readonly shots?: readonly number[] }
/** One nobody could name, going round and round: its turns say which way the field runs. */
const turning: Robot = { team: null, red: false, auto: (t) => [-4 + Math.cos(t), Math.sin(t)] };
export function match(id: string, named: readonly Robot[], { flipped = false, time = 1 } = {}): [Meta, Frames] {
  const robots = [...named, turning];
  const count = 21 * FPS;
  const slots = robots.map((r, i) => [`${r.red ? "R" : "B"}${i + 1}`, r] as const);
  const meta: Meta = {
    id: `2026fake_${id}`, fps: FPS, events: { match_start: START + 40, auto_end: START + 20 * FPS },
    robots: Object.fromEntries(slots.map(([slot, r]) => [slot, { team: r.team, alliance: r.red ? "red" : "blue" }])),
    tables: { robot_fuel: slots.map(([slot]) => ({ slot, period: "auto", fuel_est: 20, fuel_low: 10, fuel_high: 30 })), scouting_summary: slots.map(([slot]) => ({ slot, teleop_fuel_est: 40, teleop_fuel_low: 31, teleop_fuel_high: 52 })) },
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
const still: Auto = () => [-4.7, -1.3];

export const MATCHES = [
  match("qm1", [{ team: "99901", red: true, auto: through(1), shots: [13.5, 14, 14.5, 18] }, { team: "99902", red: false, auto: still }], { time: 1 }),
  match("qm2", [{ team: "99901", red: false, auto: through(1), shots: [13.5, 14, 14.5, 18] }], { time: 2 }),
  match("qm3", [{ team: "99901", red: true, auto: through(-1) }], { time: 3 }),
  match("qm4", [{ team: "99901", red: true, auto: still }, { team: "99903", red: false, auto: through(1) }], { time: 4 }),
];

export const EVENT_ZIP = eventZip(MATCHES);

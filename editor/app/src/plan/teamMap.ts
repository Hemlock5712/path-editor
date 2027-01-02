// Where a team's robot spends a match, the trips it makes across the field, and where it shoots from, over the matches it
// was tracked in. Metres from the field's centre with its own wall at -x, so a team looks the same on red and on blue.

import type { FieldDoc } from "../model/project.ts";
import { seasonOf } from "../season/current.ts";

/** Points are this far apart, seconds. */
export const DRIVE_STEP = 0.5;
export const AUTO_SECONDS = 20;
/** One side of a square of the heat map, metres. */
export const CELL = 0.25;
/** Each point is spread about as far as tracking may be off, metres. */
const SPREAD = 0.4;
/** Past the line by this much it has crossed it, and isn't only waiting there, metres. */
const PAST = 0.8;
/** Not seen for longer than this on the way through: nobody knows which gap it took, seconds. */
const UNSEEN = 1.5;
/** How much of the drive either side of a trip is shown with it, seconds. */
const AROUND = 1.5;
/** Trips are compared at this many places along them. */
const PLACES = 24;
const MOST_ROUTES = 3;

/** One robot's whole match. */
export interface Drive {
  readonly team: string;
  readonly match: string;
  readonly alliance: "red" | "blue";
  /** Unix seconds; 0 when not known. */
  readonly at: number;
  /** x, y for each DRIVE_STEP from the start, in centimetres; null where nobody saw it. */
  readonly cm: readonly (number | null)[];
  /** [step, shots at its own goal, passes]; null when they weren't tracked. */
  readonly shots: readonly (readonly [number, number, number])[] | null;
  /** What they say it scored; null when not known. */
  readonly fuel: Readonly<Record<"auto" | "teleop", Fuel | null>>;
}
/** Fuel, [most likely, low, high]: worked out from the score and who was shooting. */
export type Fuel = readonly [number, number, number];

export type Gap = "upper trench" | "upper bump" | "lower bump" | "lower trench";
export const GAPS: readonly Gap[] = ["upper trench", "upper bump", "lower bump", "lower trench"];

/** A trip it makes: out of its own end, to somewhere, and back. */
export interface TeamRoute {
  readonly out: Gap;
  readonly to: string;
  readonly back: Gap;
  readonly times: number;
  readonly matches: number;
  /** The middle one, from crossing the line to crossing it back. */
  readonly seconds: number;
  /** [x, y]: the trip that is the most like the others. */
  readonly path: readonly (readonly [number, number])[];
}

/** What it does in one part of its matches: auto, or the rest. */
export interface TeamPart {
  /** How much of the time it was seen, 0 to 1. */
  readonly seen: number;
  /** Seconds a match in each square, from the corner at -x, -y, a row along x at a time. */
  readonly heat: readonly number[];
  /** How its time was shared, 0 to 1; null on a field with no line to cross. */
  readonly time: { readonly own: number; readonly middle: number; readonly far: number } | null;
  /** How often it went through each gap, either way. */
  readonly gaps: Readonly<Record<Gap, number>>;
  /** Trips out and back whose gaps were both seen, and the ways it made them, the most often first. */
  readonly trips: number;
  readonly routes: readonly TeamRoute[];
  /** [x, y, shots] at its own goal, and passes; null when no match has them. */
  readonly scored: readonly (readonly [number, number, number])[] | null;
  readonly passed: readonly (readonly [number, number, number])[] | null;
  /** What it scored a match; null when no match says. */
  readonly fuel: Fuel | null;
}

export interface TeamMap {
  readonly team: string;
  readonly matches: readonly string[];
  /** Those of them it likely played defense in. */
  readonly defense: readonly string[];
  readonly columns: number;
  readonly rows: number;
  readonly auto: TeamPart;
  readonly teleop: TeamPart;
}

const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const middleOf = (of: readonly number[]) => [...of].sort((a, b) => a - b)[Math.floor(of.length / 2)]!;

interface At {
  readonly t: number;
  readonly x: number;
  readonly y: number;
}
const pointsOf = (d: Drive): At[] => {
  const out: At[] = [];
  for (let i = 0; i < d.cm.length / 2; i++) if (d.cm[2 * i] != null) out.push({ t: i * DRIVE_STEP, x: d.cm[2 * i]! / 100, y: d.cm[2 * i + 1]! / 100 });
  return out;
};

interface Trip {
  readonly from: number;
  readonly to: number;
  /** Null where nobody saw. */
  readonly out: Gap | null;
  readonly back: Gap | null;
  readonly reach: string;
  readonly match: string;
  readonly path: readonly (readonly [number, number])[];
}

/** Every time it left its own end and came back. */
function tripsOf(d: Drive, field: FieldDoc): { trips: Trip[]; crossed: { t: number; gap: Gap }[] } {
  const season = seasonOf(field);
  if (!season?.crossing) return { trips: [], crossed: [] };
  const { x: line, bumpTo } = season.crossing;
  const at = pointsOf(d);
  const trips: Trip[] = [];
  const crossed: { t: number; gap: Gap }[] = [];
  /** When and through which gap it crossed x between two points. */
  const through = (i: number, x: number): { t: number; gap: Gap | null } => {
    const [a, b] = [at[i - 1]!, at[i]!];
    const k = (x - a.x) / (b.x - a.x || 1);
    const y = a.y + k * (b.y - a.y);
    const gap: Gap = `${y > 0 ? "upper" : "lower"} ${Math.abs(y) < bumpTo ? "bump" : "trench"}`;
    return { t: a.t + k * (b.t - a.t), gap: b.t - a.t > UNSEEN ? null : gap };
  };
  /** Each time it got from one side of x to the other, and well past it. */
  const over = (x: number): { i: number; t: number; gap: Gap | null; out: boolean }[] => {
    const found = [];
    let side = 0;
    let last = 0;
    for (let i = 0; i < at.length; i++) {
      if (i > 0 && at[i - 1]!.x < x !== at[i]!.x < x) last = i;
      const now = at[i]!.x > x + PAST ? 1 : at[i]!.x < x - PAST / 2 ? -1 : 0;
      if (now === 0 || now === side) continue;
      if (side !== 0) found.push({ i: last, ...through(last, x), out: now > 0 });
      side = now;
    }
    return found;
  };
  const home = over(-line);
  for (const c of [...home, ...over(line)]) if (c.gap) crossed.push({ t: c.t, gap: c.gap });
  home.forEach((out, k) => {
    const back = home[k + 1];
    if (!out.out || !back) return;
    const away = at.slice(out.i, back.i);
    const inside = away.filter((p) => p.x > -line + PAST);
    const mean = inside.reduce((s, p) => s + p.y, 0) / inside.length;
    const reach = inside.some((p) => p.x > line + PAST) ? "the other end" : (season.pieces.middle?.parts.find((p) => mean > p.above)?.name ?? "the middle");
    trips.push({ from: out.t, to: back.t, out: out.gap, back: back.gap, reach, match: d.match, path: at.filter((p) => p.t >= out.t - AROUND && p.t <= back.t + AROUND).map((p) => [p.x, p.y] as const) });
  });
  return { trips, crossed };
}

/** A line at PLACES places, as far apart along it. */
function evenly(path: Trip["path"]): (readonly [number, number])[] {
  const far = [0];
  for (let i = 1; i < path.length; i++) far.push(far[i - 1]! + Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]));
  let i = 1;
  return Array.from({ length: PLACES }, (_, k) => {
    const want = (far.at(-1)! * k) / (PLACES - 1);
    while (i < path.length - 1 && far[i]! < want) i++;
    const f = Math.min(1, Math.max(0, (want - far[i - 1]!) / (far[i]! - far[i - 1]! || 1)));
    const [a, b] = [path[i - 1]!, path[i]!];
    return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])] as const;
  });
}

function routesIn(trips: readonly Trip[]): TeamRoute[] {
  const ways = new Map<string, Trip[]>();
  for (const t of trips) {
    const way = `${t.out}>${t.reach}>${t.back}`;
    ways.set(way, [...(ways.get(way) ?? []), t]);
  }
  return [...ways.values()]
    .sort((a, b) => b.length - a.length)
    .slice(0, MOST_ROUTES)
    .map((same) => {
      const lines = same.map((t) => evenly(t.path));
      const off = lines.map((a) => lines.reduce((sum, b) => sum + a.reduce((s, p, i) => s + Math.hypot(p[0] - b[i]![0], p[1] - b[i]![1]), 0), 0));
      // one of a usual length: the middle half of them
      const took = same.map((t) => t.to - t.from);
      const sorted = [...took].sort((a, b) => a - b);
      const [lo, hi] = [sorted[Math.floor((same.length - 1) / 4)]!, sorted[Math.ceil((3 * (same.length - 1)) / 4)]!];
      const usual = same[[...same.keys()].filter((i) => took[i]! >= lo && took[i]! <= hi).reduce((a, b) => (off[b]! < off[a]! ? b : a))]!;
      return { out: usual.out!, to: usual.reach, back: usual.back!, times: same.length, matches: new Set(same.map((t) => t.match)).size, seconds: r2(middleOf(same.map((t) => t.to - t.from))), path: usual.path.map(([x, y]) => [r2(x), r2(y)] as const) };
    });
}

/** Spreads each square over its neighbours along one direction. */
function spread(from: Float64Array, columns: number, rows: number, along: boolean): Float64Array {
  const reach = Math.ceil((2 * SPREAD) / CELL);
  const weight = Array.from({ length: 2 * reach + 1 }, (_, k) => Math.exp(-(((k - reach) * CELL) ** 2) / (2 * (SPREAD / 2) ** 2)));
  const out = new Float64Array(from.length);
  const [n, m] = along ? [columns, rows] : [rows, columns];
  const index = (i: number, j: number) => (along ? j * columns + i : i * columns + j);
  for (let j = 0; j < m; j++)
    for (let i = 0; i < n; i++) {
      const v = from[index(i, j)]!;
      if (v === 0) continue;
      // what would fall outside the field stays in it
      const to = weight.map((w, k) => [i + k - reach, w] as const).filter(([at]) => at >= 0 && at < n);
      const all = to.reduce((s, [, w]) => s + w, 0);
      for (const [at, w] of to) out[index(at, j)]! += (v * w) / all;
    }
  return out;
}

// ---------------------------------------------------------------- defense

/** Likely playing defense: this much of teleop in the other alliance's end, with this few shots and passes at most. */
const DEFENSE = { share: 0.3, shots: 10, passes: 10 };
/** Seen for less of teleop than this, nobody can say, seconds. */
const ENOUGH = 30;

/** Whether it likely played defense. Where it was and what it didn't shoot says so: nobody has checked it against video. */
export function playedDefense(d: Drive, field: FieldDoc): boolean {
  const line = seasonOf(field)?.crossing?.x;
  if (line === undefined || !d.shots) return false;
  const from = AUTO_SECONDS / DRIVE_STEP;
  let [seen, far] = [0, 0];
  for (let i = from; i < d.cm.length / 2; i++) {
    const x = d.cm[2 * i];
    if (x == null) continue;
    seen++;
    if (x / 100 > line) far++;
  }
  const many = (k: 1 | 2) => d.shots!.reduce((n, s) => n + (s[0] >= from ? s[k] : 0), 0);
  return seen * DRIVE_STEP >= ENOUGH && far / seen >= DEFENSE.share && many(1) <= DEFENSE.shots && many(2) <= DEFENSE.passes;
}

/** Which of its matches to look at. played: it likely played defense. faced: an opponent likely did. neither: neither of them. */
export type When = "all" | "played" | "faced" | "neither";

/** Each robot's match that is one of those. */
export function drivesWhen(drives: readonly Drive[], when: When, field: FieldDoc): readonly Drive[] {
  if (when === "all") return drives;
  const played = new Set(drives.filter((d) => playedDefense(d, field)));
  const by = new Set([...played].map((d) => `${d.match} ${d.alliance}`));
  const faced = (d: Drive) => by.has(`${d.match} ${d.alliance === "red" ? "blue" : "red"}`);
  return drives.filter((d) => (when === "played" ? played.has(d) : when === "faced" ? faced(d) : !played.has(d) && !faced(d)));
}

function partOf(drives: readonly Drive[], field: FieldDoc, name: "auto" | "teleop", from: number, to: number, columns: number, rows: number): TeamPart {
  const line = seasonOf(field)?.crossing?.x;
  const heat = new Float64Array(columns * rows);
  const time = { own: 0, middle: 0, far: 0 };
  let [seen, all] = [0, 0];
  const shots = { scored: new Map<string, number>(), passed: new Map<string, number>() };
  for (const d of drives) {
    const last = Math.min(to, (d.cm.length / 2) * DRIVE_STEP);
    for (let i = from / DRIVE_STEP; i < last / DRIVE_STEP; i++) {
      all++;
      if (d.cm[2 * i] == null) continue;
      seen++;
      const [x, y] = [d.cm[2 * i]! / 100, d.cm[2 * i + 1]! / 100];
      const clamp = (v: number, n: number) => Math.max(0, Math.min(n - 1, Math.floor(v / CELL)));
      heat[clamp(y + field.widthMeters / 2, rows) * columns + clamp(x + field.lengthMeters / 2, columns)]! += DRIVE_STEP;
      if (line !== undefined) time[x < -line ? "own" : x > line ? "far" : "middle"]++;
    }
    for (const [i, scored, passed] of d.shots ?? []) {
      if (i * DRIVE_STEP < from || i * DRIVE_STEP >= to || d.cm[2 * i] == null) continue;
      const key = [0, 1].map((k) => Math.round(d.cm[2 * i + k]! / 25) / 4).join();
      for (const [into, n] of [[shots.scored, scored], [shots.passed, passed]] as const) if (n > 0) into.set(key, (into.get(key) ?? 0) + n);
    }
  }
  const moved = drives.map((d) => tripsOf(d, field));
  const gaps: Record<Gap, number> = { "upper trench": 0, "upper bump": 0, "lower bump": 0, "lower trench": 0 };
  for (const { crossed } of moved) for (const c of crossed) if (c.t >= from && c.t < to) gaps[c.gap]++;
  const trips = moved.flatMap((m) => m.trips).filter((t) => t.from >= from && t.from < to && t.out && t.back);
  const tracked = drives.some((d) => d.shots);
  const spots = (of: Map<string, number>) => (tracked ? [...of].map(([at, n]) => [...(at.split(",").map(Number) as [number, number]), n] as const).sort((a, b) => b[2] - a[2]) : null);
  const fuel = drives.flatMap((d) => (d.fuel[name] ? [d.fuel[name]] : []));
  const blurred = spread(spread(heat, columns, rows, true), columns, rows, false);
  return {
    seen: all === 0 ? 0 : r2(seen / all),
    heat: Array.from(blurred, (v) => Math.round((v / Math.max(1, drives.length)) * 1000) / 1000),
    time: line === undefined || seen === 0 ? null : { own: r2(time.own / seen), middle: r2(time.middle / seen), far: r2(time.far / seen) },
    gaps,
    trips: trips.length,
    routes: routesIn(trips),
    scored: spots(shots.scored),
    passed: spots(shots.passed),
    fuel: fuel.length === 0 ? null : ([0, 1, 2].map((k) => r2(fuel.reduce((n, f) => n + f[k]!, 0) / fuel.length)) as unknown as Fuel),
  };
}

/** One team's map, from its drives. */
export function teamMap(team: string, drives: readonly Drive[], field: FieldDoc): TeamMap {
  const own = drives.filter((d) => d.team === team).sort((a, b) => a.at - b.at);
  const [columns, rows] = [Math.ceil(field.lengthMeters / CELL), Math.ceil(field.widthMeters / CELL)];
  return {
    team,
    matches: own.map((d) => d.match),
    defense: own.filter((d) => playedDefense(d, field)).map((d) => d.match),
    columns,
    rows,
    auto: partOf(own, field, "auto", 0, AUTO_SECONDS, columns, rows),
    teleop: partOf(own, field, "teleop", AUTO_SECONDS, Infinity, columns, rows),
  };
}

export const routeName = (r: Pick<TeamRoute, "out" | "to" | "back">) => `out by the ${r.out}, ${r.to}, back by ${r.back === r.out ? "the same" : `the ${r.back}`}`;

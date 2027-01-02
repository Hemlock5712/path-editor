// Partners' autos, tracked from match video: where each robot is at a time, and how sure that is. The
// scouted_autos tool finds the paths.

/** One time it shot, as `fuel` has it: when, and what it scored, the median of its runs, with their range. */
export interface Burst {
  readonly from: number;
  readonly to: number;
  readonly scored: number;
  readonly low: number;
  readonly high: number;
  readonly runs: number;
}

/** A partner as the caller gives it. */
export interface GivenPartner {
  readonly name: string;
  /** [seconds from the start of auto, x, y, off]: metres from the field's centre, our alliance's wall at -x. */
  readonly path: readonly (readonly number[])[];
  /** The same auto from the other side: y negated. */
  readonly mirrored?: boolean | undefined;
  readonly lengthInches?: number | undefined;
  readonly widthInches?: number | undefined;
  /** Left out or empty: its shots weren't tracked. */
  readonly fuel?: readonly Burst[] | null | undefined;
}

export interface PartnerPoint {
  readonly t: number;
  readonly x: number;
  readonly y: number;
  /** About how far from there it may really be, metres. */
  readonly off: number;
}

export interface Partner {
  readonly name: string;
  readonly mirrored: boolean;
  readonly path: readonly PartnerPoint[];
  readonly lengthMeters: number;
  readonly widthMeters: number;
  readonly fuel: readonly Burst[];
  /** What it takes from each place, when that is planned and not worked out from its path (fuel.ts). */
  readonly takes?: Readonly<Record<string, number>>;
  /** On the other alliance: its path is at the far end already. */
  readonly opponent?: true;
}

export const MOST_PARTNERS = 2;
const MOST_POINTS = 1000;
/** Points further apart than this, seconds: nobody saw what it did between them. */
export const UNSEEN_SECONDS = 1.5;
/** How fast it may have gone off the straight line between them, m/s: about what these robots average. A guess. */
const UNSEEN_SPEED = 2;
const IN = 0.0254;

/** How each is drawn, in order: no colour a speed, our robot or a warning has. */
const PARTNER_COLOURS = ["#c77dff", "#4ade80", "#22d3ee"];
const OPPONENT_COLOURS = ["#fb923c", "#fde047", "#f9a8d4"];
/** A colour for each, opponents' apart from partners'. */
export function coloursOf(partners: readonly Pick<Partner, "opponent">[]): string[] {
  const used = { true: 0, false: 0 };
  return partners.map(({ opponent = false }) => (opponent ? OPPONENT_COLOURS : PARTNER_COLOURS)[used[`${opponent}`]++ % 3]!);
}

const metres = (n: number) => n.toFixed(2);

/**
 * The partners, checked, or an error in plain words. `own` is the size of one given none. `line` is the middle of our
 * starting line, x, where the field has one: every auto starts on it, so a path that doesn't is in some other frame.
 */
export function readPartners(
  given: readonly GivenPartner[],
  own: { readonly bumperLengthMeters: number; readonly bumperWidthMeters: number },
  field: { readonly lengthMeters: number; readonly widthMeters: number },
  line: number | null,
): Partner[] {
  if (given.length > MOST_PARTNERS) throw new Error(`An alliance has ${MOST_PARTNERS} partners, and ${given.length} were given`);
  const names = new Set<string>();
  return given.map((g, i): Partner => {
    const name = g.name.trim();
    if (!name) throw new Error(`Partner ${i + 1} needs a name, such as its team number`);
    if (names.has(name.toLowerCase())) throw new Error(`Two partners are called "${name}": give each its own name`);
    names.add(name.toLowerCase());
    const size = (inches: number | undefined, what: string) => {
      if (inches !== undefined && !(inches >= 10 && inches <= 60)) throw new Error(`"${name}" can't be ${inches} in ${what}: give it with bumpers, 10 to 60 in`);
      return inches === undefined ? undefined : inches * IN;
    };
    const [length, width] = [size(g.lengthInches, "long"), size(g.widthInches, "wide")];
    const lengthMeters = length ?? width ?? own.bumperLengthMeters;
    const widthMeters = width ?? length ?? own.bumperWidthMeters;
    if (g.path.length < 2) throw new Error(`"${name}" needs a path of at least 2 points, each [seconds, x, y, off]`);
    if (g.path.length > MOST_POINTS) throw new Error(`"${name}" has ${g.path.length} points, and ${MOST_POINTS} is the most`);
    const path = g.path.map((p, k): PartnerPoint => {
      const where = `"${name}", point ${k + 1}`;
      if (p.length !== 4 || !p.every(Number.isFinite)) throw new Error(`${where}: it should be 4 numbers, [seconds, x, y, off]`);
      const [t, x, y, off] = p as [number, number, number, number];
      if (t < 0) throw new Error(`${where}: its time is ${t} s, and auto starts at 0`);
      if (k > 0 && t <= g.path[k - 1]![0]!) throw new Error(`${where}: its time, ${t} s, isn't after the point before it`);
      if (off < 0) throw new Error(`${where}: "off" is ${off}, and it is a distance, 0 or more`);
      if (Math.abs(x) > field.lengthMeters / 2 + off || Math.abs(y) > field.widthMeters / 2 + off) throw new Error(`${where}: ${metres(x)}, ${metres(y)} is off the field. Paths are in metres from the field's centre, not its corner`);
      return { t, x, y: g.mirrored ? -y || 0 : y, off };
    });
    const first = path[0]!;
    if (line !== null && Math.abs(first.x - line) > Math.hypot(lengthMeters, widthMeters) / 2 + first.off)
      throw new Error(`"${name}" starts at x = ${metres(first.x)}, and every robot starts on its starting line, x = ${metres(line)}. Paths are in metres from the field's centre with our own wall at -x`);
    const fuel = g.fuel ?? [];
    fuel.forEach((b, k) => {
      const where = `"${name}", fuel ${k + 1}`;
      if (![b.from, b.to, b.scored, b.low, b.high, b.runs].every((n) => Number.isFinite(n) && n >= 0)) throw new Error(`${where}: from, to, scored, low, high and runs should each be a number, 0 or more`);
      if (b.to < b.from) throw new Error(`${where}: it ends at ${b.to} s, before it starts at ${b.from} s`);
    });
    return { name, mirrored: g.mirrored === true, path, lengthMeters, widthMeters, fuel };
  });
}

/** The same auto run from the other side. */
export const mirrorPartner = (p: Partner): Partner => ({ ...p, mirrored: !p.mirrored, path: p.path.map((q) => ({ ...q, y: -q.y || 0 })) });

/** Its name, and that it isn't as it was seen. */
export const partnerName = (p: Pick<Partner, "name" | "mirrored">) => `${p.name}${p.mirrored ? " (mirrored)" : ""}`;

/** Where a partner is, and whether anybody saw it there. It stays where its path starts and ends. */
export function partnerAt(p: Pick<Partner, "path">, t: number): PartnerPoint & { readonly seen: boolean } {
  const { path } = p;
  const [first, last] = [path[0]!, path.at(-1)!];
  if (t <= first.t) return { ...first, t, seen: true };
  if (t >= last.t) return { ...last, t, seen: true };
  let [lo, hi] = [0, path.length - 1];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (path[mid]!.t <= t) lo = mid;
    else hi = mid;
  }
  const [a, b] = [path[lo]!, path[hi]!];
  const k = (t - a.t) / (b.t - a.t);
  const mix = (of: "x" | "y" | "off") => a[of] + k * (b[of] - a[of]);
  const seen = b.t - a.t <= UNSEEN_SECONDS + 1e-9 || k === 0;
  return { t, x: mix("x"), y: mix("y"), off: mix("off") + (seen ? 0 : UNSEEN_SPEED * Math.min(t - a.t, b.t - t)), seen };
}

/** When the last of them stops moving. */
export const partnersEnd = (partners: readonly Pick<Partner, "path">[]) => Math.max(0, ...partners.map((p) => p.path.at(-1)!.t));

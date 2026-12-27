// What the field does to a robot besides standing in its way: arms overhead, and the narrow places between things (choke
// points), found from the field's own shapes, so a new field has them as soon as its obstacles are in.

import type { FieldDoc, Obstacle } from "../model/project.ts";
import { bumpsOf, type Bump } from "../sim/bump.ts";

type XY = readonly [number, number];

/** An arm over the floor: only a robot lower than it drives under. */
export interface Roof {
  readonly x: number;
  /** The stretch it spans, y. */
  readonly from: number;
  readonly to: number;
  readonly heightMeters: number;
}

const IN = 0.0254;
/** The 2026 trench arms, over the lane between each trench's block and the wall: 22.25 in up. */
const ROOFS_2026: readonly Roof[] = [3.645, -3.645].flatMap((x) => [1, -1].map((side) => ({ x, from: side * (8.07 / 2 - 50.34 * IN), to: (side * 8.07) / 2, heightMeters: 22.25 * IN })));

/** The field's arms: the 2026 field's where its bumps are. */
export const roofsOf = (field: FieldDoc): readonly Roof[] => (bumpsOf(field).length > 0 ? ROOFS_2026 : []);

/** The field as a robot too tall for its arms finds it: each one in the way. */
export function withArms(field: FieldDoc, heightMeters: number): FieldDoc {
  const low = roofsOf(field).filter((r) => heightMeters >= r.heightMeters);
  const arm = (r: Roof): Obstacle => ({ name: "trench arm", polygon: [[r.x - 0.1, r.from], [r.x + 0.1, r.from], [r.x + 0.1, r.to], [r.x - 0.1, r.to]] });
  return low.length === 0 ? field : { ...field, obstacles: [...field.obstacles, ...low.map(arm)] };
}

/** A narrow way between two things. */
export interface Gap {
  readonly name: string;
  /** What it is between. */
  readonly between: readonly [string, string];
  /** Its two ends, metres; the ways through cross the line between them. */
  readonly ends: readonly [XY, XY];
  readonly x: number;
  readonly y: number;
  readonly widthMeters: number;
  readonly roof: Roof | null;
  readonly bump: Bump | null;
}

const edges = (p: readonly XY[]) => p.map((a, i) => [a, p[(i + 1) % p.length]!] as const);
const far = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function nearestOn([a, b]: readonly [XY, XY], p: XY): XY {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length = dx * dx + dy * dy;
  const t = length > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length)) : 0;
  return [a[0] + t * dx, a[1] + t * dy];
}

const side = (a: XY, b: XY, p: XY) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
/** Whether two lines cross. */
export const crosses = (a: XY, b: XY, c: XY, d: XY) => side(a, b, c) > 0 !== side(a, b, d) > 0 && side(c, d, a) > 0 !== side(c, d, b) > 0;

/** The shortest way between two shapes; where they run alongside, the middle of that. */
function between(a: readonly XY[], b: readonly XY[]): readonly [XY, XY] {
  const pairs: (readonly [XY, XY])[] = [...a.flatMap((p) => edges(b).map((e) => [p, nearestOn(e, p)] as const)), ...b.flatMap((p) => edges(a).map((e) => [nearestOn(e, p), p] as const))];
  const least = Math.min(...pairs.map(([p, q]) => far(p, q)));
  const all = pairs.filter(([p, q]) => far(p, q) < least + 0.005);
  const middle = (i: 0 | 1): XY => {
    const [xs, ys] = [all.map((pair) => pair[i][0]), all.map((pair) => pair[i][1])];
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  };
  return [middle(0), middle(1)];
}

const named = (gap: Omit<Gap, "name">): string => {
  const what = gap.roof ? "trench" : gap.bump ? "bump" : null;
  // paths are drawn for blue, so blue's own have the short name
  return what ? `${gap.x < 0 ? "red " : ""}${gap.y > 0 ? "upper" : "lower"} ${what}` : `between ${gap.between[0]} and ${gap.between[1]}`;
};

/** Every gap on the field narrower than `most` metres, with nothing standing in it. */
export function gapsOf(field: FieldDoc, most: number): Gap[] {
  const [L, W] = [field.lengthMeters / 2, field.widthMeters / 2];
  const wall = (a: XY, b: XY) => ({ name: "the wall", polygon: [a, b] });
  const shapes: readonly { readonly name: string; readonly polygon: readonly XY[] }[] = [
    ...field.obstacles,
    wall([-L, W], [L, W]), wall([-L, -W], [L, -W]), wall([-L, -W], [-L, W]), wall([L, -W], [L, W]),
  ];
  const out: Gap[] = [];
  shapes.slice(0, field.obstacles.length).forEach((a, i) => {
    for (const b of shapes.slice(i + 1)) {
      const ends = between(a.polygon, b.polygon);
      const widthMeters = far(...ends);
      if (widthMeters < 0.05 || widthMeters > most) continue;
      if (shapes.some((s) => s !== a && s !== b && edges(s.polygon).some((e) => crosses(...ends, ...e)))) continue;
      const [x, y] = [(ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2];
      const gap = {
        between: [a.name, b.name] as const, ends, x, y, widthMeters,
        roof: roofsOf(field).find((r) => Math.abs(r.x - x) < 0.3 && (y - r.from) * (y - r.to) < 0) ?? null,
        bump: bumpsOf(field).find((q) => Math.abs(q.x - x) < q.halfLengthMeters && Math.abs(q.y - y) < q.halfWidthMeters) ?? null,
      };
      out.push({ name: named(gap), ...gap });
    }
  });
  return out;
}

/** Whether a line driven goes through a gap. */
export function goesThrough({ x, y }: { readonly x: ArrayLike<number>; readonly y: ArrayLike<number> }, gap: Gap): boolean {
  for (let i = 1; i < x.length; i++) if (crosses([x[i - 1]!, y[i - 1]!], [x[i]!, y[i]!], ...gap.ends)) return true;
  return false;
}

/** Room under the middle of the frame, metres, to roll over a bump's ridge without touching it: standing on it, square on. */
export function ridgeClearance(bump: Bump, halfWheelbaseMeters: number, wheelRadiusMeters: number): number {
  return Math.max(0, Math.min(bump.heightMeters, halfWheelbaseMeters * bump.slope) - wheelRadiusMeters * (Math.sqrt(1 + bump.slope ** 2) - 1));
}

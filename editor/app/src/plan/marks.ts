// What is drawn on the field of the Plan page's Alliances view, by the user's pen or by Claude: each in its own colour, and
// cleared by itself. Metres from the field's centre with our alliance's wall at -x.

import type { FieldView } from "../ui/fieldView.ts";

export type Place = readonly [number, number];
export interface Mark {
  readonly by: "you" | "claude";
  /** line: through its points. arrow: the same, with a head at the end. circle: round its one point. box: between its two corners. text: at its one point. */
  readonly kind: "line" | "arrow" | "circle" | "box" | "text";
  readonly points: readonly Place[];
  readonly colour: string;
  /** A circle's, metres. */
  readonly radius?: number;
  /** What it says: text's own words, or a name beside the others. */
  readonly text?: string;
}
export type Part = "auto" | "teleop";
export type Marks = Readonly<Record<Part, readonly Mark[]>>;

export const NO_MARKS: Marks = { auto: [], teleop: [] };
/** Apart from every robot's colour (lineup.ts). */
export const PEN_COLOURS = [["White", "#ffffff"], ["Red", "#ff4d4d"], ["Blue", "#4d8dff"]] as const;
export const CLAUDE_COLOUR = "#ff3df2";
/** The most kept for each part, and points in one. */
const MOST = 300;
const MOST_POINTS = 2000;
/** A pen's points nearer than this to the last are left out, metres. */
const APART = 0.04;

const cm = (v: number) => Math.round(100 * v) / 100 || 0;

/** A pen's line with what it needs to look the same. */
export function thinned(points: readonly Place[]): Place[] {
  const out: Place[] = [];
  points.forEach(([x, y], i) => {
    const last = out.at(-1);
    if (!last || i === points.length - 1 || Math.hypot(x - last[0], y - last[1]) >= APART) out.push([cm(x), cm(y)]);
  });
  return out.slice(0, MOST_POINTS);
}

/** What the user can draw. */
export type Tool = Exclude<Mark["kind"], "text">;
/** What a pen's drag makes with a tool: a circle grows from its middle, and a box from a corner. Null for a tap that makes nothing. */
export function shapeOf(tool: Tool, points: readonly Place[], colour: string): Mark | null {
  const [from, to] = [points[0]!, points.at(-1)!];
  const size = Math.hypot(to[0] - from[0], to[1] - from[1]);
  if (tool !== "line" && size < 0.15 && points.every((p) => Math.hypot(p[0] - from[0], p[1] - from[1]) < 0.15)) return null;
  const of = { by: "you", kind: tool, colour } as const;
  if (tool === "circle") return { ...of, points: thinned([from]), radius: cm(Math.max(0.1, size)) };
  return { ...of, points: tool === "box" ? [from, to].map(([x, y]) => [cm(x), cm(y)] as const) : thinned(points) };
}

/** Marks from JSON; what isn't right is left out. */
export function readMarks(v: unknown): Marks {
  const real = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  const read = (list: unknown) =>
    (Array.isArray(list) ? list : []).slice(-MOST).flatMap((m: Partial<Mark> | null): Mark[] => {
      const points = (Array.isArray(m?.points) ? m.points : []).filter((p): p is Place => Array.isArray(p) && real(p[0]) && real(p[1]));
      if (!m || points.length === 0 || !["line", "arrow", "circle", "box", "text"].includes(m.kind!) || !/^#[0-9a-f]{6}$/i.test(m.colour ?? "")) return [];
      return [{ by: m.by === "claude" ? "claude" : "you", kind: m.kind!, points, colour: m.colour!, ...(real(m.radius) && m.radius > 0 && { radius: m.radius }), ...(typeof m.text === "string" && m.text && { text: m.text.slice(0, 80) }) }];
    });
  const { auto, teleop } = (v ?? {}) as Partial<Marks>;
  return { auto: read(auto), teleop: read(teleop) };
}

export function drawMarks(ctx: CanvasRenderingContext2D, view: FieldView, marks: readonly Mark[]): void {
  ctx.save();
  ctx.lineJoin = ctx.lineCap = "round";
  const dark = "rgba(15, 16, 18, 0.8)";
  for (const { kind, points, colour, radius = 0.6, text } of marks) {
    const at = points.map(([x, y]) => view.toCanvas(x, y));
    const [first, last] = [at[0]!, at.at(-1)!];
    const r = radius * view.scale;
    const shape = new Path2D();
    if (kind === "circle") shape.arc(...first, r, 0, 2 * Math.PI);
    else if (kind === "box") shape.rect(...first, last[0] - first[0], last[1] - first[1]);
    else if (kind !== "text") {
      shape.moveTo(...first);
      // a tap is a dot
      if (at.length === 1) shape.lineTo(...first);
      for (let k = 1; k < at.length - 1; k++) shape.quadraticCurveTo(...at[k]!, (at[k]![0] + at[k + 1]![0]) / 2, (at[k]![1] + at[k + 1]![1]) / 2);
      shape.lineTo(...last);
      if (kind === "arrow") {
        const from = [...at].reverse().find((p) => Math.hypot(p[0] - last[0], p[1] - last[1]) > 10) ?? first;
        const way = Math.atan2(last[1] - from[1], last[0] - from[0]);
        for (const side of [-1, 1]) {
          shape.moveTo(...last);
          shape.lineTo(last[0] - 15 * Math.cos(way + side * 0.5), last[1] - 15 * Math.sin(way + side * 0.5));
        }
      }
    }
    if (kind === "circle" || kind === "box") {
      ctx.globalAlpha = 0.15;
      ctx.fillStyle = colour;
      ctx.fill(shape);
      ctx.globalAlpha = 1;
    }
    for (const [width, stroke] of [[7, dark], [4, colour]] as const) {
      ctx.lineWidth = width;
      ctx.strokeStyle = stroke;
      ctx.stroke(shape);
    }
    if (!text) continue;
    ctx.font = "700 14px 'Figtree Variable', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // beside what it names, and inside the picture
    const half = ctx.measureText(text).width / 2 + 6;
    const y = kind === "text" ? first[1] : kind === "circle" ? first[1] - r - 13 : first[1] + (last[1] > first[1] ? -15 : 15);
    const where = [Math.max(half, Math.min(view.width - half, first[0])), Math.max(12, Math.min(view.height - 12, y))] as const;
    ctx.lineWidth = 4;
    ctx.strokeStyle = dark;
    ctx.strokeText(text, ...where);
    ctx.fillStyle = colour;
    ctx.fillText(text, ...where);
  }
  ctx.restore();
}

/** The user's drawings in words, for Claude: where each goes, by a few of its places. */
export function marksWords(marks: readonly Mark[], teams: readonly { readonly team: string; readonly colour?: string }[] = []): string {
  const at = ([x, y]: Place) => `(${x.toFixed(1)}, ${y.toFixed(1)})`;
  const few = (points: readonly Place[]) => Array.from({ length: Math.min(6, points.length) }, (_, i) => points[Math.round((i * (points.length - 1)) / Math.max(1, Math.min(6, points.length) - 1))]!);
  const own = marks.filter((m) => m.by === "you");
  const name = (c: string) => teams.find((t) => t.colour === c)?.team ?? PEN_COLOURS.find((p) => p[1] === c)?.[0].toLowerCase() ?? c;
  return own.length === 0 ? "" : `drawn by the user, metres with our wall at -x: ${own.slice(-20).map((m) => `${name(m.colour)}${m.kind === "line" ? "" : ` ${m.kind}`} ${few(m.points).map(at).join(" to ")}${m.kind === "circle" ? `, ${m.radius} m round` : ""}`).join("; ")}`;
}

// A team's map on the field: its heat map, a trip, and its shots. For the card Claude shows (teamMapView.ts) and the Plan page's
// teleop (matchMap.ts).

import { draftSpec, makeEditorPath, type FieldDoc, type Project } from "../model/project.ts";
import { drawField } from "../ui/draw.ts";
import type { FieldView } from "../ui/fieldView.ts";
import { CELL, type TeamMap, type TeamPart } from "./teamMap.ts";

/** This share of the squares are under the top of the scale, so one parking place doesn't dim the rest. */
const TOP = 0.995;
const NOTHING = makeEditorPath("Map", draftSpec({ waypoints: [], maxMetersPerSecond: 1, maxMetersPerSecondSquared: 1 }), 0);

/** The field with no paths, spots or robot on it. */
export function drawEmptyField(ctx: CanvasRenderingContext2D, view: FieldView, { field, robot, settings }: Pick<Project, "field" | "robot" | "settings">): void {
  drawField(ctx, {
    view,
    project: { autos: [], paths: [NOTHING], namedPoints: [], field, robot, settings },
    image: null,
    active: NOTHING,
    geometry: null,
    analysis: null,
    selection: null,
    tool: "measure",
    playbackT: 0,
    showPlaybackRobot: false,
    hoverS: Number.NaN,
    draftObstacle: null,
    live: null,
    liveProgress: null,
    geometryOf: () => null,
    ghost: null,
  });
}

/** Draws as a team sees the field: 0, 0 is its middle, the team's own wall is at -x, and y runs down. `opponent` is at the far end. */
export function inTeamFrame(ctx: CanvasRenderingContext2D, view: FieldView, opponent: boolean, draw: () => void): void {
  const [[x, y], [alongX], [, alongY]] = [view.toCanvas(0, 0), view.toCanvas(1, 0), view.toCanvas(0, 1)];
  const turn = opponent ? -1 : 1;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(turn * Math.sign(alongX - x), turn * Math.sign(y - alongY));
  draw();
  ctx.restore();
}

/** What the strongest colour stands for, seconds a match in a square. */
const topOf = (heat: readonly number[]) => {
  const some = heat.filter((v) => v > 0).sort((a, b) => a - b);
  return some[Math.min(some.length - 1, Math.floor(TOP * some.length))] ?? 1;
};

/** Each square is drawn as this many by this many, so an edge in the colours is sharp. */
const FINE = 8;
const painted = new WeakMap<TeamPart, Map<string, HTMLCanvasElement>>();

/** A line round where it was for more than `from` of the most time. */
export interface Line { readonly from: number; readonly colour: readonly [number, number, number] }

/** `colour` is red, green, blue and how solid, 0 to 255, for 0 to 1 of the most time. `name` is the same for the same colours. */
function paint({ columns, rows }: TeamMap, part: TeamPart, name: string, colour: (f: number) => readonly [number, number, number, number], line?: Line): HTMLCanvasElement {
  const kept = painted.get(part) ?? new Map<string, HTMLCanvasElement>();
  painted.set(part, kept);
  const old = kept.get(name);
  if (old) return old;
  const canvas = document.createElement("canvas");
  const [w, h] = [(canvas.width = columns * FINE), (canvas.height = rows * FINE)];
  const c = canvas.getContext("2d")!;
  const image = c.createImageData(w, h);
  const top = topOf(part.heat);
  const clamp = (v: number, n: number) => Math.max(0, Math.min(n - 1, v));
  // between the middles of the four squares round it, and smooth as it crosses from one to the next
  const between = (at: number, n: number) => {
    const v = (at + 0.5) / FINE - 0.5;
    const i = Math.floor(v);
    return [clamp(i, n), clamp(i + 1, n), v - i] as const;
  };
  const shares = new Float32Array(w * h);
  const across = Array.from({ length: w }, (_, x) => between(x, columns));
  for (let y = 0; y < h; y++) {
    const [j0, j1, v] = between(h - 1 - y, rows);
    for (let x = 0; x < w; x++) {
      const [i0, i1, u] = across[x]!;
      const at = (i: number, j: number) => part.heat[j * columns + i]!;
      const s = (1 - v) * ((1 - u) * at(i0, j0) + u * at(i1, j0)) + v * ((1 - u) * at(i0, j1) + u * at(i1, j1));
      // where it was for a while and where it lived are both to be seen
      if (s > 0) image.data.set(colour((shares[y * w + x] = (s / top) ** 0.7)), 4 * (y * w + x));
    }
  }
  if (line) {
    const out = (i: number) => !(shares[i]! >= line.from);
    shares.forEach((s, i) => {
      if (s >= line.from && (out(i - 1) || out(i + 1) || out(i - w) || out(i + w))) image.data.set([...line.colour, 255], 4 * i);
    });
  }
  c.putImageData(image, 0, 0);
  kept.set(name, canvas);
  return canvas;
}

export function drawHeat(ctx: CanvasRenderingContext2D, scale: number, map: TeamMap, part: TeamPart, field: FieldDoc, name: string, colour: (f: number) => readonly [number, number, number, number], line?: Line): void {
  const fine = paint(map, part, name, colour, line);
  const [halfLength, halfWidth] = [(field.lengthMeters / 2) * scale, (field.widthMeters / 2) * scale];
  ctx.save();
  ctx.beginPath();
  ctx.rect(-halfLength, -halfWidth, 2 * halfLength, 2 * halfWidth);
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(fine, -halfLength, halfWidth - map.rows * CELL * scale, map.columns * CELL * scale, map.rows * CELL * scale);
  ctx.restore();
}

/** The middle of the square it was in the most; null with none. */
export function hottest({ columns, rows }: TeamMap, { heat }: TeamPart, field: FieldDoc): readonly [number, number] | null {
  const most = Math.max(...heat);
  const i = heat.indexOf(most);
  return most > 0 && rows > 0 ? [((i % columns) + 0.5) * CELL - field.lengthMeters / 2, (Math.floor(i / columns) + 0.5) * CELL - field.widthMeters / 2] : null;
}

/** A trip, with arrows along it; `dashed` for an opponent's. */
export function drawRoute(ctx: CanvasRenderingContext2D, scale: number, path: readonly (readonly [number, number])[], colour: string, dashed = false): void {
  const at = path.map(([x, y]) => [x * scale, -y * scale] as const);
  ctx.save();
  ctx.lineJoin = ctx.lineCap = "round";
  const line = (width: number, stroke: string) => {
    ctx.beginPath();
    // through the middles between points, as they are half a second apart
    at.forEach(([x, y], k) => {
      const next = at[k + 1];
      if (k === 0) ctx.moveTo(x, y);
      else if (next) ctx.quadraticCurveTo(x, y, (x + next[0]) / 2, (y + next[1]) / 2);
      else ctx.lineTo(x, y);
    });
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  };
  line(7, "rgba(27, 28, 30, 0.9)");
  if (dashed) ctx.setLineDash([9, 7]);
  line(3, colour);
  ctx.setLineDash([]);
  for (let k = 3; k < at.length - 1; k += 5) {
    const [[ax, ay], [bx, by]] = [at[k - 1]!, at[k + 1]!];
    if (Math.hypot(bx - ax, by - ay) < 8) continue;
    ctx.save();
    ctx.translate((ax + bx) / 4 + at[k]![0] / 2, (ay + by) / 4 + at[k]![1] / 2);
    ctx.rotate(Math.atan2(by - ay, bx - ax));
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-5, -6);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fillStyle = colour;
    ctx.strokeStyle = "rgba(27, 28, 30, 0.9)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

/** The most shots from one place, for how big the dots are. */
export const mostShots = (parts: readonly TeamPart[]) => parts.reduce((n, p) => [...(p.scored ?? []), ...(p.passed ?? [])].reduce((m, s) => Math.max(m, s[2]), n), 1);

/** A dot for each place it shot from, as big as how often: `biggest` metres round for the most. */
export function drawShots(ctx: CanvasRenderingContext2D, scale: number, spots: TeamPart["scored"], most: number, colour: string, biggest = 0.45): void {
  ctx.save();
  ctx.globalAlpha = 0.75;
  ctx.fillStyle = colour;
  ctx.strokeStyle = "#1b1c1e";
  ctx.lineWidth = 1;
  for (const [x, y, n] of spots ?? []) {
    ctx.beginPath();
    ctx.arc(x * scale, -y * scale, Math.max(2, biggest * scale * Math.sqrt(n / most)), 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

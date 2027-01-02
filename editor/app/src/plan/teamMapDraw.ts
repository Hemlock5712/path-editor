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

/** `colour` is red, green, blue and how solid, 0 to 255, for 0 to 1 of the most time. */
export function drawHeat(ctx: CanvasRenderingContext2D, scale: number, { columns, rows }: TeamMap, { heat }: TeamPart, field: FieldDoc, colour: (f: number) => readonly [number, number, number, number]): void {
  const small = document.createElement("canvas");
  [small.width, small.height] = [columns, rows];
  const c = small.getContext("2d")!;
  const image = c.createImageData(columns, rows);
  const top = topOf(heat);
  // where it was for a while and where it lived are both to be seen
  heat.forEach((s, i) => image.data.set(colour((s / top) ** 0.7), 4 * ((rows - 1 - Math.floor(i / columns)) * columns + (i % columns))));
  c.putImageData(image, 0, 0);
  const [halfLength, halfWidth] = [(field.lengthMeters / 2) * scale, (field.widthMeters / 2) * scale];
  ctx.save();
  ctx.beginPath();
  ctx.rect(-halfLength, -halfWidth, 2 * halfLength, 2 * halfWidth);
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, -halfLength, halfWidth - rows * CELL * scale, columns * CELL * scale, rows * CELL * scale);
  ctx.restore();
}

/** A trip, with arrows along it. */
export function drawRoute(ctx: CanvasRenderingContext2D, scale: number, path: readonly (readonly [number, number])[], colour: string): void {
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
  line(3, colour);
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

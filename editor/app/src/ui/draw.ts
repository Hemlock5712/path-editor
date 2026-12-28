// Draws the field view. Pure drawing from a model: no state, no events. Positions along the path
// come from the core (the main-thread geometry for the line itself, so it follows a drag at once,
// and the worker's analysis for speeds, headings and checks).

import { BUMPERS, eventMeters, type Footprint, type PathGeometry, type RotationTarget } from "../../../core/src/index.ts";
import type { Analysis, Check, Stations } from "../compute/analysis.ts";
import { outlineAtS } from "../compute/footprints.ts";
import type { BlockedAt } from "../compute/optimiser.ts";
import type { EditorPath, Project } from "../model/project.ts";
import type { Selection, Tool } from "../state/editor.ts";
import type { FieldView } from "./fieldView.ts";
import type { FlowState } from "../state/flow.ts";
import { drawFieldArt, FONT } from "./fieldArt.ts";
import { piles } from "./pick.ts";
import { drawDeleteHandle, drawFlow, drawZoneChips, type ItemRef } from "./drawItems.ts";

/** The field image's field rectangle in image pixels (AdvantageScope's 2026 field, as on master). */
export const IMAGE_FIELD = { x: 524, y: 95, w: 3378 - 524, h: 1489 - 95 };

/** A tangent handle is this long (metres) at tangentScale 1: clear of the knob that turns the robot. */
export const TANGENT_HANDLE_METERS = 1.0;

export const COLOURS = {
  background: "#1b1c1e",
  grid: "rgba(255,255,255,0.045)",
  axis: "rgba(255,255,255,0.09)",
  obstacle: "rgba(248,113,113,0.13)",
  /** What the bumpers can't go through, whoever drew it: lighter than the floor, with a bright edge. */
  solid: "rgba(243,242,239,0.16)",
  solidEdge: "rgba(243,242,239,0.75)",
  /** One the path hits. */
  hit: "rgba(239,68,68,0.45)",
  obstacleEdge: "rgba(248,113,113,0.7)",
  collision: "#ef4444",
  waypoint: "#f3f2ef",
  selected: "#8fb8ff",
  linked: "#facc15",
  rotation: "#22d3ee",
  face: "#c084fc",
  /** A heading the planner adds, until it is applied. */
  planned: "#c4a7ff",
  constraint: "rgba(120,205,255,0.32)",
  event: "#8fd6b4",
  eventLit: "#a7f3d0",
  error: "#ef4444",
  warning: "#f59e0b",
  robot: "rgba(56,189,248,0.25)",
  /** A mechanism out past the bumpers (an event's footprint). */
  mechanism: "#fb923c",
  live: "#f472b6",
};

export interface LivePose {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}

/** What the robot reports, in real field coordinates (whichever alliance it is on). */
export interface LiveRobot {
  /** The measured pose, if a pose topic is set. */
  readonly pose?: LivePose;
  /** The follower's reference, from its telemetry. */
  readonly reference?: LivePose;
}

/** The follower's progress, drawn on the path when the editor shows the path the robot is running. */
export interface LiveProgress {
  readonly pathName: string;
  readonly progressMeters: number;
}

export interface DrawModel {
  /** The field's own spots, to show beside the project's points. */
  readonly fieldSpots?: readonly { readonly name: string; readonly x: number; readonly y: number }[];
  readonly view: FieldView;
  readonly image: HTMLImageElement | null;
  readonly project: Project;
  readonly active: EditorPath;
  readonly geometry: PathGeometry | null;
  readonly analysis: Analysis | null;
  readonly selection: Selection | null;
  readonly tool: Tool;
  readonly playbackT: number;
  readonly showPlaybackRobot: boolean;
  readonly hoverS: number;
  readonly draftObstacle: readonly (readonly [number, number])[] | null;
  readonly live: LiveRobot | null;
  readonly liveProgress: LiveProgress | null;
  /** The main-thread geometry of any spec (the other tabs are drawn from it). */
  readonly geometryOf: (spec: EditorPath["spec"]) => PathGeometry | null;
  /** The optimiser's proposal for the active path, drawn dashed with its waypoints. */
  readonly ghost: EditorPath["spec"] | null;
  /** How many of the ghost's rotation targets (its last ones) the planner added. */
  readonly ghostHeadings?: number;
  /** Where a proposed path is under the margin but doesn't hit. */
  readonly tight?: { readonly x: number; readonly y: number } | null;
  /** Where the optimiser couldn't clear an obstacle. */
  readonly blocked?: BlockedAt | null;
  /** The item under the pointer, highlighted. */
  readonly hover?: { readonly kind: "waypoint" | "turn" | "rotation"; readonly index: number } | null;
  /** The item showing a delete × (under the pointer, or selected), and whether the pointer is on the ×. */
  readonly deletable?: ItemRef | null;
  readonly deleteHot?: boolean;
  /** A guided flow in progress, and the field point under the pointer (its previews follow it). */
  readonly flow?: FlowState;
  readonly flowHover?: { readonly x: number; readonly y: number } | null;
  /** The Measure tool's line (red frame). */
  readonly measure?: { readonly a: readonly [number, number]; readonly b: readonly [number, number] } | null;
  /** What a click at the pointer does, beside it (canvas pixels). */
  readonly clickHint?: { readonly px: number; readonly py: number; readonly text: string } | null;
  /** Draw: where the next click puts a point, from the waypoint it follows, and the one it goes in before. */
  readonly drawNext?: { readonly from: { readonly x: number; readonly y: number } | null; readonly to: { readonly x: number; readonly y: number } | null; readonly before: { readonly x: number; readonly y: number } | null } | null;
}

/** Linear interpolation of a station column at s. */
export function atS(st: Stations, column: Float64Array, s: number): number {
  const n = st.s.length;
  if (n === 0) return Number.NaN;
  if (s <= st.s[0]!) return column[0]!;
  if (s >= st.s[n - 1]!) return column[n - 1]!;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (st.s[mid]! <= s) lo = mid;
    else hi = mid;
  }
  const f = (s - st.s[lo]!) / (st.s[hi]! - st.s[lo]! || 1);
  return column[lo]! + f * (column[hi]! - column[lo]!);
}

/** Heading interpolated the short way round. */
export function headingAtS(st: Stations, s: number): number {
  const n = st.s.length;
  // (binary search: this runs for every robot on every frame)
  let lo = 0;
  let top = Math.max(0, n - 2);
  while (lo < top) {
    const mid = (lo + top + 1) >> 1;
    if (st.s[mid]! <= s) lo = mid;
    else top = mid - 1;
  }
  const hi = Math.min(n - 1, lo + 1);
  const a = st.heading[lo]!;
  const b = st.heading[hi]!;
  const f = Math.max(0, Math.min(1, (s - st.s[lo]!) / (st.s[hi]! - st.s[lo]! || 1)));
  return a + f * Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

/** Slow, middling, fast: blue, yellow, orange. */
const SPEED_RAMP = [
  [120, 205, 255],
  [255, 232, 120],
  [255, 170, 92],
] as const;

export function speedColour(fraction: number): string {
  const f = 2 * Math.max(0, Math.min(1, fraction));
  const i = f < 1 ? 0 : 1;
  const mix = (c: 0 | 1 | 2) => Math.round(SPEED_RAMP[i]![c] + (SPEED_RAMP[i + 1]![c] - SPEED_RAMP[i]![c]) * (f - i));
  return `rgb(${mix(0)}, ${mix(1)}, ${mix(2)})`;
}

export function rotationTargetS(t: RotationTarget, geometry: PathGeometry): number {
  return Number.isNaN(t.waypoint) ? t.meters : geometry.sAtWaypoint(t.waypoint);
}

export function drawField(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const { view } = m;
  ctx.fillStyle = COLOURS.background;
  ctx.fillRect(0, 0, view.width, view.height);
  drawFieldImage(ctx, m);
  drawGrid(ctx, m);
  drawObstacles(ctx, m);
  for (const p of m.project.paths) if (p.id !== m.active.id) drawOtherPath(ctx, m, p);
  drawPathEdge(ctx, m);
  drawZones(ctx, m);
  drawChecks(ctx, m);
  drawMechanismStretches(ctx, m);
  drawPath(ctx, m);
  drawCollisions(ctx, m);
  drawGhost(ctx, m);
  drawBlocked(ctx, m);
  drawFootprints(ctx, m);
  drawRotationTargets(ctx, m);
  drawHeadingGhost(ctx, m);
  drawWaypoints(ctx, m);
  drawEvents(ctx, m);
  drawFieldSpots(ctx, m);
  drawNamedPoints(ctx, m);
  drawZoneChips(ctx, m);
  if (m.flow) drawFlow(ctx, m, m.flow, m.flowHover ?? null);
  drawDeleteHandle(ctx, m, m.deletable ?? null, m.deleteHot === true);
  drawDraftObstacle(ctx, m);
  drawHover(ctx, m);
  drawMeasure(ctx, m);
  drawNextPoint(ctx, m);
  if (m.showPlaybackRobot) drawPlaybackRobot(ctx, m);
  drawLive(ctx, m);
  drawLegend(ctx, m);
  drawClickHint(ctx, m);
}

/** What the field backdrop needs: the view, the image, and the field's size. */
export type FieldBackdrop = Pick<DrawModel, "view" | "image"> & { readonly project: Pick<Project, "field"> };

let fieldCache: { image: HTMLImageElement | null; w: number; h: number; canvas: HTMLCanvasElement } | null = null;

/** The field w × h px (its photo, or drawn plain without one), made once per size. */
function scaledField(image: HTMLImageElement | null, w: number, h: number, field: Project["field"]): HTMLCanvasElement | null {
  if (fieldCache && fieldCache.image === image && fieldCache.w === w && fieldCache.h === h) return fieldCache.canvas;
  if (w < 1 || h < 1 || typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext("2d");
  if (!c) return null;
  if (image) c.drawImage(image, IMAGE_FIELD.x, IMAGE_FIELD.y, IMAGE_FIELD.w, IMAGE_FIELD.h, 0, 0, w, h);
  else drawFieldArt(c, w, h, field.lengthMeters, field.widthMeters);
  fieldCache = { image, w, h, canvas };
  return canvas;
}

export function drawFieldImage(ctx: CanvasRenderingContext2D, m: FieldBackdrop): void {
  const { view } = m;
  const L = m.project.field.lengthMeters;
  const W = m.project.field.widthMeters;
  // The field itself never flips (red on the left, blue on the right: blue's wall is at +x, as in WPILib 2027).
  // Drawing it is the costliest thing on a frame, so it's done once per size, in screen pixels, and copied after.
  const [x0, y0] = view.toCanvasRaw(-L / 2, W / 2);
  const w = L * view.scale;
  const h = W * view.scale;
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  // zoomed right in, a full-size copy would be huge: past this it is stretched a little
  const k = Math.min(dpr, 4096 / w);
  const backdrop = scaledField(m.image, Math.round(w * k), Math.round(h * k), m.project.field);
  ctx.globalAlpha = m.image ? 0.72 : 1;
  if (backdrop) ctx.drawImage(backdrop, x0, y0, w, h);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = "#5d6067";
  ctx.lineWidth = 2;
  ctx.strokeRect(x0, y0, w, h);
}

export function drawGrid(ctx: CanvasRenderingContext2D, m: FieldBackdrop): void {
  const { view } = m;
  const L = m.project.field.lengthMeters / 2;
  const W = m.project.field.widthMeters / 2;
  const toPx = (x: number, y: number) => view.toCanvasRaw(x, y);
  ctx.lineWidth = 1;
  for (let x = Math.ceil(-L); x <= L; x++) {
    ctx.strokeStyle = x === 0 ? COLOURS.axis : COLOURS.grid;
    const [ax, ay] = toPx(x, -W);
    const [bx, by] = toPx(x, W);
    line(ctx, ax, ay, bx, by);
  }
  for (let y = Math.ceil(-W); y <= W; y++) {
    ctx.strokeStyle = y === 0 ? COLOURS.axis : COLOURS.grid;
    const [ax, ay] = toPx(-L, y);
    const [bx, by] = toPx(L, y);
    line(ctx, ax, ay, bx, by);
  }
}

function line(ctx: CanvasRenderingContext2D, ax: number, ay: number, bx: number, by: number): void {
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.stroke();
}

/** The side of the wall the bumpers hit, in red. */
function drawHitWall(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const [L, W] = [m.project.field.lengthMeters / 2, m.project.field.widthMeters / 2];
  ctx.strokeStyle = COLOURS.collision;
  ctx.lineWidth = 4;
  for (const c of collisions(m.analysis!)) {
    const p = c.what === "field wall" && m.geometry?.sample((c.sFrom + c.sTo) / 2);
    if (!p) continue;
    const { xMeters: x, yMeters: y } = p;
    const alongX = W - Math.abs(y) < L - Math.abs(x);
    const [sx, sy] = [Math.sign(x) || 1, Math.sign(y) || 1];
    const [a, b] = alongX ? [m.view.toCanvas(-L, sy * W), m.view.toCanvas(L, sy * W)] : [m.view.toCanvas(sx * L, -W), m.view.toCanvas(sx * L, W)];
    line(ctx, a[0], a[1], b[0], b[1]);
  }
}

function drawObstacles(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  // Obstacles are fixed field features: drawn in the displayed frame without flipping
  const { view } = m;
  const busy = busyBoxes(ctx, m);
  const hits = new Set(m.analysis ? collisions(m.analysis).map((c) => c.what) : []);
  if (hits.has("field wall")) drawHitWall(ctx, m);
  m.project.field.obstacles.forEach((o, i) => {
    if (o.polygon.length === 0) return;
    const selected = m.selection?.kind === "obstacle" && m.selection.index === i;
    ctx.beginPath();
    o.polygon.forEach(([x, y], j) => {
      const [px, py] = view.toCanvasRaw(x, y);
      if (j === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    const working = selected || m.tool === "obstacle";
    const hit = hits.has(o.name);
    ctx.fillStyle = hit ? COLOURS.hit : working ? COLOURS.obstacle : COLOURS.solid;
    ctx.fill();
    ctx.strokeStyle = selected ? COLOURS.selected : hit ? COLOURS.collision : working ? COLOURS.obstacleEdge : COLOURS.solidEdge;
    ctx.lineWidth = selected || hit ? 2 : 1.5;
    ctx.stroke();
    if (!working) return;
    {
      for (const [x, y] of o.polygon) {
        const [px, py] = view.toCanvasRaw(x, y);
        ctx.fillStyle = COLOURS.obstacleEdge;
        ctx.fillRect(px - 4, py - 4, 8, 8);
      }
    }
    const [cx, cy] = o.polygon.reduce(([sx, sy], [x, y]) => [sx + x / o.polygon.length, sy + y / o.polygon.length], [0, 0]);
    ctx.font = `13px ${FONT}`;
    const [lx, ly] = view.toCanvasRaw(cx, cy);
    const w = ctx.measureText(o.name).width;
    // the field's own labels give way: faded under a named point's label or a waypoint's robot
    const box = { x0: lx - w / 2, x1: lx + w / 2, y0: ly - 12, y1: ly + 3 };
    ctx.fillStyle = busy.some((b) => b.x0 < box.x1 && b.x1 > box.x0 && b.y0 < box.y1 && b.y1 > box.y0) ? "rgba(254,202,202,0.18)" : "rgba(254,202,202,0.75)";
    ctx.textAlign = "center";
    ctx.fillText(o.name, lx, ly);
    ctx.textAlign = "left";
  });
}

/** Where the active path's robots and the named points' labels are, canvas px (the field's labels avoid them). */
function busyBoxes(ctx: CanvasRenderingContext2D, m: DrawModel): { x0: number; x1: number; y0: number; y1: number }[] {
  ctx.font = `13px ${FONT}`;
  const out = m.project.namedPoints.map((p) => {
    const [x, y] = m.view.toCanvas(p.x, p.y);
    return { x0: x - 10, x1: x + 11 + ctx.measureText(p.name).width, y0: y - 21, y1: y + 10 };
  });
  const r = (Math.hypot(m.project.robot.bumperLengthMeters, m.project.robot.bumperWidthMeters) / 2) * m.view.scale;
  for (const w of m.active.spec.waypoints) {
    const [x, y] = m.view.toCanvas(w.xMeters, w.yMeters);
    out.push({ x0: x - r, x1: x + r, y0: y - r, y1: y + r });
  }
  return out;
}

/** Points along a geometry every step metres, as canvas pixels. */
function polyline(view: FieldView, g: PathGeometry, from: number, to: number, step: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  const n = Math.max(2, Math.ceil((to - from) / step) + 1);
  for (let i = 0; i < n; i++) {
    const s = from + ((to - from) * i) / (n - 1);
    const p = g.sample(s);
    const [x, y] = view.toCanvas(p.xMeters, p.yMeters);
    out.push([x, y, s]);
  }
  return out;
}

function drawOtherPath(ctx: CanvasRenderingContext2D, m: DrawModel, p: EditorPath): void {
  const g = m.geometryOf(p.spec);
  if (!g) return;
  const pts = polyline(m.view, g, 0, g.lengthMeters, 0.05);
  ctx.strokeStyle = p.colour;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 2;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawGhost(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const g = m.ghost ? m.geometryOf(m.ghost) : null;
  if (!g || !m.ghost) return;
  const pts = polyline(m.view, g, 0, g.lengthMeters, 0.03);
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.stroke();
  ctx.setLineDash([]);
  for (const w of m.ghost.waypoints) {
    const [x, y] = m.view.toCanvas(w.xMeters, w.yMeters);
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x - 4, y - 4, 8, 8);
  }
  const targets = m.ghost.rotationTargets;
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  for (const t of targets.slice(targets.length - (m.ghostHeadings ?? 0))) {
    const p = g.sample(rotationTargetS(t, g));
    drawRobot(ctx, m, p.xMeters, p.yMeters, t.headingRadians, COLOURS.planned, "rgba(196,167,255,0.12)");
  }
  ctx.setLineDash([]);
  if (m.tight) {
    const [x, y] = m.view.toCanvas(m.tight.x, m.tight.y);
    ctx.strokeStyle = COLOURS.warning;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(x, y, 16, 0, 2 * Math.PI);
    ctx.stroke();
  }
}

/** The spot the optimiser couldn't clear (a ring). */
function drawBlocked(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const b = m.blocked;
  if (!b) return;
  const [x, y] = m.view.toCanvas(b.x, b.y);
  ctx.strokeStyle = COLOURS.collision;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x, y, 16, 0, 2 * Math.PI);
  ctx.stroke();
}

/** The speed colours, precomputed: drawing a long path picks from these instead of building one per segment. */
const SPEED_STEPS = 48;
const SPEED_COLOURS = Array.from({ length: SPEED_STEPS + 1 }, (_, k) => speedColour(k / SPEED_STEPS));

/** A dark edge under the path keeps it clear of whatever it crosses. */
function drawPathEdge(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const g = m.geometry;
  if (!g) return;
  ctx.lineWidth = 11;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(27,28,30,0.85)";
  ctx.beginPath();
  polyline(m.view, g, 0, g.lengthMeters, Math.max(0.02, 2 / m.view.scale)).forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.stroke();
  ctx.lineJoin = "miter";
  ctx.lineCap = "butt";
}

function drawPath(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const g = m.geometry;
  if (!g) return;
  // about 2 px a segment (but never finer than 2 cm), and one stroke per run of the same colour, so a long
  // path draws in a few strokes rather than thousands
  const pts = polyline(m.view, g, 0, g.lengthMeters, Math.max(0.02, 2 / m.view.scale));
  const a = m.analysis;
  let vmax = 0.1;
  if (a) for (const v of a.stations.v) if (v > vmax) vmax = v;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 5.5;
  let colour = -1;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0, s0] = pts[i - 1]!;
    const [x1, y1] = pts[i]!;
    const k = a ? Math.round(Math.max(0, Math.min(1, atS(a.stations, a.stations.v, s0) / vmax)) * SPEED_STEPS) : 0;
    if (k !== colour) {
      if (colour >= 0) ctx.stroke();
      ctx.strokeStyle = a ? SPEED_COLOURS[k]! : m.active.colour;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      colour = k;
    }
    ctx.lineTo(x1, y1);
  }
  if (colour >= 0) ctx.stroke();
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
}

/** Where the swept bumpers (or footprint) hit an obstacle or the wall: the path turns red there, with the outline at the middle. */
function drawCollisions(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const a = m.analysis;
  const g = m.geometry;
  if (!a || !g) return;
  for (const c of collisions(a)) {
    band(ctx, m, c.sFrom, c.sTo, COLOURS.collision, 5);
    const s = (c.sFrom + c.sTo) / 2;
    const p = g.sample(s);
    const corners = footprintOutline(m.view, p.xMeters, p.yMeters, headingAtS(a.stations, s), outlineAtS(a.outlines, s).footprint);
    ctx.strokeStyle = COLOURS.collision;
    ctx.lineWidth = 2;
    ctx.beginPath();
    corners.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.stroke();
  }
}

/** Where an event has a mechanism out: a band under the path, so it's clear where the robot is bigger. */
function drawMechanismStretches(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const a = m.analysis;
  if (!a) return;
  ctx.save();
  ctx.globalAlpha = 0.35;
  for (const r of a.outlines) if (r.outline.footprint.name !== BUMPERS || r.outline.retracting.length > 0) band(ctx, m, r.sFrom, r.sTo, COLOURS.mechanism, 12);
  ctx.restore();
}

/** The footprint in force at s on the active path, or null where it's the bumpers alone. */
function mechanismAt(m: DrawModel, s: number): Footprint | null {
  const a = m.analysis;
  if (!a || !Number.isFinite(s)) return null;
  const o = outlineAtS(a.outlines, s);
  return o.footprint.name === BUMPERS && o.retracting.length === 0 ? null : o.footprint;
}

/** A mechanism's outline (dashed, around the bumpers) at a pose on the path, if one is out at s. */
function drawMechanism(ctx: CanvasRenderingContext2D, m: DrawModel, x: number, y: number, heading: number, s: number, alpha = 1): void {
  const f = mechanismAt(m, s);
  if (!f) return;
  const pts = footprintOutline(m.view, x, y, heading, f);
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.setLineDash([4, 3]);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COLOURS.mechanism;
  ctx.beginPath();
  pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

/** The stretches where the swept bumpers touch an obstacle or the field wall. */
export function collisions(a: Analysis): Check[] {
  return a.checks.filter((c) => c.kind === "bumper" && c.severity === "error");
}

/** Draws a stretch of the active path as a wide translucent band. */
function band(ctx: CanvasRenderingContext2D, m: DrawModel, from: number, to: number, colour: string, width: number): void {
  const g = m.geometry;
  if (!g || !(to > from)) return;
  const pts = polyline(m.view, g, Math.max(0, from), Math.min(g.lengthMeters, to), 0.03);
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.stroke();
  ctx.lineCap = "butt";
}

function drawZones(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const g = m.geometry;
  if (!g) return;
  const spec = m.active.spec;
  spec.constraintZones.forEach((z, i) => {
    const sel = m.selection?.kind === "constraint" && m.selection.index === i;
    band(ctx, m, g.sAtWaypoint(z.fromWaypoint), g.sAtWaypoint(z.toWaypoint), sel ? "rgba(120,205,255,0.55)" : COLOURS.constraint, 14);
  });
  spec.facePointZones.forEach((z, i) => {
    const sel = m.selection?.kind === "face" && m.selection.index === i;
    const from = g.sAtWaypoint(z.fromWaypoint);
    const to = g.sAtWaypoint(z.toWaypoint);
    band(ctx, m, from, to, sel ? "rgba(192,132,252,0.55)" : "rgba(192,132,252,0.28)", 10);
    const [px, py] = m.view.toCanvas(z.point.x, z.point.y);
    // sight lines from the zone's ends to the point
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = COLOURS.face;
    ctx.lineWidth = 1;
    for (const s of [from, to]) {
      const p = g.sample(s);
      const [x, y] = m.view.toCanvas(p.xMeters, p.yMeters);
      line(ctx, x, y, px, py);
    }
    ctx.setLineDash([]);
    ctx.lineWidth = sel ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.arc(px, py, 7, 0, 2 * Math.PI);
    ctx.stroke();
    line(ctx, px - 10, py, px + 10, py);
    line(ctx, px, py - 10, px, py + 10);
    ctx.fillStyle = COLOURS.face;
    ctx.font = `13px ${FONT}`;
    ctx.fillText(`face ${i + 1}`, px + 9, py - 9);
  });
}

function drawChecks(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const a = m.analysis;
  if (!a) return;
  for (const c of a.checks) {
    const colour =
      c.severity === "error" ? "rgba(239,68,68,0.55)" : c.severity === "info" ? "rgba(59,130,246,0.3)" : "rgba(245,158,11,0.45)";
    if (c.sTo - c.sFrom < 0.02) {
      const g = m.geometry;
      if (!g) continue;
      const p = g.sample(c.sFrom);
      const [x, y] = m.view.toCanvas(p.xMeters, p.yMeters);
      ctx.strokeStyle = colour;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, 12, 0, 2 * Math.PI);
      ctx.stroke();
    } else {
      band(ctx, m, c.sFrom, c.sTo, colour, 20);
    }
  }
}

/** A footprint's rectangle at a red-frame pose, in canvas pixels. */
export function footprintOutline(view: FieldView, x: number, y: number, heading: number, f: Footprint): [number, number][] {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return [
    [f.frontMeters, f.leftMeters],
    [-f.backMeters, f.leftMeters],
    [-f.backMeters, -f.rightMeters],
    [f.frontMeters, -f.rightMeters],
  ].map(([u, v]) => view.toCanvas(x + u! * c - v! * s, y + u! * s + v! * c));
}

/** The bumper rectangle at a red-frame pose, in canvas pixels. */
export function robotOutline(view: FieldView, x: number, y: number, heading: number, length: number, width: number): [number, number][] {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return [
    [length / 2, width / 2],
    [-length / 2, width / 2],
    [-length / 2, -width / 2],
    [length / 2, -width / 2],
  ].map(([u, v]) => view.toCanvas(x + u! * c - v! * s, y + u! * s + v! * c));
}

function drawRobot(
  ctx: CanvasRenderingContext2D,
  m: DrawModel,
  x: number,
  y: number,
  heading: number,
  stroke: string,
  fill: string | null,
): void {
  const { bumperLengthMeters: L, bumperWidthMeters: W } = m.project.robot;
  const pts = robotOutline(m.view, x, y, heading, L, W);
  ctx.beginPath();
  pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.strokeStyle = stroke;
  ctx.stroke();
  // front marker: a line from the centre to the middle of the front bumper
  const [cx, cy] = m.view.toCanvas(x, y);
  const [fx, fy] = m.view.toCanvas(x + (L / 2) * Math.cos(heading), y + (L / 2) * Math.sin(heading));
  line(ctx, cx, cy, fx, fy);
}

function drawFootprints(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const a = m.analysis;
  const every = m.view.view.footprintSpacing;
  if (!a || !(every > 0)) return;
  ctx.lineWidth = 1;
  for (let s = 0; s <= a.lengthMeters + 1e-9; s += every) {
    const [x, y, h] = [atS(a.stations, a.stations.x, s), atS(a.stations, a.stations.y, s), headingAtS(a.stations, s)];
    drawRobot(ctx, m, x, y, h, "rgba(255,255,255,0.22)", null);
    drawMechanism(ctx, m, x, y, h, s, 0.6);
  }
  const end = a.lengthMeters;
  drawRobot(ctx, m, atS(a.stations, a.stations.x, end), atS(a.stations, a.stations.y, end), headingAtS(a.stations, end), "rgba(255,255,255,0.4)", null);
}

/** Where a rotation target's heading handle is (red frame). */
/** How far out from the robot's centre a rotate handle sits, metres. */
export function headingReach(m: Pick<DrawModel, "project">): number {
  return Math.max(m.project.robot.bumperLengthMeters, m.project.robot.bumperWidthMeters) / 2 + 0.25;
}

/** A rotate handle for a pose: [centre x, centre y, handle x, handle y] (red frame). */
function handleFor(m: Pick<DrawModel, "project">, x: number, y: number, heading: number): [number, number, number, number] {
  const reach = headingReach(m);
  return [x, y, x + reach * Math.cos(heading), y + reach * Math.sin(heading)];
}

export function rotationHandle(m: Pick<DrawModel, "project" | "geometry">, t: RotationTarget): [number, number, number, number] | null {
  const g = m.geometry;
  if (!g) return null;
  const p = g.sample(rotationTargetS(t, g));
  return handleFor(m, p.xMeters, p.yMeters, t.headingRadians);
}

/**
 * The robot's pose at waypoint i: its set heading, or for a pass-through point the plan's heading there
 * (from the analysis; 0 until there is one).
 */
export function waypointPose(m: Pick<DrawModel, "active" | "analysis">, i: number): { x: number; y: number; heading: number; set: boolean } {
  const w = m.active.spec.waypoints[i]!;
  if (!Number.isNaN(w.headingRadians)) return { x: w.xMeters, y: w.yMeters, heading: w.headingRadians, set: true };
  const a = m.analysis;
  const s = a?.waypointS[i];
  return { x: w.xMeters, y: w.yMeters, heading: a && s !== undefined ? headingAtS(a.stations, s) : 0, set: false };
}

/** Waypoint i's rotate handle: [centre x, centre y, handle x, handle y] (red frame). */
export function waypointHandle(m: Pick<DrawModel, "active" | "analysis" | "project">, i: number): [number, number, number, number] {
  const p = waypointPose(m, i);
  return handleFor(m, p.x, p.y, p.heading);
}

/** True if a red-frame point is inside waypoint i's bumper footprint. */
export function insideFootprint(m: Pick<DrawModel, "active" | "analysis" | "project">, i: number, x: number, y: number): boolean {
  const p = waypointPose(m, i);
  const dx = x - p.x;
  const dy = y - p.y;
  const u = dx * Math.cos(p.heading) + dy * Math.sin(p.heading);
  const v = -dx * Math.sin(p.heading) + dy * Math.cos(p.heading);
  return Math.abs(u) <= m.project.robot.bumperLengthMeters / 2 && Math.abs(v) <= m.project.robot.bumperWidthMeters / 2;
}

/** A rotate handle: the ring's arc around the robot and a knob on it, in the direction it faces. */
function drawRotateHandle(ctx: CanvasRenderingContext2D, m: DrawModel, h: [number, number, number, number], colour: string, filled: boolean, strong: boolean): void {
  const [cx, cy] = m.view.toCanvas(h[0], h[1]);
  const [hx, hy] = m.view.toCanvas(h[2], h[3]);
  const r = Math.hypot(hx - cx, hy - cy);
  const a = Math.atan2(hy - cy, hx - cx);
  ctx.strokeStyle = colour;
  ctx.globalAlpha = strong ? 0.9 : 0.45;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r, a - 0.5, a + 0.5);
  ctx.stroke();
  ctx.globalAlpha = 1;
  line(ctx, cx, cy, hx, hy);
  ctx.beginPath();
  ctx.arc(hx, hy, strong ? 7 : 6, 0, 2 * Math.PI);
  ctx.fillStyle = filled ? colour : COLOURS.background;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawRotationTargets(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  m.active.spec.rotationTargets.forEach((t, i) => {
    const h = rotationHandle(m, t);
    if (!h) return;
    const sel = m.selection?.kind === "rotation" && m.selection.index === i;
    ctx.lineWidth = sel ? 3 : 2;
    drawRobot(ctx, m, h[0], h[1], t.headingRadians, sel ? COLOURS.selected : COLOURS.rotation, sel ? "rgba(143,184,255,0.18)" : "rgba(34,211,238,0.15)");
    drawRotateHandle(ctx, m, h, sel ? COLOURS.selected : COLOURS.rotation, true, sel);
  });
}

/** The heading flow's ghost: where a click would put the heading, at the plan's heading there. */
function drawHeadingGhost(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const a = m.analysis;
  const g = m.geometry;
  if (m.flow?.kind !== "rotation" || m.flow.step !== 0 || !a || !g || !Number.isFinite(m.hoverS)) return;
  const p = g.sample(m.hoverS);
  ctx.globalAlpha = 0.6;
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 2;
  drawRobot(ctx, m, p.xMeters, p.yMeters, headingAtS(a.stations, m.hoverS), COLOURS.rotation, "rgba(34,211,238,0.1)");
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

/**
 * Waypoint i's curve handles (red frame): one on each side the path runs, in line through the point. `back`: the
 * side the robot arrives from. `byHand`: set by hand, so the optimiser keeps it. A linked copy has none.
 */
export function tangentHandles(m: Pick<DrawModel, "active" | "geometry">, i: number): { x: number; y: number; back: boolean; byHand: boolean }[] {
  const w = m.active.spec.waypoints[i];
  const n = m.active.spec.waypoints.length;
  if (!w || n < 2 || m.active.mirrorOf) return [];
  const auto = Number.isNaN(w.tangentRadians);
  let angle = w.tangentRadians;
  if (auto) {
    if (!m.geometry || i >= m.geometry.waypointCount) return [];
    angle = m.geometry.waypointTangentRadians(i);
  }
  const reach = TANGENT_HANDLE_METERS * w.tangentScale;
  const byHand = m.active.shaped[i] === true;
  const at = (back: boolean, r: number) => ({ x: w.xMeters + r * Math.cos(angle), y: w.yMeters + r * Math.sin(angle), back, byHand });
  return [...(i < n - 1 ? [at(false, reach)] : []), ...(i > 0 ? [at(true, -reach)] : [])];
}

/** A small padlock: this waypoint is pinned (the optimiser leaves it). */
function drawPin(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = "#f8fafc";
  ctx.strokeStyle = "#f8fafc";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y - 4, 3, Math.PI, 0);
  ctx.stroke();
  ctx.fillRect(x - 4, y - 4, 8, 6);
}

function drawWaypoints(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const spec = m.active.spec;
  const selected = m.selection?.kind === "waypoint" ? m.selection.index : -1;
  // every waypoint is a robot pose: its footprint where its heading is set. A pass-through point is only its dot,
  // until it is under the pointer or selected: then dashed, at the plan's heading
  spec.waypoints.forEach((_, i) => {
    const p = waypointPose(m, i);
    const sel = i === selected;
    const hovered = m.hover && (m.hover.kind === "waypoint" || m.hover.kind === "turn") && m.hover.index === i;
    if (!p.set && !sel && !hovered) return;
    if (hovered && !sel) {
      // a soft halo under the robot the pointer is on
      ctx.save();
      ctx.lineWidth = 8;
      ctx.globalAlpha = 0.25;
      drawRobot(ctx, m, p.x, p.y, p.heading, "#f8fafc", null);
      ctx.restore();
    }
    ctx.lineWidth = sel ? 3 : hovered ? 2.5 : 2;
    if (!p.set) ctx.setLineDash([6, 4]);
    const colour = sel ? COLOURS.selected : p.set ? COLOURS.waypoint : "rgba(248,250,252,0.55)";
    drawRobot(ctx, m, p.x, p.y, p.heading, colour, sel ? "rgba(143,184,255,0.15)" : p.set ? "rgba(248,250,252,0.08)" : null);
    ctx.setLineDash([]);
    drawMechanism(ctx, m, p.x, p.y, p.heading, m.analysis?.waypointS[i] ?? Number.NaN);
    if (sel || hovered) drawRotateHandle(ctx, m, waypointHandle(m, i), sel ? COLOURS.selected : p.set ? COLOURS.waypoint : "rgba(248,250,252,0.6)", p.set, sel);
  });
  // only in Select: a click places something in the other tools
  if (selected >= 0 && m.tool === "select" && !m.flow?.kind) {
    const w = spec.waypoints[selected]!;
    for (const h of tangentHandles(m, selected)) {
      const [ax, ay] = m.view.toCanvas(w.xMeters, w.yMeters);
      const [bx, by] = m.view.toCanvas(h.x, h.y);
      ctx.strokeStyle = "#a78bfa";
      ctx.lineWidth = 1.5;
      if (!h.byHand) ctx.setLineDash([4, 3]);
      line(ctx, ax, ay, bx, by);
      ctx.setLineDash([]);
      ctx.fillStyle = !h.byHand ? COLOURS.background : "#a78bfa";
      ctx.fillRect(bx - 5, by - 5, 10, 10);
      ctx.strokeRect(bx - 5, by - 5, 10, 10);
    }
  }
  const dots = spec.waypoints.map((w) => m.view.toCanvas(w.xMeters, w.yMeters));
  // the selected dot last, so nothing in its pile covers it; one label for the whole pile
  const order = dots.map((_, i) => i).sort((a, b) => Number(a === selected) - Number(b === selected));
  const labels = new Map(piles(dots).map((pile) => [pile.includes(selected) ? selected : pile[0]!, [...pile].reverse().join(", ")]));
  order.forEach((i) => {
    const [x, y] = dots[i]!;
    const linked = m.active.links[i] !== null;
    ctx.beginPath();
    ctx.arc(x, y, i === selected ? 7 : 5, 0, 2 * Math.PI);
    ctx.fillStyle = i === selected ? COLOURS.selected : linked ? COLOURS.linked : COLOURS.waypoint;
    ctx.fill();
    ctx.strokeStyle = COLOURS.background;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#e2e8f0";
    ctx.font = i === selected ? `600 14px ${FONT}` : `13px ${FONT}`;
    ctx.strokeStyle = COLOURS.background;
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    const text = labels.get(i);
    if (text !== undefined) ctx.strokeText(text, x + 9, y + 18);
    ctx.lineJoin = "miter";
    if (text !== undefined) ctx.fillText(text, x + 9, y + 18);
    if (m.active.pinned[i]) drawPin(ctx, x - 12, y + 12);
  });
}

/** An event's tag: how far left of the event it starts, and its edges above it, px. */
export const EVENT_TAG = { left: 8, top: 36, bottom: 15 };

function drawEvents(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const g = m.geometry;
  if (!g) return;
  const placed = m.analysis?.events;
  m.active.spec.events.forEach((e, i) => {
    const s = Math.max(0, Math.min(g.lengthMeters, eventMeters(e, g)));
    const p = g.sample(s);
    const [x, y] = m.view.toCanvas(p.xMeters, p.yMeters);
    const t = placed?.[i]?.t ?? Infinity;
    const lit = m.showPlaybackRobot && m.playbackT >= t;
    const sel = m.selection?.kind === "event" && m.selection.index === i;
    // its name on a tag, standing on the spot
    const colour = sel ? COLOURS.selected : lit ? COLOURS.eventLit : COLOURS.event;
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    line(ctx, x, y - 5, x, y - EVENT_TAG.bottom);
    ctx.font = `600 13px ${FONT}`;
    ctx.beginPath();
    ctx.roundRect(x - EVENT_TAG.left, y - EVENT_TAG.top, ctx.measureText(e.name).width + 14, EVENT_TAG.top - EVENT_TAG.bottom, 6);
    ctx.fillStyle = sel ? COLOURS.selected : lit ? COLOURS.eventLit : "rgba(40,41,44,0.95)";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = sel || lit ? "#10203f" : "#f3f2ef";
    ctx.fillText(e.name, x - EVENT_TAG.left + 7, y - EVENT_TAG.bottom - 6);
  });
}

/** A name with a dark edge, to read over the game pieces. */
function pointName(ctx: CanvasRenderingContext2D, name: string, x: number, y: number): void {
  ctx.save();
  ctx.strokeStyle = COLOURS.background;
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  ctx.strokeText(name, x, y);
  ctx.restore();
  ctx.fillText(name, x, y);
}

/** The field's own spots, by the names the Plan page has them under: fainter than the user's, and hidden under a waypoint. */
function drawFieldSpots(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  ctx.save();
  ctx.globalAlpha = 0.65;
  ctx.fillStyle = ctx.strokeStyle = COLOURS.linked;
  ctx.lineWidth = 1.25;
  ctx.font = `13px ${FONT}`;
  for (const p of m.fieldSpots ?? []) {
    if (m.active.spec.waypoints.some((w) => Math.hypot(w.xMeters - p.x, w.yMeters - p.y) < 0.01)) continue;
    const [x, y] = m.view.toCanvas(p.x, p.y);
    ctx.beginPath();
    ctx.moveTo(x, y - 6);
    ctx.lineTo(x + 6, y);
    ctx.lineTo(x, y + 6);
    ctx.lineTo(x - 6, y);
    ctx.closePath();
    ctx.stroke();
    pointName(ctx, p.name, x + 10, y - 6);
  }
  ctx.restore();
}

function drawNamedPoints(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  for (const p of m.project.namedPoints) {
    const [x, y] = m.view.toCanvas(p.x, p.y);
    const sel = m.selection?.kind === "point" && m.selection.id === p.id;
    ctx.beginPath();
    ctx.moveTo(x, y - 9);
    ctx.lineTo(x + 9, y);
    ctx.lineTo(x, y + 9);
    ctx.lineTo(x - 9, y);
    ctx.closePath();
    ctx.strokeStyle = sel ? COLOURS.selected : COLOURS.linked;
    ctx.lineWidth = sel ? 2.5 : 1.5;
    ctx.stroke();
    ctx.fillStyle = COLOURS.linked;
    ctx.font = `13px ${FONT}`;
    pointName(ctx, p.name, x + 11, y - 8);
  }
}

function drawDraftObstacle(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const d = m.draftObstacle;
  if (!d || d.length === 0) return;
  const px = (x: number, y: number) => m.view.toCanvasRaw(x, y);
  ctx.strokeStyle = COLOURS.obstacleEdge;
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  d.forEach(([x, y], i) => {
    const [a, b] = px(x, y);
    if (i === 0) ctx.moveTo(a, b);
    else ctx.lineTo(a, b);
  });
  ctx.stroke();
  ctx.setLineDash([]);
  for (const [x, y] of d) {
    const [a, b] = px(x, y);
    ctx.fillStyle = COLOURS.obstacleEdge;
    ctx.fillRect(a - 4, b - 4, 8, 8);
  }
}

function drawHover(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const g = m.geometry;
  if (!g || !Number.isFinite(m.hoverS)) return;
  const p = g.sample(m.hoverS);
  const [x, y] = m.view.toCanvas(p.xMeters, p.yMeters);
  ctx.strokeStyle = "#f8fafc";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, 6, 0, 2 * Math.PI);
  ctx.stroke();
  // the stretch between two waypoints under the pointer: its length and the plan's time on it
  const a = m.analysis;
  if (!a || m.flow?.kind || m.tool !== "select") return;
  const ws = a.waypointS;
  let i = 0;
  while (i < ws.length - 2 && ws[i + 1]! <= m.hoverS) i++;
  const from = ws[i]!;
  const to = ws[i + 1]!;
  if (!(to > from)) return;
  const dt = atS(a.stations, a.stations.t, to) - atS(a.stations, a.stations.t, from);
  label(ctx, `${i}→${i + 1}: ${(to - from).toFixed(2)} m, ${dt.toFixed(2)} s`, x + 12, y + 20);
}

/** A small dark label with light text, its top-left at (x, y). */
function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  ctx.font = `600 12px ${FONT}`;
  const w = ctx.measureText(text).width + 12;
  ctx.fillStyle = "rgba(11,14,19,0.86)";
  ctx.beginPath();
  ctx.roundRect(x, y - 13, w, 18, 6);
  ctx.fill();
  ctx.fillStyle = "#f8fafc";
  ctx.fillText(text, x + 6, y);
}

/** What a click does, just below the pointer and kept on the canvas. */
function drawClickHint(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const h = m.clickHint;
  if (!h) return;
  ctx.font = `600 12px ${FONT}`;
  const w = ctx.measureText(h.text).width + 12;
  const x = h.px + 16 + w > m.view.width ? h.px - 12 - w : h.px + 16;
  label(ctx, h.text, x, h.py + 50 > m.view.height ? h.py - 16 : h.py + 42);
}

/** The Measure tool's line: its ends, and its length and direction. */
function drawMeasure(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const ms = m.measure;
  if (!ms) return;
  const [ax, ay] = m.view.toCanvas(ms.a[0], ms.a[1]);
  const [bx, by] = m.view.toCanvas(ms.b[0], ms.b[1]);
  ctx.strokeStyle = "#f8fafc";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  line(ctx, ax, ay, bx, by);
  ctx.setLineDash([]);
  for (const [x, y] of [
    [ax, ay],
    [bx, by],
  ]) {
    ctx.beginPath();
    ctx.arc(x!, y!, 4, 0, 2 * Math.PI);
    ctx.fillStyle = "#f8fafc";
    ctx.fill();
  }
  const d = Math.hypot(ms.b[0] - ms.a[0], ms.b[1] - ms.a[1]);
  const deg = (Math.atan2(ms.b[1] - ms.a[1], ms.b[0] - ms.a[0]) * 180) / Math.PI;
  const dx = ms.b[0] - ms.a[0];
  const dy = ms.b[1] - ms.a[1];
  label(ctx, `${d.toFixed(2)} m · ${deg.toFixed(0)}° (Δx ${dx.toFixed(2)}, Δy ${dy.toFixed(2)})`, (ax + bx) / 2 + 10, (ay + by) / 2 - 8);
}

/** Draw: a dashed line from the waypoint being built on to the pointer (and on to the next one), and the robot that a click puts there. */
function drawNextPoint(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const d = m.drawNext;
  if (!d?.to) return;
  const [bx, by] = m.view.toCanvas(d.to.x, d.to.y);
  const heading = d.from ? Math.atan2(d.to.y - d.from.y, d.to.x - d.from.x) : 0;
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 5]);
  ctx.strokeStyle = "rgba(248,250,252,0.75)";
  if (d.from) {
    const [ax, ay] = m.view.toCanvas(d.from.x, d.from.y);
    line(ctx, ax, ay, bx, by);
  }
  if (d.before) line(ctx, bx, by, ...m.view.toCanvas(d.before.x, d.before.y));
  drawRobot(ctx, m, d.to.x, d.to.y, heading, "rgba(248,250,252,0.6)", "rgba(248,250,252,0.06)");
  ctx.restore();
  if (d.from) label(ctx, `${Math.hypot(d.to.x - d.from.x, d.to.y - d.from.y).toFixed(2)} m`, bx + 14, by - 10);
}

/** The playback sample at time t, interpolated between the worker's time samples. */
export function poseAtTime(a: Analysis, t: number): { x: number; y: number; heading: number; s: number; v: number } {
  const bt = a.byTime;
  const n = bt.s.length;
  const f = Math.max(0, Math.min(n - 1, t / bt.dt));
  const i = Math.min(n - 2, Math.floor(f));
  const k = f - i;
  const lerp = (c: Float64Array) => c[i]! + k * (c[i + 1]! - c[i]!);
  const h0 = bt.heading[i]!;
  const h1 = bt.heading[i + 1]!;
  return {
    x: lerp(bt.x),
    y: lerp(bt.y),
    heading: h0 + k * Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0)),
    s: lerp(bt.s),
    v: lerp(bt.v),
  };
}

function drawPlaybackRobot(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const a = m.analysis;
  if (!a) return;
  const p = poseAtTime(a, m.playbackT);
  ctx.lineWidth = 2;
  drawRobot(ctx, m, p.x, p.y, p.heading, "#38bdf8", COLOURS.robot);
  drawMechanism(ctx, m, p.x, p.y, p.heading, p.s);
}

function drawLive(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const live = m.live;
  if (!live) return;
  // The robot reports real field coordinates, which is what the view shows on either alliance
  const draw = (pose: LivePose, colour: string, fill: string | null) => {
    const [bx, by, heading] = m.view.realToRed(pose.x, pose.y, pose.heading);
    ctx.lineWidth = 2;
    drawRobot(ctx, m, bx, by, heading, colour, fill);
  };
  if (live.reference) draw(live.reference, "rgba(244,114,182,0.6)", null);
  if (live.pose) draw(live.pose, COLOURS.live, "rgba(244,114,182,0.2)");
  const progress = m.liveProgress;
  if (progress && progress.pathName === m.active.name && m.geometry && Number.isFinite(progress.progressMeters)) {
    const p = m.geometry.sample(progress.progressMeters);
    const [x, y] = m.view.toCanvas(p.xMeters, p.yMeters);
    ctx.strokeStyle = COLOURS.live;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, 2 * Math.PI);
    ctx.stroke();
  }
}

function drawLegend(ctx: CanvasRenderingContext2D, m: DrawModel): void {
  const a = m.analysis;
  if (!a) return;
  const vmax = Math.max(...a.stations.v);
  // bottom left, on a pill of its own
  const w = 90;
  const text = `${vmax.toFixed(1)} m/s`;
  ctx.font = `500 13px ${FONT}`;
  const x = 12;
  const y = m.view.height - 40;
  ctx.fillStyle = "rgba(40,41,44,0.92)";
  ctx.beginPath();
  ctx.roundRect(x, y, w + 48 + ctx.measureText(text).width, 28, 10);
  ctx.fill();
  for (let i = 0; i < w; i++) {
    ctx.fillStyle = SPEED_COLOURS[Math.round((i / (w - 1)) * SPEED_STEPS)]!;
    ctx.fillRect(x + 28 + i, y + 11, 1, 6);
  }
  ctx.fillStyle = "#f3f2ef";
  ctx.fillText("0", x + 11, y + 18);
  ctx.fillText(text, x + 37 + w, y + 18);
}

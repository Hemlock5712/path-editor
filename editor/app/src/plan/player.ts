// Plays cycles and routes on the field, in 2D (the editor's own drawing) or 3D, over the editor's timeline. Plain DOM with no
// framework, as the Plan page and the card Claude shows (editor/mcp) both use it. It works no path maths out: the plan's
// numbers are read by the core.

import { PathGeometry } from "../../../core/src/geometry.ts";
import type { RobotSettings } from "../model/project.ts";
import { draftSpec, makeEditorPath, type NamedPoint, type Obstacle, type Project } from "../model/project.ts";
import type { PathSpec } from "../../../core/src/index.ts";
import { DEFAULT_VIEW, type ViewState } from "../state/editor.ts";
import { drawField, type DrawModel } from "../ui/draw.ts";
import { FieldView } from "../ui/fieldView.ts";
import { runSpeeds } from "../run3d/run.ts";
import type { CameraMode } from "../run3d/scene.ts";
import { touchWords, type Meeting } from "./conflicts.ts";
import { drawMarks, type Mark, type Place } from "./marks.ts";
import { colourOf, partnerAt, partnerName, partnersEnd, type Partner } from "./partners.ts";
import { bumperOf, plate } from "./plate.ts";
import { spotEditor, type SpotEditing } from "./spotEdit.ts";
import type { Stop, ViewItem, ViewLeg } from "./wire.ts";

export type Child = Node | string | null | false;

/** An element with its attributes (functions are listeners) and children. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean | ((e: Event) => void)> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === "function") e.addEventListener(k, v);
    else if (v !== false) e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...children.filter((c): c is Node | string => c !== null && c !== false));
  return e;
}

export const icon = (path: string) => {
  const box = el("span", { "aria-hidden": "true" });
  box.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" style="display:block">${path}</svg>`;
  return box;
};
const PLAY = '<path d="M7 4.5 19 12 7 19.5z"/>';
const PAUSE = '<path d="M7 5h3v14H7zM14 5h3v14h-3z" stroke="none"/>';

/** The editor's row of choices (ui/controls.tsx's Segmented). */
function segmented<T extends string>(label: string, options: readonly (readonly [T, string])[], value: () => T, choose: (v: T) => void) {
  const box = el("div", { class: "segmented", role: "radiogroup", "aria-label": label });
  const refresh = () => box.replaceChildren(...options.map(([v, name]) => el("button", { type: "button", role: "radio", "aria-checked": String(v === value()), click: () => (choose(v), refresh()) }, name)));
  refresh();
  return box;
}

/** Kept clear round the picture, pixels: the 2D and 3D switch is along the top, and names hang off the sides. */
const EDGES = { top: 58, right: 30, bottom: 12, left: 30 };
/** Room round the path in the picture, metres, and the most it zooms in. */
const ROOM = 1.1;
const MOST_ZOOM = 2.2;

/** Driving and stopped, seconds. */
export const totalSeconds = (i: ViewItem) => i.legs.reduce((sum, l) => sum + l.seconds + (l.then?.seconds ?? 0), i.before?.seconds ?? 0);
export const driveSeconds = (i: ViewItem) => i.legs.reduce((sum, l) => sum + l.seconds, 0);

/** How long it plays for: until the partners are done too. */
export const clockSeconds = (i: ViewItem) => Math.max(totalSeconds(i), partnersEnd(i.partners ?? []));

/** Drawn as the active path while there is none. */
const NOTHING = makeEditorPath("Plan", draftSpec({ waypoints: [], maxMetersPerSecond: 1, maxMetersPerSecondSquared: 1 }), 0);

export type DrivenAs = { readonly robot: RobotSettings; readonly parked: readonly Obstacle[] };

/** A 3D view (stage3d.ts, or nothing until it is asked for). */
export interface Stage {
  /** `on` is what a what-if drives as, among which parked robots; left out: the scene's robot, alone. */
  show(leg: ViewLeg, into: number, on?: DrivenAs): void;
  /** The partners at a time; none for a plan without. */
  partners(partners: readonly Partner[], t: number): void;
  /** Takes our robot and its path away, where only others play. */
  alone(): void;
  camera(mode: CameraMode): void;
  draw(): void;
  dispose(): void;
}

/** What it plays on. */
export interface Scene {
  readonly project: Pick<Project, "field" | "robot" | "settings" | "namedPoints">;
  readonly alliance: ViewState["alliance"];
  /** The whole field stays in the picture, whatever is on it. */
  readonly whole?: boolean;
  /** 2D only: what is drawn has no 3D. */
  readonly flat?: boolean;
  /** 2D only: these show by name, whatever is played. */
  readonly points?: readonly NamedPoint[];
  /** Draws on top of everything in 2D. */
  readonly over?: (ctx: CanvasRenderingContext2D, view: FieldView) => void;
}

/** Drawing on the field, in 2D. */
export interface Pen {
  /** The colour to draw in; null when a finger or the mouse isn't to. */
  colour(pointer: string): string | null;
  /** What a drag makes, as it is drawn and once it is done. */
  shape(points: readonly Place[], colour: string): Mark | null;
  done(mark: Mark): void;
}

export interface PlayerOptions {
  readonly scene: Scene;
  /** The picture's height for a width, pixels; null leaves it to the page's own layout. */
  readonly height: (width: number) => number | null;
  /** Makes the 3D view, the first time it is asked for. */
  readonly three: (host: HTMLElement) => Promise<Stage>;
  /** Left out where the spots only show. */
  readonly spots?: SpotEditing;
  /** More to put beside the 2D and 3D switch. */
  readonly more?: HTMLElement;
  /** Where the 2D and 3D switch goes; left out, it is over the field. */
  readonly switchIn?: HTMLElement | undefined;
  /** Left out where nobody draws on the field. */
  readonly pen?: Pen;
  /** Told the time whenever it is drawn, and whether it is playing. */
  readonly onTime?: (seconds: number, playing: boolean) => void;
}

export interface Player {
  /** The picture, with its 2D and 3D switch. */
  readonly stage: HTMLElement;
  /** The timeline. */
  readonly bar: HTMLElement;
  choose(item: ViewItem | null): void;
  /** The same item, changed: the clock stays where it is. */
  update(item: ViewItem | null): void;
  /** Moves the clock and stops there. */
  seek(seconds: number): void;
  toggle(): void;
  play(): void;
  /** Opens a spot's card. */
  pick(id: string | null): void;
  draw(): void;
  is3d(): boolean;
  set(scene: Scene): void;
  dispose(): void;
}

function drawParked(ctx: CanvasRenderingContext2D, view: FieldView, parked: readonly Obstacle[]): void {
  for (const { polygon } of parked) {
    const at = polygon.map(([x, y]) => view.toCanvas(x, y));
    ctx.beginPath();
    at.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = "rgba(200, 52, 60, 0.85)";
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.stroke();
    const middle = (i: 0 | 1) => at.reduce((sum, p) => sum + p[i], 0) / at.length;
    ctx.font = "600 13px 'Figtree Variable', system-ui, sans-serif";
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Parked", middle(0), middle(1));
    ctx.textBaseline = "alphabetic";
  }
}

const touchAt = (m: Meeting | undefined, t: number) => m?.touches.filter((c) => t >= c.from - 0.03 && t <= c.to + 0.03).sort((a, b) => Number(b.sure) - Number(a.sure))[0];

/** Partners' paths, dashed, and where each one is: a disc, as which way it faces isn't known, in a ring as far as it may be off. */
function drawPartners(ctx: CanvasRenderingContext2D, view: FieldView, partners: readonly Partner[], t: number, meetings: readonly Meeting[], alliance: ViewState["alliance"]): void {
  ctx.save();
  ctx.lineJoin = ctx.lineCap = "round";
  partners.forEach((p, i) => {
    const colour = colourOf(p, i);
    ctx.strokeStyle = colour;
    for (let k = 1; k < p.path.length; k++) {
      const [a, b] = [p.path[k - 1]!, p.path[k]!];
      const unseen = !partnerAt(p, (a.t + b.t) / 2).seen;
      ctx.globalAlpha = unseen ? 0.35 : 0.85;
      ctx.lineWidth = unseen ? 1.5 : 3;
      ctx.setLineDash(unseen ? [1, 6] : [7, 6]);
      ctx.beginPath();
      ctx.moveTo(...view.toCanvas(a.x, a.y));
      ctx.lineTo(...view.toCanvas(b.x, b.y));
      ctx.stroke();
    }
  });
  ctx.setLineDash([]);
  partners.forEach((p, i) => {
    const colour = colourOf(p, i);
    const now = partnerAt(p, t);
    const [x, y] = view.toCanvas(now.x, now.y);
    const radius = ((p.lengthMeters + p.widthMeters) / 4) * view.scale;
    const disc = (r: number) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
    };
    ctx.strokeStyle = ctx.fillStyle = colour;
    disc(radius + now.off * view.scale);
    ctx.globalAlpha = 0.14;
    ctx.fill();
    disc(radius);
    ctx.globalAlpha = now.seen ? 0.8 : 0.3;
    ctx.fill();
    ctx.globalAlpha = 1;
    // red while it touches ours or another, amber while it could
    const touch = meetings.flatMap((m, k) => (m.of ? m.of.includes(i) : k === i) ? (touchAt(m, t) ?? []) : []).sort((a, b) => Number(b.sure) - Number(a.sure))[0];
    ctx.lineWidth = touch ? 5 : 2;
    ctx.strokeStyle = touch ? (touch.sure ? "#ef4444" : "#f59e0b") : "#ffffff";
    ctx.stroke();
    ctx.font = "700 13px 'Figtree Variable', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(15, 16, 18, 0.85)";
    // one's over it and the other's under it, so both read when the robots meet
    const name = `${partnerName(p)}${now.seen ? "" : ", not seen"}`;
    const by = (radius + 11) * (i % 2 === 0 ? -1 : 1);
    if (p.side) return plate(ctx, [x, y + by], name, bumperOf(p.side, alliance), colour);
    ctx.strokeText(name, x, y + by);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(name, x, y + by);
  });
  ctx.restore();
}

export function createPlayer(options: PlayerOptions): Player {
  let scene = options.scene;
  let item: ViewItem | null = null;
  let t = 0;
  let playing = false;
  let last: number | null = null;
  let frame = 0;
  let gone = false;
  const curves = new Map<PathSpec, PathGeometry>();
  const end = () => (item ? clockSeconds(item) : 0);

  /** Which of a stop's things the robot is doing. */
  function doingAt(stop: Stop, into: number): string {
    let left = into;
    for (const p of stop.parts ?? []) {
      if (left < p.seconds) return p.what;
      left -= p.seconds;
    }
    return stop.parts?.at(-1)?.what ?? stop.what;
  }

  /** The leg at a time, how far into it (going on through the stop after it), and what the robot is doing. */
  function at(item: ViewItem, time: number): { leg: ViewLeg; into: number; doing: string; driving?: boolean } | null {
    if (item.legs.length === 0) return null;
    let left = time - (item.before?.seconds ?? 0);
    if (left < 0) return { leg: item.legs[0]!, into: 0, doing: doingAt(item.before!, time) };
    for (const leg of item.legs) {
      const stop = leg.then?.seconds ?? 0;
      if (left < leg.seconds) return { leg, into: left, doing: leg.name ?? "Driving", driving: true };
      if (left < leg.seconds + stop) return { leg, into: left, doing: doingAt(leg.then!, left - leg.seconds) };
      left -= leg.seconds + stop;
    }
    const leg = item.legs.at(-1)!;
    return { leg, into: leg.seconds + (leg.then?.seconds ?? 0), doing: "Done" };
  }

  /** When the plan has the robot where the run has it, so 2D shows it at the run's place on the path. */
  function planTime(leg: ViewLeg, into: number): number {
    const step = leg.run.t.length > 1 ? leg.run.t[1]! - leg.run.t[0]! : 1;
    const f = Math.min(leg.run.s.length - 1, into / step);
    const [i, j] = [Math.floor(f), Math.ceil(f)];
    const s = leg.run.s[i]! + (f - i) * (leg.run.s[j]! - leg.run.s[i]!);
    const plan = leg.analysis.byTime;
    if (into >= leg.seconds) return leg.analysis.totalTimeSeconds;
    let k = 1;
    while (k < plan.s.length - 1 && plan.s[k]! < s) k++;
    const span = plan.s[k]! - plan.s[k - 1]!;
    return Math.min(leg.analysis.totalTimeSeconds, plan.dt * (k - 1 + (span > 0 ? Math.min(1, Math.max(0, (s - plan.s[k - 1]!) / span)) : 0)));
  }

  const canvas = el("canvas", { role: "img" });
  const host = el("div", { class: "run-canvas", hidden: true });
  const stage = el("div", { class: "v-stage" }, canvas, host);
  const playButton = el("button", { type: "button", class: "play-btn", click: () => (playing ? pause() : play()) });
  const strip = el("div", { class: "strip" });
  const head = el("div", { class: "strip-head", role: "slider", tabindex: "0", "aria-label": "Time", "aria-valuemin": "0" });
  const clock = el("span", { class: "time" });
  const doingNow = el("span", { class: "hint v-doing" });
  const note = el("span", { class: "hint end" });

  // ---------------------------------------------------------------- the user's spots

  /** Asked for over an answer; with none on show they can always be changed. */
  let editing = false;
  const changing = (): boolean => options.spots !== undefined && host.hidden && (editing || !item);
  const edit = options.spots ? spotEditor(canvas, options.spots, () => changing(), () => draw()) : null;
  const spotsButton = el("button", { type: "button", class: "btn v-spots", "aria-pressed": "false", click: () => editSpots(!editing) }, "Edit points");
  const spotsHint = el("span", { class: "hint v-spots-hint" }, "Click to add a point, drag one to move it");
  function editSpots(on: boolean): void {
    editing = on;
    if (on) {
      if (!host.hidden) show("2d");
      if (playing) return pause();
    }
    draw();
  }

  // ---------------------------------------------------------------- the pen

  let onShow: FieldView | null = null;
  let line: { readonly pointer: number; readonly colour: string; readonly points: Place[] } | null = null;
  let drawing = 0;
  if (options.pen) {
    const { pen } = options;
    /** With a pencil about, a touch is the hand that holds it. */
    let pencil = false;
    const add = (e: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      const all = e.getCoalescedEvents?.() ?? [];
      for (const p of all.length > 0 ? all : [e]) line!.points.push(onShow!.toField(p.clientX - box.left, p.clientY - box.top));
      // a pencil moves more often than the screen draws
      drawing ||= requestAnimationFrame(() => ((drawing = 0), draw()));
    };
    canvas.addEventListener("pointerdown", (e) => {
      pencil ||= e.pointerType === "pen";
      if (line || e.button !== 0 || !onShow || (pencil && e.pointerType === "touch")) return;
      const colour = pen.colour(e.pointerType);
      if (colour === null) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      line = { pointer: e.pointerId, colour, points: [] };
      add(e);
    });
    canvas.addEventListener("pointermove", (e) => line?.pointer === e.pointerId && add(e));
    const end = (e: PointerEvent) => {
      if (line?.pointer !== e.pointerId) return;
      const { points, colour } = line;
      line = null;
      const mark = pen.shape(points, colour);
      if (mark) pen.done(mark);
      else draw();
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  }

  // ---------------------------------------------------------------- 2D or 3D

  let three: Stage | null = null;
  let making = false;
  let camera: CameraMode = "follow";
  const cameras = el(
    "div",
    { class: "v-cameras", hidden: true },
    segmented<CameraMode>("Camera", [["follow", "Follow"], ["field", "Field"], ["top", "Top"], ["driver", "Driver"]], () => camera, (c) => three?.camera((camera = c))),
  );
  const views = el("div", {});
  const refreshViews = () => views.replaceChildren(segmented<"2d" | "3d">("Field view", [["2d", "2D"], ["3d", "3D"]], () => (host.hidden ? "2d" : "3d"), show));
  function show(v: "2d" | "3d"): void {
    if (v === "3d") editing = false;
    host.hidden = v === "2d";
    canvas.hidden = v === "3d";
    cameras.hidden = v === "2d";
    if (v === "3d" && !three && !making) {
      making = true;
      options.three(host).then(
        (made) => {
          if (gone) return made.dispose();
          three = made;
          three.camera(camera);
          draw();
          look();
        },
        () => host.replaceChildren(el("p", { class: "run-message" }, "This window can't draw 3D here.")),
      );
    }
    draw();
    if (three && v === "3d") look();
    refreshViews();
  }
  /** 3D draws while it is on show: its camera glides, and its models arrive when they arrive. */
  let looking = 0;
  function look(): void {
    looking ||= requestAnimationFrame(function again() {
      looking = 0;
      if (host.hidden || !three) return;
      three.draw();
      looking = requestAnimationFrame(again);
    });
  }

  // ---------------------------------------------------------------- the timeline, as the editor's

  const percent = (time: number) => `${Math.min(100, Math.max(0, (time / (item ? clockSeconds(item) : 1)) * 100))}%`;
  let speedAt: (time: number) => number = () => 0;

  function timeline(): void {
    if (!item) {
      strip.replaceChildren(head);
      speedAt = () => 0;
      return;
    }
    const end = clockSeconds(item);
    const [times, speeds]: [number[], number[]] = [[], []];
    const marks: Node[] = [];
    let from = 0;
    const stopFor = (s: Stop | null | undefined): void => {
      if (s?.parts) return s.parts.forEach(stopFor);
      if (!s || s.seconds <= 0) return;
      // too narrow for its words on a long route: they are in its title
      const stop = el("span", { class: "v-stop", title: `${s.what}, ${s.seconds} s` }, s.seconds / end > 0.1 && el("span", {}, s.short));
      Object.assign(stop.style, { left: percent(from), width: percent(s.seconds) });
      marks.push(stop);
      times.push(from, from + s.seconds);
      speeds.push(0, 0);
      from += s.seconds;
    };
    stopFor(item.before);
    for (const l of item.legs) {
      const v = runSpeeds(l.run);
      l.run.t.forEach((time, i) => {
        if (time >= l.seconds) return;
        times.push(from + time);
        speeds.push(v[i]!);
      });
      times.push(from + l.seconds);
      speeds.push(0);
      for (const a of l.run.bump?.air ?? []) {
        const mark = el("span", { class: "mark-air", title: `Off the ground for ${(a.to - a.from).toFixed(2)} s: nothing steers or brakes` });
        Object.assign(mark.style, { left: percent(from + a.from), width: percent(a.to - a.from) });
        marks.push(mark);
      }
      if (l.name) {
        const name = el("span", { class: "v-leg", title: `${l.name}, ${l.seconds.toFixed(2)} s` }, l.seconds / end > 0.08 && el("span", {}, l.name));
        Object.assign(name.style, { left: percent(from), width: percent(l.seconds) });
        marks.push(name);
      }
      for (const e of l.events ?? []) {
        const mark = el("span", { class: from + e.t > end * 0.85 ? "mark-event before" : "mark-event", title: `${e.name}, ${(from + e.t).toFixed(2)} s` }, el("span", {}, e.name));
        mark.style.left = percent(from + e.t);
        marks.push(mark);
      }
      from += l.seconds;
      stopFor(l.then);
    }
    if (from < end) {
      times.push(from, end);
      speeds.push(0, 0);
    }
    for (const m of item.meetings ?? []) {
      for (const c of m.touches) {
        const mark = el("span", { class: c.sure ? "v-touch sure" : "v-touch", title: `${m.with} ${touchWords(c)}` });
        Object.assign(mark.style, { left: percent(c.from), width: percent(Math.max(0.1, c.to - c.from)) });
        marks.push(mark);
      }
    }
    const top = Math.max(0.5, ...speeds);
    const line = times.map((time, i) => `${((time / end) * 1000).toFixed(1)},${(100 - (speeds[i]! / top) * 76).toFixed(1)}`).join(" ");
    const chart = el("div", { "aria-hidden": "true" });
    chart.innerHTML = `<svg viewBox="0 0 1000 100" preserveAspectRatio="none"><polygon points="0,100 ${line} 1000,100"/><polyline points="${line}" vector-effect="non-scaling-stroke"/></svg>`;
    strip.replaceChildren(chart, ...marks, head);
    head.setAttribute("aria-valuemax", end.toFixed(2));
    speedAt = (time) => speeds[Math.max(0, times.findIndex((x) => x >= time))] ?? 0;
  }

  const seekTo = (e: PointerEvent) => {
    const r = strip.getBoundingClientRect();
    playing = false;
    seek(((e.clientX - r.left) / r.width) * end());
  };
  strip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    strip.setPointerCapture(e.pointerId);
    seekTo(e);
  });
  strip.addEventListener("pointermove", (e) => strip.hasPointerCapture(e.pointerId) && seekTo(e));
  head.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    playing = false;
    seek(t + (e.key === "ArrowLeft" ? -0.05 : 0.05));
  });

  function draw(): void {
    const width = stage.clientWidth;
    if (width === 0) return;
    const height = options.height(width);
    if (height !== null) stage.style.height = `${height}px`;
    if (edit) {
      spotsButton.hidden = !item;
      spotsButton.setAttribute("aria-pressed", String(changing()));
      spotsHint.hidden = !changing();
      if (!changing()) edit.stop();
    }
    const now = item && at(item, t);
    const doing = now?.doing ?? "";
    head.style.left = percent(t);
    head.setAttribute("aria-valuenow", t.toFixed(2));
    const speed = speedAt(t);
    head.setAttribute("aria-valuetext", now ? `${t.toFixed(2)} s, ${doing.toLowerCase()}, ${speed.toFixed(1)} m/s` : "nothing to play");
    head.replaceChildren(...(t > 0 && t < end() && now?.driving ? [el("span", { class: t > end() * 0.85 ? "before" : "" }, `${speed.toFixed(1)} m/s`)] : []));
    clock.textContent = `${t.toFixed(2)} s`;
    doingNow.textContent = doing;
    const touches = (item?.meetings ?? []).flatMap((m) => {
      const c = touchAt(m, t);
      return c ? [{ ...c, words: m.of ? `${m.with} ${c.sure ? "collide" : "come close"}` : `${c.sure ? "Touches" : "Could touch"} ${m.with}` }] : [];
    });
    note.textContent = touches.length > 0 ? touches.map((c) => c.words).join(", ") : (now?.leg.note ?? "");
    note.classList.toggle("v-touching", touches.length > 0);
    options.onTime?.(t, playing);
    host.setAttribute("aria-label", item ? `${item.title}: ${doing.toLowerCase()}` : "The field");
    if (!host.hidden) {
      if (now) three?.show(now.leg, now.into, item!.whatIf);
      else if (item) three?.alone();
      three?.partners(item?.partners ?? [], t);
      return;
    }
    draw2d(width, height ?? stage.clientHeight, changing() ? null : now);
  }

  function draw2d(width: number, height: number, now: ReturnType<typeof at> | null): void {
    const { project: data, alliance } = scene;
    const { field, settings } = data;
    const robot = item?.whatIf?.robot ?? data.robot;
    const VIEW: ViewState = { ...DEFAULT_VIEW, alliance };
    // the paths and spots and some room, as large as fits
    const flip = new FieldView(1, 1, field.lengthMeters, field.widthMeters, VIEW, settings.blueFrame);
    const over = changing();
    const points = over ? edit!.points() : spots();
    const shown = over || scene.whole || scene.points || (!item && points.length === 0) ? [[-field.lengthMeters / 2, -field.widthMeters / 2] as const, [field.lengthMeters / 2, field.widthMeters / 2] as const] : [
      ...(item?.legs ?? []).flatMap((l) => Array.from(l.analysis.stations.x, (x, i) => flip.toRaw(...flip.toCanvas(x, l.analysis.stations.y[i]!)))),
      ...(item?.partners ?? []).flatMap((p) => p.path.map((q) => flip.toRaw(...flip.toCanvas(q.x, q.y)))),
      ...(item ? [] : points).map((p) => flip.toRaw(...flip.toCanvas(p.x, p.y))),
    ];
    const [xs, ys] = [shown.map((p) => p[0]), shown.map((p) => p[1])];
    const [x0, x1, y0, y1] = [Math.min(...xs) - ROOM, Math.max(...xs) + ROOM, Math.min(...ys) - ROOM, Math.max(...ys) + ROOM];
    const fit = (zoom: number, x: number, y: number) =>
      new FieldView(width, height, field.lengthMeters, field.widthMeters, { ...VIEW, zoom, centerX: x, centerY: y, footprintSpacing: 0 }, settings.blueFrame, EDGES);
    const [wide, high] = [width - EDGES.left - EDGES.right, height - EDGES.top - EDGES.bottom];
    const whole = fit(1, 0, 0).scale;
    const zoom = Math.max(1, Math.min(MOST_ZOOM, wide / (x1 - x0) / whole, high / (y1 - y0) / whole));
    const scale = whole * zoom;
    // the picture stays on the field where the field is bigger than it
    const middle = (lo: number, hi: number, size: number, px: number) => {
      const reach = Math.max(0, size / 2 - px / scale / 2);
      return Math.max(-reach, Math.min(reach, (lo + hi) / 2));
    };
    const view = fit(zoom, middle(x0, x1, field.lengthMeters, wide), middle(y0, y1, field.widthMeters, high));

    const dpr = window.devicePixelRatio || 1;
    const [w, h] = [Math.round(width * dpr), Math.round(height * dpr)];
    if (canvas.width !== w || canvas.height !== h) {
      [canvas.width, canvas.height] = [w, h];
      canvas.style.height = `${height}px`;
    }
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const active = now?.leg.path ?? NOTHING;
    const project: Project = { autos: [], paths: item && !over ? item.legs.map((l) => l.path) : [active], namedPoints: points, field, robot, settings };
    const model: DrawModel = {
      view, project,
      image: null,
      active,
      geometry: curves.get(active.spec) ?? null,
      analysis: now?.leg.analysis ?? null,
      selection: null,
      tool: "measure", // the editor's handles aren't for here
      playbackT: now ? planTime(now.leg, now.into) : 0,
      showPlaybackRobot: now !== null,
      hoverS: Number.NaN,
      draftObstacle: null,
      live: null,
      liveProgress: null,
      geometryOf: (spec) => curves.get(spec) ?? null,
      ghost: null,
    };
    drawField(ctx, model);
    if (over) edit!.draw(ctx, view, data.robot);
    else {
      drawParked(ctx, view, item?.whatIf?.parked ?? []);
      drawPartners(ctx, view, item?.partners ?? [], t, item?.meetings ?? [], alliance);
      scene.over?.(ctx, view);
      const mark = line && options.pen!.shape(line.points, line.colour);
      if (mark) drawMarks(ctx, view, [mark]);
    }
    onShow = view;
    canvas.setAttribute("aria-label", now ? `${item!.title}: ${now.doing.toLowerCase()}, ${t.toFixed(1)} of ${end().toFixed(1)} seconds` : "The field and its points");
  }

  /** Every spot with nothing to play; else only those the paths end on, as the others would be in the way. */
  function spots(): readonly NamedPoint[] {
    if (scene.points) return scene.points;
    const all = scene.project.namedPoints;
    if (!item) return all;
    const ends = item.legs.flatMap((l) => [l.path.spec.waypoints[0]!, l.path.spec.waypoints.at(-1)!]);
    return all.filter((p) => ends.some((w) => Math.hypot(w.xMeters - p.x, w.yMeters - p.y) < 0.01));
  }

  function seek(time: number): void {
    editing = false;
    t = Math.max(0, Math.min(end(), time));
    refreshButton();
    draw();
  }
  function tick(now: number): void {
    frame = 0;
    if (!playing) return;
    if (last !== null) t += (now - last) / 1000;
    last = now;
    if (t >= end()) {
      t = end();
      pause();
      return;
    }
    draw();
    frame = requestAnimationFrame(tick);
  }
  function play(): void {
    if (!item) return;
    editing = false;
    if (t >= end()) t = 0;
    playing = true;
    last = null;
    refreshButton();
    frame ||= requestAnimationFrame(tick);
  }
  function pause(): void {
    playing = false;
    refreshButton();
    draw();
  }
  function refreshButton(): void {
    playButton.disabled = !item;
    playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
    playButton.replaceChildren(icon(playing ? PAUSE : PLAY));
  }

  function choose(next: ViewItem | null): void {
    t = 0;
    editing = false;
    update(next);
  }
  function update(next: ViewItem | null): void {
    item = next;
    t = Math.min(t, end());
    curves.clear();
    for (const l of item?.legs ?? []) curves.set(l.path.spec, new PathGeometry(l.curve));
    if (!item) playing = false;
    timeline();
    refreshButton();
    draw();
  }

  const bar = el(
    "footer",
    { class: "bottom-bar", "aria-label": "Timeline" },
    el("div", { class: "strip-play" }, playButton, clock),
    el("div", { class: "bottom-main" }, strip, el("div", { class: "bottom-foot" }, doingNow, note)),
  );
  stage.append(el("div", { class: "run-top" }, cameras, edit && spotsHint, el("div", { class: "view-switch" }, options.more ?? null, edit && spotsButton, !options.switchIn && views)));
  options.switchIn?.replaceChildren(views);
  if (options.spots) stage.append(options.spots.card);
  refreshViews();
  choose(null);
  const resized = new ResizeObserver(draw);
  resized.observe(stage);
  return {
    stage,
    bar,
    choose,
    update,
    seek(seconds) {
      playing = false;
      seek(seconds);
    },
    toggle: () => (playing ? pause() : play()),
    play,
    pick: (id) => edit?.pick(id),
    draw,
    is3d: () => !host.hidden,
    set(next) {
      const named = next.points && !scene.points;
      scene = next;
      views.hidden = scene.flat === true;
      if ((scene.flat || named) && !host.hidden) show("2d");
      else draw();
    },
    dispose() {
      gone = true;
      playing = false;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(looking);
      cancelAnimationFrame(drawing);
      three?.dispose();
      resized.disconnect();
    },
  };
}

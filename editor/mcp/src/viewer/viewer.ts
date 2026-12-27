// The card Claude shows: the editor's own field drawing (ui/draw.ts), playing the paths the server sends, with a form that
// saves them. It works no path maths out; the server's numbers are read by the core, as in the editor.

import { App } from "@modelcontextprotocol/ext-apps";
import { PathGeometry } from "../../../core/src/geometry.ts";
import type { PathSpec } from "../../../core/src/index.ts";
import type { Project } from "../../../app/src/model/project.ts";
import { drawField, type DrawModel } from "../../../app/src/ui/draw.ts";
import { FieldView } from "../../../app/src/ui/fieldView.ts";
import { runSpeeds } from "../../../app/src/run3d/run.ts";
import type { CameraMode } from "../../../app/src/run3d/scene.ts";
import { Stage3D } from "./stage3d.ts";
import { unpack, type SaveAnswer, type Stop, type ViewData, type ViewItem, type ViewLeg } from "../wire.ts";

/** The editor's typeface, base64 (build.mjs). From memory: the page's rules block fonts from anywhere else. */
declare const FIGTREE: string;

const root = document.getElementById("viewer")!;
const app = new App({ name: "Myelin viewer", version: "0.1.0" }, { availableDisplayModes: ["inline", "fullscreen"] });

const typeface = new FontFace("Figtree Variable", Uint8Array.from(atob(FIGTREE), (c) => c.charCodeAt(0)), { weight: "300 900" }).load().then(
  (f) => void document.fonts.add(f),
  () => {}, // the system's will do
);

type Child = Node | string | null | false;

/** An element with its attributes (functions are listeners) and children. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | boolean | ((e: Event) => void)> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === "function") e.addEventListener(k, v);
    else if (v !== false) e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...children.filter((c): c is Node | string => c !== null && c !== false));
  return e;
}

const icon = (path: string) => {
  const box = el("span", { "aria-hidden": "true" });
  box.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" style="display:block">${path}</svg>`;
  return box;
};
const PLAY = '<path d="M7 4.5 19 12 7 19.5z"/>';
const PAUSE = '<path d="M7 5h3v14H7zM14 5h3v14h-3z" stroke="none"/>';
const GROW = '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" fill="none"/>';

/** The editor's row of choices (ui/controls.tsx's Segmented). */
function segmented<T extends string>(label: string, options: readonly (readonly [T, string])[], value: () => T, choose: (v: T) => void) {
  const box = el("div", { class: "segmented", role: "radiogroup", "aria-label": label });
  const refresh = () => box.replaceChildren(...options.map(([v, name]) => el("button", { type: "button", role: "radio", "aria-checked": String(v === value()), click: () => (choose(v), refresh()) }, name)));
  refresh();
  return box;
}

/** Our robot's file, for 3D. */
async function readRobot(): Promise<string> {
  const r = await app.readServerResource({ uri: "myelin://robots/2026" });
  const file = r.contents[0];
  if (!file || !("blob" in file)) throw new Error("no robot came");
  return file.blob;
}

/** Calls one of the server's viewer tools; throws with its words when it says no. */
async function ask<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const r = await app.callServerTool({ name, arguments: args });
  const said = r.content?.find((c) => c.type === "text")?.text ?? "";
  if (r.isError) throw new Error(said || "That didn't work.");
  return unpack<T>(said);
}

/** Tells Claude what the user did here, for its next answer. Not every app takes it. */
function tell(words: string): void {
  void app.updateModelContext({ content: [{ type: "text", text: words }] }).catch(() => {});
}

const message = (words: string) => root.replaceChildren(el("p", { class: "v-wait" }, words));

// ------------------------------------------------------------------------------ one plan on screen

/** Kept clear round the picture, pixels: the 2D and 3D switch is along the top, and names hang off to the right. */
const EDGES = { top: 58, right: 46, bottom: 12, left: 12 };
/** Room round the path in the picture, metres, and the most it zooms in. */
const ROOM = 1.1;
const MOST_ZOOM = 2.2;

function show(data: ViewData): () => void {
  let item = data.items[0]!;
  let t = 0;
  let playing = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  let last: number | null = null;
  let frame = 0;

  const curves = new Map<PathSpec, PathGeometry>(data.items.flatMap((i) => i.legs).map((l) => [l.path.spec, new PathGeometry(l.curve)]));
  const total = (i: ViewItem) => i.legs.reduce((sum, l) => sum + l.seconds + (l.then?.seconds ?? 0), i.before?.seconds ?? 0);

  /** The leg at a time, how far into it (going on through the stop after it), and what the robot is doing. */
  function at(time: number): { leg: ViewLeg; into: number; doing: string } {
    let left = time - (item.before?.seconds ?? 0);
    if (left < 0) return { leg: item.legs[0]!, into: 0, doing: item.before!.what };
    for (const leg of item.legs) {
      const stop = leg.then?.seconds ?? 0;
      if (left < leg.seconds) return { leg, into: left, doing: "Driving" };
      if (left < leg.seconds + stop) return { leg, into: left, doing: leg.then!.what };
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
  const stats = el("div", { class: "stats-row" });
  const items = el("div", { class: "v-items", role: "group", "aria-label": "Cycles" });
  const saveButton = el("div", { class: "v-save-button" });
  const save = el("div", { class: "v-save" });

  // ---------------------------------------------------------------- 2D or 3D

  let three: Stage3D | null = null;
  let camera: CameraMode = "follow";
  const cameras = el(
    "div",
    { class: "v-cameras", hidden: true },
    segmented<CameraMode>("Camera", [["follow", "Follow"], ["field", "Field"], ["top", "Top"], ["driver", "Driver"]], () => camera, (c) => three?.camera((camera = c))),
  );
  const switcher = segmented<"2d" | "3d">("Field view", [["2d", "2D"], ["3d", "3D"]], () => (host.hidden ? "2d" : "3d"), (v) => {
    host.hidden = v === "2d";
    canvas.hidden = v === "3d";
    cameras.hidden = v === "2d";
    if (v === "3d" && !three) {
      try {
        three = new Stage3D(host, data, readRobot);
      } catch {
        host.replaceChildren(el("p", { class: "run-message" }, "This window can't draw 3D here."));
      }
    }
    draw();
    if (three && v === "3d") look();
  });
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

  const percent = (time: number) => `${Math.min(100, Math.max(0, (time / total(item)) * 100))}%`;
  let speedAt: (time: number) => number = () => 0;

  function timeline(): void {
    const end = total(item);
    const [times, speeds]: [number[], number[]] = [[], []];
    const marks: Node[] = [];
    let from = 0;
    const stopFor = (s: Stop | null | undefined) => {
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
      from += l.seconds;
      stopFor(l.then);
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
    seek(((e.clientX - r.left) / r.width) * total(item));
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
    const { leg, into, doing } = at(t);
    const width = stage.clientWidth;
    if (width === 0) return;
    const full = app.getHostContext()?.displayMode === "fullscreen";
    const height = full ? Math.max(260, window.innerHeight - (root.offsetHeight - stage.offsetHeight)) : Math.round(Math.max(280, Math.min(width * 0.56, 640)));
    stage.style.height = `${height}px`;
    head.style.left = percent(t);
    head.setAttribute("aria-valuenow", t.toFixed(2));
    const speed = speedAt(t);
    head.setAttribute("aria-valuetext", `${t.toFixed(2)} s, ${doing.toLowerCase()}, ${speed.toFixed(1)} m/s`);
    head.replaceChildren(...(t > 0 && t < total(item) && doing === "Driving" ? [el("span", { class: t > total(item) * 0.85 ? "before" : "" }, `${speed.toFixed(1)} m/s`)] : []));
    clock.textContent = `${t.toFixed(2)} s`;
    doingNow.textContent = doing;
    note.textContent = leg.note ?? "";
    host.setAttribute("aria-label", `${item.title}: ${doing.toLowerCase()}`);
    if (!host.hidden) {
      three?.show(leg, into);
      return;
    }
    const { field, robot, settings } = data.project;
    // the item's paths and some room, as large as fits; the shape of the picture follows the field's
    const flip = new FieldView(1, 1, field.lengthMeters, field.widthMeters, data.view, settings.redFrame);
    const shown = item.legs.flatMap((l) => Array.from(l.analysis.stations.x, (x, i) => flip.toRaw(...flip.toCanvas(x, l.analysis.stations.y[i]!))));
    const [xs, ys] = [shown.map((p) => p[0]), shown.map((p) => p[1])];
    const [x0, x1, y0, y1] = [Math.min(...xs) - ROOM, Math.max(...xs) + ROOM, Math.min(...ys) - ROOM, Math.max(...ys) + ROOM];
    const fit = (zoom: number, x: number, y: number) =>
      new FieldView(width, height, field.lengthMeters, field.widthMeters, { ...data.view, zoom, centerX: x, centerY: y, footprintSpacing: 0 }, settings.redFrame, EDGES);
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
    const project: Project = { paths: item.legs.map((l) => l.path), namedPoints: spotsOf(item), field, robot, settings };
    const model: DrawModel = {
      view, project,
      image: null,
      active: leg.path,
      geometry: curves.get(leg.path.spec)!,
      analysis: leg.analysis,
      selection: null,
      tool: "measure", // nothing here can be dragged, so no handles
      playbackT: planTime(leg, into),
      showPlaybackRobot: true,
      hoverS: Number.NaN,
      draftObstacle: null,
      live: null,
      liveProgress: null,
      geometryOf: (spec) => curves.get(spec) ?? null,
      ghost: null,
    };
    drawField(ctx, model);
    canvas.setAttribute("aria-label", `${item.title}: ${doing.toLowerCase()}, ${t.toFixed(1)} of ${total(item).toFixed(1)} seconds`);
  }

  /** The named points the item's paths end on: the others' would only be in the way. */
  function spotsOf(i: ViewItem) {
    const ends = i.legs.flatMap((l) => [l.path.spec.waypoints[0]!, l.path.spec.waypoints.at(-1)!]);
    return data.project.namedPoints.filter((p) => ends.some((w) => Math.hypot(w.xMeters - p.x, w.yMeters - p.y) < 0.01));
  }

  function seek(time: number): void {
    t = Math.max(0, Math.min(total(item), time));
    refreshButton();
    draw();
  }
  function tick(now: number): void {
    frame = 0;
    if (!playing) return;
    if (last !== null) t += (now - last) / 1000;
    last = now;
    if (t >= total(item)) {
      t = total(item);
      pause();
      return;
    }
    draw();
    frame = requestAnimationFrame(tick);
  }
  function play(): void {
    if (t >= total(item)) t = 0;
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
    playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
    playButton.replaceChildren(icon(playing ? PAUSE : PLAY));
  }

  function choose(next: ViewItem): void {
    item = next;
    t = 0;
    items.replaceChildren(
      ...data.items.map((i) => el("button", { type: "button", class: "v-item", "aria-pressed": String(i === item), click: () => i !== item && (choose(i), play(), tell(`In the viewer the user is looking at ${i.title} (${i.id}).`)) }, el("b", {}, i.note), el("span", {}, i.title))),
    );
    const stat = (value: string, label: string) => el("div", { class: "stat" }, el("strong", {}, value, el("small", {}, " s")), el("span", {}, label));
    const driving = item.legs.reduce((sum, l) => sum + l.seconds, 0);
    stats.replaceChildren(...(driving < total(item) ? [stat(total(item).toFixed(2), item.before ? "in all" : "a cycle")] : []), stat(driving.toFixed(2), "driving"));
    timeline();
    saveClosed();
    draw();
  }

  // ---------------------------------------------------------------- saving

  const button = (label: string, kind: string, click: () => void) => el("button", { type: "button", class: `btn ${kind}`, click }, label);

  /** The form away: the button alone, and what came of the last save. */
  function saveClosed(note: Child = null): void {
    const legs = item.legs.filter((l) => l.save !== null);
    saveButton.replaceChildren(...(legs.length > 0 && data.folder ? [button("Save as paths", "primary big", () => saveForm(legs.map((l) => l.save!.name)))] : []));
    const words = note ?? (legs.length > 0 && !data.folder ? el("p", { class: "v-muted" }, "To save this, ask Claude to open your robot project, or a folder to keep paths in.") : null);
    save.hidden = !words;
    save.replaceChildren(...(words ? [words] : []));
  }

  function saveForm(names: readonly string[], problem: string | null = null): void {
    const known = el("datalist", { id: "paths" }, ...data.folder!.paths.map((p) => el("option", { value: p })));
    const inputs = item.legs.flatMap((l) => l.save ?? []).map(({ label }, i) => ({ label, input: el("input", { value: names[i] ?? "", list: "paths", spellcheck: "false", autocomplete: "off" }) }));
    const go = () => void send(inputs.map((i) => i.input.value), null);
    for (const { input } of inputs) input.addEventListener("keydown", (e) => e.key === "Enter" && go());
    saveButton.replaceChildren();
    save.hidden = false;
    save.replaceChildren(
      el("p", { class: problem ? "v-bad" : "v-muted" }, problem ?? `${inputs.length} ${inputs.length === 1 ? "path" : "paths"}, saved in ${data.folder!.name}. Clear a name to leave that one out.`),
      ...inputs.map(({ label, input }) => el("label", {}, label, input)),
      known,
      button("Save", "primary", go),
      button("Cancel", "", () => saveClosed()),
    );
    inputs[0]?.input.focus();
  }

  async function send(names: readonly string[], seen: string | null): Promise<void> {
    for (const b of save.querySelectorAll("button")) b.disabled = true;
    const from = item;
    try {
      const a = await ask<SaveAnswer>("viewer_save", { id: from.id, names, seen });
      if (from !== item) return;
      if (a.taken) replaceQuestion(names, a);
      else saved(a);
    } catch (e) {
      if (from === item) saveForm(names, (e as Error).message);
    }
  }

  function replaceQuestion(names: readonly string[], a: SaveAnswer): void {
    const taken = a.taken!;
    save.replaceChildren(
      el("p", {}, el("b", {}, `Replace ${taken.map((q) => q.name).join(" and ")}?`)),
      ...taken.map((q) =>
        el(
          "p",
          { class: "v-muted" },
          `${q.name}: ${q.nowSeconds === null ? "doesn't plan now" : `${q.nowSeconds.toFixed(2)} s now`}, ${q.newSeconds.toFixed(2)} s new.`,
          q.loses.length > 0 && el("span", { class: "v-bad" }, ` You would lose ${q.loses.join(" and ")}.`),
          q.copies.length > 0 && ` Its linked copies change too: ${q.copies.join(", ")}.`,
        ),
      ),
      button("Use another name", "primary", () => saveForm(names)),
      button(taken.length === 1 ? "Replace it" : "Replace them", "v-replace", () => void send(names, a.seen!)),
      button("Cancel", "", () => saveClosed()),
    );
  }

  function saved(a: SaveAnswer): void {
    const names = a.saved!.join(", ");
    tell(`The user saved ${names} from the viewer.${a.also!.length > 0 ? ` Linked copies changed: ${a.also!.join(", ")}.` : ""}`);
    const words = el("p", {}, `Saved ${names}.`, a.also!.length > 0 && ` Linked copies changed too: ${a.also!.join(", ")}.`, el("span", { class: "v-muted" }, ` ${a.note ? `${a.note} ` : ""}If Myelin is open, open the project again there before saving.`));
    const undo = button("Undo", "", () => {
      undo.disabled = true;
      ask("viewer_undo", { undo: a.undo! }).then(
        () => (tell(`The user undid saving ${names}.`), saveClosed(el("p", { class: "v-muted" }, "Undone: your files are as they were."))),
        (e: Error) => saveClosed(el("p", { class: "v-bad" }, e.message)),
      );
    });
    save.replaceChildren(words, undo);
  }

  // ---------------------------------------------------------------- the card

  const canGrow = app.getHostContext()?.availableDisplayModes?.includes("fullscreen") === true;
  const grow = el("button", { type: "button", class: "icon-btn", "aria-label": "Full screen", click: () => void app.requestDisplayMode({ mode: app.getHostContext()?.displayMode === "fullscreen" ? "inline" : "fullscreen" }).catch(() => {}) }, icon(GROW));
  root.replaceChildren(
    el(
      "div",
      { class: "v-head" },
      el("div", { class: "v-brand" }, el("strong", {}, "Myelin"), el("span", { class: "project-name" }, data.folder?.name ?? "no project open")),
      el("h1", {}, data.heading === data.folder?.name ? "" : data.heading),
      canGrow && grow,
    ),
    ...(data.items.length > 1 ? [items] : []),
    stage,
    el(
      "footer",
      { class: "bottom-bar", "aria-label": "Timeline" },
      el("div", { class: "strip-play" }, playButton, clock),
      el("div", { class: "bottom-main" }, strip, el("div", { class: "bottom-foot" }, doingNow, note)),
      el("div", { class: "bottom-side" }, stats, saveButton),
    ),
    save,
  );
  stage.append(el("div", { class: "run-top" }, cameras, el("div", { class: "view-switch" }, switcher)));
  choose(item);
  refreshButton();
  const resized = new ResizeObserver(draw);
  resized.observe(stage);
  if (playing) play();
  let gone = false;
  void typeface.then(() => gone || draw());
  return () => {
    gone = true;
    playing = false;
    cancelAnimationFrame(frame);
    cancelAnimationFrame(looking);
    three?.dispose();
    resized.disconnect();
  };
}

// ------------------------------------------------------------------------------ the conversation

let stop: (() => void) | null = null;

/** The view a result names, however the app passed it on: the Claude app sends the words, Claude Code its own copy of them. */
const viewIn = (result: unknown) => /view-[0-9a-f]{8}-[0-9a-f-]{27}/.exec(JSON.stringify(result) ?? "")?.[0];

app.ontoolresult = (result) => {
  stop?.();
  stop = null;
  const id = viewIn(result);
  if (result.isError || !id) {
    message(result.content?.find((c) => c.type === "text")?.text ?? "There is nothing to show.");
    return;
  }
  ask<ViewData>("viewer_data", { view: id }).then(
    (data) => (stop = show(data)),
    (e: Error) => message(e.message),
  );
};
app.ontoolinput = () => message("Planning the paths…");
app.onteardown = () => {
  stop?.();
  return {};
};
void app.connect();

// Draws teams' maps: where each spends its time, its usual trips, and where it shoots from. Plain DOM, for the card Claude
// shows (editor/mcp).

import { draftSpec, makeEditorPath, type Project } from "../model/project.ts";
import { DEFAULT_VIEW } from "../state/editor.ts";
import { drawField } from "../ui/draw.ts";
import { FieldView } from "../ui/fieldView.ts";
import { el } from "./player.ts";
import { CELL, GAPS, routeName, type TeamMap, type TeamPart } from "./teamMap.ts";

/** What the server sends to show maps. */
export interface MapsData {
  readonly heading: string;
  readonly maps: readonly TeamMap[];
  readonly project: Pick<Project, "field" | "robot" | "settings" | "namedPoints">;
}

type Show = "time" | "trips" | "shots";
type When = "auto" | "teleop";

/** Three that read apart on the dark field, also to the colour-blind. */
const ROUTE_COLOURS = ["#338ced", "#e76624", "#00a888"] as const;
const [SCORED, PASSED] = [ROUTE_COLOURS[0], ROUTE_COLOURS[1]];
/** Little time to much: one hue, lighter for more, as the field is dark. */
const HEAT = [[23, 87, 172], [37, 125, 224], [81, 156, 237], [157, 200, 247], [232, 243, 254]] as const;
/** This share of the squares are under the top of the scale, so one parking place doesn't dim the rest. */
const TOP = 0.995;
const FONT = "'Figtree Variable', system-ui, sans-serif";
const NOTHING = makeEditorPath("Map", draftSpec({ waypoints: [], maxMetersPerSecond: 1, maxMetersPerSecondSquared: 1 }), 0);

/** A colour and how solid it is, for 0 to 1. */
function heatColour(f: number): readonly [number, number, number, number] {
  const at = Math.min(1, f) * (HEAT.length - 1);
  const [i, k] = [Math.min(HEAT.length - 2, Math.floor(at)), at - Math.min(HEAT.length - 2, Math.floor(at))];
  const mix = (c: 0 | 1 | 2) => Math.round(HEAT[i]![c] + k * (HEAT[i + 1]![c] - HEAT[i]![c]));
  return [mix(0), mix(1), mix(2), Math.round(255 * Math.min(0.9, 1.6 * f))];
}

const percent = (v: number) => `${Math.round(100 * v)}%`;

function choices<T extends string>(label: string, options: readonly (readonly [T, string])[], value: () => T, choose: (v: T) => void): HTMLElement {
  const buttons = options.map(([v, name]) => el("button", { type: "button", role: "radio", click: () => (choose(v), mark()) }, name));
  const mark = () => buttons.forEach((b, i) => b.setAttribute("aria-checked", String(options[i]![0] === value())));
  mark();
  return el("div", { class: "segmented", role: "radiogroup", "aria-label": label }, ...buttons);
}

export function teamMaps(data: MapsData): { readonly root: HTMLElement; draw(): void; dispose(): void } {
  const { field, robot, settings } = data.project;
  let map = data.maps[0]!;
  let show: Show = "time";
  let when: When = "teleop";
  let route: number | null = null;
  let view: FieldView | null = null;

  const canvas = el("canvas", { role: "img" });
  const tip = el("div", { class: "m-tip", hidden: true });
  const stage = el("div", { class: "v-stage" }, canvas, tip);
  const key = el("div", { class: "m-key" });
  const facts = el("div", { class: "m-facts" });
  const part = (): TeamPart => map[when];

  const teams = el("div", { class: "v-items", role: "group", "aria-label": "Teams", hidden: data.maps.length < 2 });
  const listTeams = () =>
    teams.replaceChildren(...data.maps.map((m) => el("button", { type: "button", class: "v-item", "aria-pressed": String(m === map), click: () => ((map = m), listTeams(), refresh()) }, el("b", {}, m.team), el("span", {}, `${m.matches.length} ${m.matches.length === 1 ? "match" : "matches"}`))));

  const controls = el(
    "div",
    { class: "m-controls" },
    choices<Show>("What to show", [["time", "Heat map"], ["trips", "Trips"], ["shots", "Shots"]], () => show, (v) => ((show = v), refresh())),
    choices<When>("Part of the match", [["auto", "Auto"], ["teleop", "Teleop"]], () => when, (v) => ((when = v), refresh())),
  );

  const swatch = (colour: string) => el("i", { style: `background:${colour}` });
  function refresh(): void {
    route = null;
    tip.hidden = true;
    const p = part();
    key.replaceChildren(
      ...(show === "time"
        ? [el("span", {}, "Less time"), el("i", { class: "m-ramp", style: `background:linear-gradient(90deg, ${HEAT.map((c) => `rgb(${c.join()})`).join()})` }), el("span", {}, "More time")]
        : show === "shots" && (p.scored || p.passed)
          ? [swatch(SCORED), el("span", {}, "At its goal"), swatch(PASSED), el("span", {}, "Passes")]
          : []),
      el("span", { class: "m-side" }, "Its own wall is on the left"),
    );
    const row = (label: string, value: string) => el("tr", {}, el("th", { scope: "row" }, label), el("td", {}, value));
    const sum = (of: TeamPart["scored"]) => (of ?? []).reduce((n, s) => n + s[2], 0);
    const perMatch = (n: number) => (n / map.matches.length).toFixed(1);
    facts.replaceChildren(
      ...(show === "trips"
        ? p.routes.length === 0
          ? [el("p", {}, when === "auto" ? "No trip out and back was seen whole in auto." : "No trip out and back was seen whole.")]
          : [
              el("p", {}, `The ways it went out and came back the most, of ${p.trips} trips. Each line is the trip most like the others of it.`),
              ...p.routes.map((r, i) =>
                el(
                  "button",
                  { type: "button", class: "m-route", "aria-pressed": "false", click: () => pick(route === i ? null : i) },
                  el("i", { class: "m-number", style: `background:${ROUTE_COLOURS[i]!}` }, String(i + 1)),
                  el("b", {}, `${r.times} ${r.times === 1 ? "time" : "times"}`),
                  el("span", {}, `${routeName(r)}, about ${Math.round(r.seconds)} s`),
                ),
              ),
            ]
        : show === "shots"
          ? [p.scored ? el("table", {}, row("Shots at its goal", `${perMatch(sum(p.scored))} a match`), row("Passes", `${perMatch(sum(p.passed))} a match`)) : el("p", {}, "Its shots weren't tracked.")]
          : [
              el(
                "table",
                {},
                ...(p.time ? [row("In its own end", percent(p.time.own)), row("In the middle", percent(p.time.middle)), row("In the other end", percent(p.time.far))] : []),
                ...(p.time ? GAPS.map((g) => row(`Through the ${g}${g.endsWith("trench") ? "es" : "s"}`, `${perMatch(p.gaps[g])} times a match`)) : []),
              ),
            ]),
      el("p", { class: "v-muted" }, `Seen for ${percent(p.seen)} of the time, by FRC Vision Scout from match video. Positions may be off by about 0.4 m.`),
    );
    draw();
  }
  function pick(i: number | null): void {
    route = i;
    facts.querySelectorAll(".m-route").forEach((b, k) => b.setAttribute("aria-pressed", String(k === i)));
    draw();
  }

  /** What the lightest colour stands for, seconds a match in a square. */
  const topOf = (heat: readonly number[]) => {
    const some = heat.filter((v) => v > 0).sort((a, b) => a - b);
    return some[Math.min(some.length - 1, Math.floor(TOP * some.length))] ?? 1;
  };

  function drawHeat(ctx: CanvasRenderingContext2D, v: FieldView, p: TeamPart): void {
    const small = document.createElement("canvas");
    [small.width, small.height] = [map.columns, map.rows];
    const c = small.getContext("2d")!;
    const image = c.createImageData(map.columns, map.rows);
    const top = topOf(p.heat);
    // where it was for a while and where it lived are both to be seen
    p.heat.forEach((s, i) => image.data.set(heatColour((s / top) ** 0.7), 4 * ((map.rows - 1 - Math.floor(i / map.columns)) * map.columns + (i % map.columns))));
    c.putImageData(image, 0, 0);
    const [x, y] = v.toCanvas(-field.lengthMeters / 2, -field.widthMeters / 2 + map.rows * CELL);
    ctx.save();
    const [x0, y0] = v.toCanvas(-field.lengthMeters / 2, field.widthMeters / 2);
    ctx.beginPath();
    ctx.rect(x0, y0, field.lengthMeters * v.scale, field.widthMeters * v.scale);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(small, x, y, map.columns * CELL * v.scale, map.rows * CELL * v.scale);
    ctx.restore();
  }

  function drawRoutes(ctx: CanvasRenderingContext2D, v: FieldView, p: TeamPart): void {
    ctx.save();
    ctx.lineJoin = ctx.lineCap = "round";
    // the most often on top, and the one picked over all
    const order = [...p.routes.keys()].reverse().sort((a, b) => Number(a === route) - Number(b === route));
    for (const i of order) {
      const at = p.routes[i]!.path.map(([x, y]) => v.toCanvas(x, y));
      ctx.globalAlpha = route === null || route === i ? 1 : 0.2;
      const line = (width: number, colour: string) => {
        ctx.beginPath();
        // through the middles between points, as they are half a second apart
        at.forEach(([x, y], k) => {
          const next = at[k + 1];
          if (k === 0) ctx.moveTo(x, y);
          else if (next) ctx.quadraticCurveTo(x, y, (x + next[0]) / 2, (y + next[1]) / 2);
          else ctx.lineTo(x, y);
        });
        ctx.lineWidth = width;
        ctx.strokeStyle = colour;
        ctx.stroke();
      };
      line(7, "rgba(27, 28, 30, 0.9)");
      line(3, ROUTE_COLOURS[i]!);
      for (let k = 3; k < at.length - 1; k += 5) {
        const [[ax, ay], [bx, by]] = [at[k - 1]!, at[k + 1]!];
        if (Math.hypot(bx - ax, by - ay) < 8) continue;
        const turn = Math.atan2(by - ay, bx - ax);
        ctx.save();
        ctx.translate((ax + bx) / 4 + at[k]![0] / 2, (ay + by) / 4 + at[k]![1] / 2);
        ctx.rotate(turn);
        ctx.beginPath();
        ctx.moveTo(8, 0);
        ctx.lineTo(-5, -6);
        ctx.lineTo(-5, 6);
        ctx.closePath();
        ctx.fillStyle = ROUTE_COLOURS[i]!;
        ctx.strokeStyle = "rgba(27, 28, 30, 0.9)";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fill();
        ctx.restore();
      }
    }
    for (const i of order) {
      const [x, y] = v.toCanvas(...(p.routes[i]!.path[0] as [number, number]));
      ctx.globalAlpha = route === null || route === i ? 1 : 0.2;
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, 2 * Math.PI);
      ctx.fillStyle = ROUTE_COLOURS[i]!;
      ctx.fill();
      ctx.strokeStyle = "#1b1c1e";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.font = `700 12px ${FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(i + 1), x, y + 0.5);
    }
    ctx.restore();
  }

  function drawShots(ctx: CanvasRenderingContext2D, v: FieldView, p: TeamPart): void {
    const most = Math.max(1, ...[...(p.scored ?? []), ...(p.passed ?? [])].map((s) => s[2]));
    ctx.save();
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = "#1b1c1e";
    ctx.lineWidth = 1;
    for (const [list, colour] of [[p.scored, SCORED], [p.passed, PASSED]] as const)
      for (const [x, y, n] of list ?? []) {
        ctx.beginPath();
        ctx.arc(...v.toCanvas(x, y), Math.max(2, 0.45 * v.scale * Math.sqrt(n / most)), 0, 2 * Math.PI);
        ctx.fillStyle = colour;
        ctx.fill();
        ctx.stroke();
      }
    ctx.restore();
  }

  function draw(): void {
    const width = stage.clientWidth;
    if (width === 0) return;
    const edge = 12;
    const height = Math.round(((width - 2 * edge) * field.widthMeters) / field.lengthMeters + 2 * edge);
    const dpr = window.devicePixelRatio || 1;
    [canvas.width, canvas.height] = [Math.round(width * dpr), Math.round(height * dpr)];
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // drawn as on red, which has its own wall on the left
    view = new FieldView(width, height, field.lengthMeters, field.widthMeters, { ...DEFAULT_VIEW, alliance: "red", footprintSpacing: 0 }, settings.blueFrame, { top: edge, right: edge, bottom: edge, left: edge });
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
    const p = part();
    if (show === "time") drawHeat(ctx, view, p);
    else if (show === "trips") drawRoutes(ctx, view, p);
    else drawShots(ctx, view, p);
    canvas.setAttribute("aria-label", `${map.team} in ${when}: ${show === "time" ? "where it spends its time" : show === "trips" ? "its usual trips" : "where it shoots from"}`);
  }

  // ---------------------------------------------------------------- what is under the pointer

  function hint(e: PointerEvent): void {
    const box = canvas.getBoundingClientRect();
    const [px, py] = [e.clientX - box.left, e.clientY - box.top];
    const words = view && show !== "trips" ? under(...view.toField(px, py)) : null;
    tip.hidden = !words;
    if (!words) return;
    tip.textContent = words;
    tip.style.left = `${Math.min(px + 12, box.width - tip.offsetWidth - 4)}px`;
    tip.style.top = `${Math.max(4, py - tip.offsetHeight - 8)}px`;
  }
  function under(x: number, y: number): string | null {
    if (Math.abs(x) > field.lengthMeters / 2 || Math.abs(y) > field.widthMeters / 2) return null;
    const p = part();
    if (show === "shots") {
      const near = (of: TeamPart["scored"]) => (of ?? []).filter((s) => Math.hypot(s[0] - x, s[1] - y) < 0.5).reduce((n, s) => n + s[2], 0);
      const [scored, passed] = [near(p.scored), near(p.passed)];
      return scored + passed === 0 ? null : `${scored} ${scored === 1 ? "shot" : "shots"}, ${passed} ${passed === 1 ? "pass" : "passes"} near here in ${map.matches.length} matches`;
    }
    const [i, j] = [Math.floor((x + field.lengthMeters / 2) / CELL), Math.floor((y + field.widthMeters / 2) / CELL)];
    let s = 0;
    for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) if (a >= 0 && b >= 0 && a < map.columns && b < map.rows) s += p.heat[b * map.columns + a]!;
    return s < 0.05 ? null : `${s.toFixed(1)} s a match here`;
  }
  canvas.addEventListener("pointermove", hint);
  canvas.addEventListener("pointerdown", hint);
  canvas.addEventListener("pointerleave", () => (tip.hidden = true));

  const root = el("div", { class: "m-maps" }, teams, controls, stage, key, facts);
  listTeams();
  refresh();
  const resized = new ResizeObserver(draw);
  resized.observe(stage);
  return { root, draw, dispose: () => resized.disconnect() };
}

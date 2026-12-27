// The user's own spots on the Plan page's field: click to add one, drag it to move it, drag the handle ahead of the picked
// one to turn it. The settings of the picked one are a small card beside it, which the page fills.

import { BUMPERS } from "../../../core/src/index.ts";
import type { NamedPoint, RobotSettings } from "../model/project.ts";
import { COLOURS, footprintOutline } from "../ui/draw.ts";
import type { FieldView } from "../ui/fieldView.ts";

export interface SpotEditing {
  /** The user's own, and those that stay where they are. */
  readonly own: () => readonly NamedPoint[];
  readonly fixed: () => readonly NamedPoint[];
  readonly add: (x: number, y: number) => void;
  readonly move: (id: string, x: number, y: number) => void;
  readonly turn: (id: string, heading: number) => void;
  readonly pick: (id: string | null) => void;
  /** Holds the picked spot's settings. */
  readonly card: HTMLElement;
}

/** How near a press is on a spot or the handle, and how far one moves before it is a drag, pixels. */
const NEAR = 16;
const STILL = 4;
/** From the picked spot to its handle, pixels, at least. */
const HANDLE = 44;
const TURN_STEP = Math.PI / 36;
/** Metres. */
const MOVE_STEP = 0.01;

type Press = { readonly on: "spot" | "handle" | "field"; readonly id: string | null; readonly px: number; readonly py: number; readonly dx: number; readonly dy: number; moved: boolean };

export function spotEditor(canvas: HTMLCanvasElement, options: SpotEditing, on: () => boolean, redraw: () => void) {
  const { card } = options;
  let view: FieldView | null = null;
  let robot: RobotSettings | null = null;
  let size: [number, number] = [0, 0];
  let picked: string | null = null;
  let press: Press | null = null;
  /** The picked one as it is being dragged. */
  let draft: NamedPoint | null = null;

  const own = () => options.own().map((p) => (p.id === draft?.id ? draft : p));
  const angleOf = (p: NamedPoint) => view!.toCanvasAngle(Number.isNaN(p.heading ?? Number.NaN) ? 0 : p.heading!);
  function handleOf(p: NamedPoint): [number, number] {
    const [x, y] = view!.toCanvas(p.x, p.y);
    const reach = Math.max(HANDLE, (robot!.bumperLengthMeters / 2) * view!.scale + 16);
    return [x + Math.cos(angleOf(p)) * reach, y + Math.sin(angleOf(p)) * reach];
  }
  const far = ([x, y]: readonly [number, number], px: number, py: number) => Math.hypot(x - px, y - py);

  function pressed(px: number, py: number): Press {
    const chosen = own().find((p) => p.id === picked);
    if (chosen && far(handleOf(chosen), px, py) < NEAR) return { on: "handle", id: chosen.id, px, py, dx: 0, dy: 0, moved: false };
    const near = own().map((p) => ({ p, at: view!.toCanvas(p.x, p.y) })).sort((a, b) => far(a.at, px, py) - far(b.at, px, py))[0];
    if (near && far(near.at, px, py) < NEAR) return { on: "spot", id: near.p.id, px, py, dx: near.at[0] - px, dy: near.at[1] - py, moved: false };
    return { on: "field", id: null, px, py, dx: 0, dy: 0, moved: false };
  }
  const at = (e: PointerEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const onField = (x: number, y: number) => Math.abs(x) <= view!.fieldLength / 2 && Math.abs(y) <= view!.fieldWidth / 2;
  const step = (v: number, by: number) => Math.round(Math.round(v / by) * by * 1e5) / 1e5;

  function pick(id: string | null): void {
    if (id === picked) return;
    picked = id;
    options.pick(id);
    redraw();
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !on() || !view) return;
    press = pressed(...at(e));
    canvas.setPointerCapture(e.pointerId);
    if (press.on === "spot") pick(press.id);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!on() || !view) return;
    const [px, py] = at(e);
    if (!press) {
      const over = pressed(px, py).on;
      canvas.style.cursor = over === "field" ? "crosshair" : "grab";
      return;
    }
    if (!press.moved && Math.hypot(px - press.px, py - press.py) < STILL) return;
    press.moved = true;
    const spot = own().find((p) => p.id === press!.id);
    if (!spot) return;
    canvas.style.cursor = "grabbing";
    if (press.on === "handle") {
      const [x, y] = view.toCanvas(spot.x, spot.y);
      draft = { ...spot, heading: step(view.toFieldHeading(px - x, py - y), TURN_STEP) };
    } else {
      const [x, y] = view.toField(px + press.dx, py + press.dy).map((v) => step(v, MOVE_STEP)) as [number, number];
      if (onField(x, y)) draft = { ...spot, x, y };
    }
    redraw();
  });
  canvas.addEventListener("pointerup", (e) => {
    const was = press;
    press = null;
    if (!was || !on() || !view) return;
    const made = draft;
    draft = null;
    if (made) {
      if (was.on === "handle") options.turn(made.id, made.heading!);
      else options.move(made.id, made.x, made.y);
    } else if (was.on === "field" && !was.moved) {
      const [x, y] = view.toField(...at(e)).map((v) => step(v, MOVE_STEP)) as [number, number];
      // a press beside an open card only closes it, and the field's own spots stay clear
      const taken = options.fixed().some((p) => far(view!.toCanvas(p.x, p.y), ...at(e)) < NEAR);
      if (picked) pick(null);
      else if (!taken && onField(x, y)) options.add(x, y);
    }
    redraw();
  });
  canvas.addEventListener("pointercancel", () => {
    press = draft = null;
    redraw();
  });

  return {
    pick,
    points: () => [...options.fixed(), ...own()],
    /** Out of editing: nothing picked, and the pointer as it was. */
    stop(): void {
      canvas.style.cursor = "";
      card.hidden = true;
      pick(null);
    },
    draw(ctx: CanvasRenderingContext2D, now: FieldView, as: RobotSettings): void {
      [view, robot, size] = [now, as, [now.width, now.height]];
      for (const p of own()) {
        const [x, y] = now.toCanvas(p.x, p.y);
        ctx.fillStyle = p.id === picked ? COLOURS.selected : COLOURS.linked;
        ctx.beginPath();
        ctx.moveTo(x, y - 6);
        ctx.lineTo(x + 6, y);
        ctx.lineTo(x, y + 6);
        ctx.lineTo(x - 6, y);
        ctx.closePath();
        ctx.fill();
      }
      const chosen = own().find((p) => p.id === picked);
      card.hidden = !chosen || press?.moved === true;
      if (!chosen) return;
      const [front, side] = [as.bumperLengthMeters / 2, as.bumperWidthMeters / 2];
      const [x, y] = now.toCanvas(chosen.x, chosen.y);
      const [hx, hy] = handleOf(chosen);
      ctx.strokeStyle = ctx.fillStyle = COLOURS.selected;
      ctx.lineWidth = 2;
      ctx.beginPath();
      footprintOutline(now, chosen.x, chosen.y, Number.isNaN(chosen.heading ?? Number.NaN) ? 0 : chosen.heading!, { name: BUMPERS, frontMeters: front, backMeters: front, leftMeters: side, rightMeters: side, retractSeconds: 0 }).forEach(([a, b], i) => (i === 0 ? ctx.moveTo(a, b) : ctx.lineTo(a, b)));
      ctx.closePath();
      ctx.moveTo(x, y);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(hx, hy, 7, 0, 2 * Math.PI);
      ctx.fill();
      if (card.hidden) return;
      // beside the robot, on whichever side has room
      const clear = Math.max(HANDLE, front * now.scale + 16) + 18;
      const [w, h] = [card.offsetWidth, card.offsetHeight];
      const left = x + clear + w < size[0] ? x + clear : Math.max(8, x - clear - w);
      card.style.left = `${left}px`;
      card.style.top = `${Math.max(8, Math.min(size[1] - h - 8, y - h / 2))}px`;
    },
  };
}

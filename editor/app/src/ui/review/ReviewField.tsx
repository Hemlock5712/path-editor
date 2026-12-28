// Review's field: everywhere the robot drove, faint, with the last few seconds bright; the biggest losses ringed where they
// happened; and in one cycle, the quickest robot racing the real one. Drawn for red, close in on where the match was driven.

import { useEffect, useMemo, useRef } from "react";
import type { TimedCycle, TimedStep } from "../../match/lost.ts";
import { indexAt, type Track } from "../../match/readMatch.ts";
import { DEFAULT_VIEW } from "../../state/editor.ts";
import { matches, selectedMatch, worst, type OpenMatch } from "../../state/match.ts";
import { planProject } from "../../state/plan.ts";
import { ui } from "../../state/ui.ts";
import { drawFieldImage } from "../draw.ts";
import { FONT } from "../fieldArt.ts";
import { FieldView } from "../fieldView.ts";
import { COLOUR, secondsText } from "./words.ts";

interface Pose {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}

/** Room kept round where the robot drove, metres. */
const AROUND = 1.1;
/** How much of the drive so far is bright in the whole match, seconds. */
const TRAIL_SECONDS = 6;
const ROBOT = "#ec4899";
const DRIVEN = "#8fb8ff";
const QUICKEST = "rgba(255, 255, 255, 0.5)";

const poseAt = (track: Track, t: number): Pose => {
  const i = indexAt(track.t, t);
  return { x: track.x[i]!, y: track.y[i]!, heading: track.heading[i]! };
};

/** Where the quickest robot is, this long into the cycle: each drive and stop in its own best time. Null where one is missing. */
export function quickestAt(cycle: TimedCycle, seconds: number): Pose | null {
  let left = seconds;
  let last: Pose | null = null;
  for (const s of cycle.steps) {
    const takes = s.seconds - s.lost;
    if (s.kind === "drive") {
      if (!s.drive) return null;
      const { t, x, y, heading } = s.drive;
      const at = (Math.min(left, takes) / (takes || 1)) * t[t.length - 1]!;
      const i = indexAt(t, at);
      last = { x: x[i]!, y: y[i]!, heading: heading[i]! };
    } else last ??= s.place;
    if (left <= takes) return last;
    left -= takes;
  }
  return last;
}

/** The part of the field the match was driven on. */
function framing(open: OpenMatch, fieldLength: number, fieldWidth: number) {
  const { track, periods } = open.match;
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const p of periods.length > 0 ? periods : [{ from: 0, to: open.match.seconds }]) {
    for (let i = indexAt(track.t, p.from); i < track.t.length && track.t[i]! <= p.to; i++) {
      [x0, x1] = [Math.min(x0, track.x[i]!), Math.max(x1, track.x[i]!)];
      [y0, y1] = [Math.min(y0, track.y[i]!), Math.max(y1, track.y[i]!)];
    }
  }
  const [L, W] = [fieldLength / 2, fieldWidth / 2];
  const clamp = (v: number, most: number) => Math.min(most, Math.max(-most, v));
  return { x0: clamp(x0 - AROUND, L), x1: clamp(x1 + AROUND, L), y0: clamp(y0 - AROUND, W), y1: clamp(y1 + AROUND, W) };
}

type Frame = ReturnType<typeof framing>;

function viewOf(width: number, height: number, frame: Frame, fieldLength: number, fieldWidth: number): FieldView {
  const whole = Math.min(width / fieldLength, height / fieldWidth);
  // at least a third of the field, so a robot that barely moved isn't all there is to see
  const [w, h] = [Math.max(frame.x1 - frame.x0, fieldLength / 3), Math.max(frame.y1 - frame.y0, fieldWidth / 3)];
  const scale = Math.max(whole, Math.min(width / w, height / h));
  // the field's edge stays at the canvas's edge or inside it
  const centre = (a: number, b: number, size: number, field: number) => {
    const spare = Math.max(0, field / 2 - size / scale / 2);
    return Math.min(spare, Math.max(-spare, (a + b) / 2));
  };
  const view = { ...DEFAULT_VIEW, zoom: scale / whole, centerX: centre(frame.x0, frame.x1, width, fieldLength), centerY: centre(frame.y0, frame.y1, height, fieldWidth) };
  return new FieldView(width, height, fieldLength, fieldWidth, view, "BLUE_HALF_TURN", { left: 0, right: 0, top: 0, bottom: 0 });
}

function draw(ctx: CanvasRenderingContext2D, width: number, height: number, image: HTMLImageElement | null, frame: Frame): void {
  const s = matches.get();
  const open = selectedMatch(s);
  if (!open) return;
  const project = planProject();
  const { lengthMeters, widthMeters } = project.field;
  const view = viewOf(width, height, frame, lengthMeters, widthMeters);
  const { track, periods } = open.match;
  const { review } = open;
  const px = (x: number, y: number) => view.toCanvas(x, y);
  ctx.fillStyle = "#1b1c1e";
  ctx.fillRect(0, 0, width, height);
  drawFieldImage(ctx, { view, image, project });
  ctx.lineJoin = ctx.lineCap = "round";

  const line = (from: number, to: number, colour: string, wide: number, alpha = 1) => {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = colour;
    ctx.lineWidth = wide;
    ctx.beginPath();
    let last = -1;
    for (let i = indexAt(track.t, from); i < track.t.length && track.t[i]! <= to; i++) {
      const jumped = last >= 0 && Math.hypot(track.x[i]! - track.x[last]!, track.y[i]! - track.y[last]!) > 0.5;
      const p = px(track.x[i]!, track.y[i]!);
      if (last < 0 || jumped) ctx.moveTo(...p);
      else ctx.lineTo(...p);
      last = i;
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  };
  const planned = (d: NonNullable<TimedStep["drive"]>, wide: number) => {
    ctx.strokeStyle = QUICKEST;
    ctx.lineWidth = wide;
    ctx.setLineDash([2, wide + 6]);
    ctx.beginPath();
    d.x.forEach((x, i) => (i === 0 ? ctx.moveTo(...px(x, d.y[i]!)) : ctx.lineTo(...px(x, d.y[i]!))));
    ctx.stroke();
    ctx.setLineDash([]);
  };
  const robot = (p: Pose, ghost: boolean) => {
    const [l, w] = [project.robot.bumperLengthMeters / 2, project.robot.bumperWidthMeters / 2];
    const [c, n] = [Math.cos(p.heading), Math.sin(p.heading)];
    const at = (u: number, v: number) => px(p.x + u * c - v * n, p.y + u * n + v * c);
    ctx.strokeStyle = ghost ? "rgba(255, 255, 255, 0.85)" : ROBOT;
    ctx.fillStyle = ghost ? "rgba(255, 255, 255, 0.06)" : "rgba(236, 72, 153, 0.28)";
    ctx.lineWidth = 2;
    ctx.setLineDash(ghost ? [5, 4] : []);
    ctx.beginPath();
    for (const [u, v] of [[l, w], [-l, w], [-l, -w], [l, -w]] as const) ctx.lineTo(...at(u, v));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(...at(0, 0));
    ctx.lineTo(...at(l, 0));
    ctx.stroke();
  };
  const labels: { x: number; y: number; w: number; h: number }[] = [];
  /** A ring where time was lost, and how much, beside it where there is room. */
  const ring = (x: number, y: number, lost: number, colour: string) => {
    const [cx, cy] = px(x, y);
    const r = Math.min(46, 14 + 7 * Math.sqrt(lost));
    ctx.fillStyle = ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 2 * Math.PI);
    ctx.globalAlpha = 0.22;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.stroke();
    ctx.font = `600 14px ${FONT}`;
    const words = secondsText(lost);
    const [w, h] = [ctx.measureText(words).width + 16, 26];
    const places = [[cx + r + 8, cy - h / 2], [cx - r - 8 - w, cy - h / 2], [cx - w / 2, cy - r - 8 - h], [cx - w / 2, cy + r + 8]] as const;
    const clear = ([lx, ly]: readonly [number, number]) => lx > 4 && ly > 4 && lx + w < width - 4 && ly + h < height - 4 && labels.every((b) => lx + w < b.x || b.x + b.w < lx || ly + h < b.y || b.y + b.h < ly);
    const [lx, ly] = places.find(clear) ?? places[0];
    labels.push({ x: lx, y: ly, w, h });
    ctx.fillStyle = "rgba(27, 28, 30, 0.9)";
    ctx.beginPath();
    ctx.roundRect(lx, ly, w, h, 8);
    ctx.fill();
    ctx.fillStyle = colour;
    ctx.textBaseline = "middle";
    ctx.fillText(words, lx + 8, ly + h / 2 + 1);
    ctx.textBaseline = "alphabetic";
  };
  /** The middle of a drive, or where it stood. */
  const where = (step: TimedStep) => (step.kind === "drive" ? poseAt(track, step.from + step.seconds * 0.55) : step.place);

  const cycle = s.cycle === null ? null : (review?.cycles[s.cycle] ?? null);
  if (cycle) {
    for (const step of cycle.steps) if (step.drive) planned(step.drive, 4);
    for (const step of cycle.steps) {
      const colour = step.kind === "drive" && step.cause ? COLOUR[step.cause] : DRIVEN;
      line(step.from, step.to, colour, 3, 0.35);
      if (s.cursor > step.from) line(step.from, Math.min(step.to, s.cursor), colour, 4);
    }
    for (const step of cycle.steps) if (step.cause === "wait") ring(step.place.x, step.place.y, step.lost, COLOUR.wait);
    const ghost = quickestAt(cycle, s.cursor - cycle.from);
    if (ghost) robot(ghost, true);
  } else {
    const loss = review?.losses.find((l) => l.key === s.loss);
    for (const p of periods.length > 0 ? periods : [{ from: 0, to: open.match.seconds }]) line(p.from, p.to, DRIVEN, 2, loss ? 0.1 : 0.22);
    if (loss) for (const { step } of loss.steps) if (step.kind === "drive") line(step.from, step.to, COLOUR[loss.cause], 3, 0.8);
    line(Math.max(s.cursor - TRAIL_SECONDS, periods.filter((p) => p.from <= s.cursor).at(-1)?.from ?? 0), s.cursor, DRIVEN, 4);
    for (const l of loss ? [loss] : (review?.losses.slice(0, 3) ?? [])) {
      const { x, y } = where(worst(l).step);
      ring(x, y, l.lost, COLOUR[l.cause]);
    }
  }
  robot(poseAt(track, s.cursor), false);
}

export function ReviewField() {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useRef<HTMLImageElement | null>(null);
  const open = selectedMatch();
  const frame = useMemo(() => {
    const { lengthMeters, widthMeters } = planProject().field;
    return open && framing(open, lengthMeters, widthMeters);
  }, [open?.match]);
  useEffect(() => {
    if (!frame) return;
    let waiting = 0;
    const redraw = () => {
      cancelAnimationFrame(waiting);
      waiting = requestAnimationFrame(() => {
        const [c, w] = [canvas.current, wrap.current];
        if (!c || !w) return;
        const { width, height } = w.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        const [cw, ch] = [Math.max(1, Math.round(width * dpr)), Math.max(1, Math.round(height * dpr))];
        if (c.width !== cw) c.width = cw;
        if (c.height !== ch) c.height = ch;
        const ctx = c.getContext("2d")!;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        draw(ctx, width, height, image.current, frame);
      });
    };
    if (ui.get().fieldPhoto) {
      const img = new Image();
      img.onload = () => {
        image.current = img;
        redraw();
      };
      img.src = `${import.meta.env.BASE_URL}field-2026.png`;
    }
    const observer = new ResizeObserver(redraw);
    observer.observe(wrap.current!);
    const stop = matches.subscribe(redraw);
    return () => {
      cancelAnimationFrame(waiting);
      observer.disconnect();
      stop();
    };
  }, [frame]);
  return (
    <div ref={wrap} className="review-canvas">
      <canvas ref={canvas} role="img" aria-label="Where the robot drove, and where it lost time" data-testid="review-field" />
    </div>
  );
}

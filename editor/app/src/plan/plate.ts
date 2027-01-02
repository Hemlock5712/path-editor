// A robot's number on the field, as on its bumpers: red or blue by its alliance, with its own colour at the front.

import type { ViewState } from "../state/editor.ts";

const BUMPERS = { red: "#c8323c", blue: "#2b5fd9" } as const;
/** Our alliance's bumpers are the colour of the side it is seen from. */
export const bumperOf = (side: "ours" | "theirs", alliance: ViewState["alliance"]) => BUMPERS[(side === "ours") === (alliance === "red") ? "red" : "blue"];

const [HIGH, STRIP] = [20, 7];
/** How big one is, pixels. */
export function plateSize(ctx: CanvasRenderingContext2D, words: string): readonly [number, number] {
  ctx.font = "700 13px 'Figtree Variable', system-ui, sans-serif";
  return [ctx.measureText(words).width + STRIP + 12, HIGH];
}

/** `at` is its middle. */
export function plate(ctx: CanvasRenderingContext2D, at: readonly [number, number], words: string, bumper: string, colour: string): void {
  ctx.save();
  const [wide, high] = plateSize(ctx, words);
  const [x, y] = [at[0] - wide / 2, at[1] - high / 2];
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.roundRect(x, y, wide, high, 4);
  ctx.fillStyle = bumper;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = colour;
  ctx.fillRect(x, y, STRIP, high);
  ctx.restore();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(words, at[0] + STRIP / 2, at[1] + 0.5);
  ctx.restore();
}

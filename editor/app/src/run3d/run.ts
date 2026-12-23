// Reads a simulated run between its 20 ms loops, so the 3D robot moves smoothly on any screen.

import type { SimPreview } from "../sim/preview.ts";

type Track = Pick<SimPreview, "t" | "x" | "y" | "heading">;

/** The robot at time t (held at either end), turning the short way round. */
export function runPoseAt(run: Track, t: number): { x: number; y: number; heading: number } {
  const last = run.t.length - 1;
  const step = last > 0 ? run.t[1]! - run.t[0]! : 1;
  const f = Math.min(last, Math.max(0, (t - run.t[0]!) / step));
  const i = Math.min(Math.max(0, last - 1), Math.floor(f));
  const j = Math.min(last, i + 1);
  const k = f - i;
  const turn = run.heading[j]! - run.heading[i]!;
  return {
    x: run.x[i]! + k * (run.x[j]! - run.x[i]!),
    y: run.y[i]! + k * (run.y[j]! - run.y[i]!),
    heading: run.heading[i]! + k * Math.atan2(Math.sin(turn), Math.cos(turn)),
  };
}

/** How fast the robot was going at each loop, m/s. */
export function runSpeeds(run: Track): number[] {
  const last = run.t.length - 1;
  return run.t.map((_, i) => {
    const [a, b] = [Math.max(0, i - 1), Math.min(last, i + 1)];
    return b > a ? Math.hypot(run.x[b]! - run.x[a]!, run.y[b]! - run.y[a]!) / (run.t[b]! - run.t[a]!) : 0;
  });
}

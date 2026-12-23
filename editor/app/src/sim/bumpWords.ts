// What a bump did to a run, in words.

import type { SimPreview } from "./preview.ts";

export function bumpWords({ bump, maxCrossTrackMeters }: Pick<SimPreview, "bump" | "maxCrossTrackMeters">): string {
  if (!bump) return "This run doesn't cross a bump.";
  const cm = (m: number) => `${(m * 100).toFixed(m < 0.1 ? 1 : 0)} cm`;
  const longest = Math.max(0, ...bump.air.map((a) => a.to - a.from));
  const air = longest > 0 ? `Leaves the ground for up to ${longest.toFixed(2)} s: nothing steers or brakes then.` : "Stays on the ground.";
  const cost = Number.isFinite(bump.costSeconds)
    ? `Finishes ${Math.abs(bump.costSeconds).toFixed(2)} s ${bump.costSeconds < 0 ? "sooner" : "later"} than on a flat floor,`
    : "It doesn't finish both with and without the bump,";
  return `${air} ${cost} and strays up to ${cm(maxCrossTrackMeters)} from the path (flat: ${cm(bump.flatCrossTrackMeters)}). An estimate: the bounce isn't measured on your robot.`;
}

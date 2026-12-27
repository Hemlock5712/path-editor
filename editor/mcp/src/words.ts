// What the bump did to a simulated run, in a line for the viewer's timeline and for Claude.

import type { SimPreview } from "../../app/src/sim/preview.ts";

/** Null when it crossed none. `limit` is the speed it was held to there. */
export function overBump({ bump }: Pick<SimPreview, "bump">, limit: number | null = null): string | null {
  if (!bump) return null;
  const air = bump.air.reduce((sum, a) => sum + a.to - a.from, 0);
  return `${limit === null ? "Full speed" : `${limit} m/s`} over the bump, ${air > 0 ? `${air.toFixed(2)} s in the air` : "wheels down"}`;
}

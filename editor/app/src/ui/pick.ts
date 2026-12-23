// Which of several points the pointer is on: the nearest, and for points on top of each other, all of them, so
// clicks can go through the pile. In canvas pixels, so zooming in takes a pile apart.

export type Pixel = readonly [number, number];

/** Points this close on screen are a pile: nobody can aim between them. */
export const PILE_PX = 4;

export interface Pick {
  readonly index: number;
  /** Everything in the pile it is in, highest number first (just itself when it stands alone). */
  readonly pile: readonly number[];
}

/** The points as piles, each highest number first. */
export function piles(dots: readonly Pixel[]): number[][] {
  const out: number[][] = [];
  for (let i = dots.length - 1; i >= 0; i--) {
    const [x, y] = dots[i]!;
    const pile = out.find(([top]) => Math.hypot(dots[top!]![0] - x, dots[top!]![1] - y) <= PILE_PX);
    if (pile) pile.push(i);
    else out.push([i]);
  }
  return out;
}

/** The nearest point the pointer hits; in a pile, the selected one if it is there, else the highest number. */
export function pickNearest(dots: readonly Pixel[], [px, py]: Pixel, hits: (i: number, pixels: number) => boolean, selected: number): Pick | null {
  let best = -1;
  let bestPx = Infinity;
  for (let i = dots.length - 1; i >= 0; i--) {
    const d = Math.hypot(dots[i]![0] - px, dots[i]![1] - py);
    if (d < bestPx && hits(i, d)) {
      best = i;
      bestPx = d;
    }
  }
  if (best < 0) return null;
  const pile = piles(dots).find((p) => p.includes(best))!;
  return { index: pile.includes(selected) ? selected : pile[0]!, pile };
}

/** The point under this one in its pile (from the bottom, the top again). */
export function nextInPile({ index, pile }: Pick): number {
  return pile[(pile.indexOf(index) + 1) % pile.length]!;
}

/** What a click on a point does, in words; null when it does nothing new. */
export function pointHint(pick: Pick, selected: number, placing: boolean): string | null {
  const others = pick.pile.filter((i) => i !== pick.index).sort((a, b) => a - b);
  if (pick.index === selected) return others.length > 0 ? `Click for ${nextInPile(pick)} (${[...pick.pile].reverse().join(", ")} are here)` : null;
  if (others.length > 0) return `Select ${pick.index} (${others.join(", ")} ${others.length > 1 ? "are" : "is"} here too)`;
  return placing ? `Select ${pick.index}` : null;
}

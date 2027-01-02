// Where the named points' names go: up and to the right of each, or the next side with room, so that on a small
// picture of the field they stay in it and off each other.

export interface NameBox {
  /** Where the text starts, on its baseline, canvas px. */
  readonly x: number;
  readonly y: number;
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
}

/** From a point's middle to its diamond's corner, px. */
export const MARK = 9;
/** A 13 px name's height over its baseline and under it. */
const [RISE, DROP] = [11, 4];
const EDGE = 2;
/** Nearer than this to another point's diamond, a name reads as that one's, px. */
const APART = 7;

type Box = Pick<NameBox, "x0" | "x1" | "y0" | "y1">;
const shared = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/** A place for each name, in the points' order. One with no clear side takes the one that hides the least. */
export function placeNames(points: readonly { readonly x: number; readonly y: number; readonly width: number }[], width: number, height: number): NameBox[] {
  const marks = points.map(({ x, y }): Box => ({ x0: x - MARK - APART, x1: x + MARK + APART, y0: y - MARK - APART, y1: y + MARK + APART }));
  const placed: NameBox[] = [];
  points.forEach(({ x, y, width: w }, i) => {
    const at = (tx: number, ty: number): NameBox => ({ x: tx, y: ty, x0: tx, x1: tx + w, y0: ty - RISE, y1: ty + DROP });
    const [right, left, middle, over, under] = [x + 11, x - 11 - w, x - w / 2, y - 8, y + 18];
    const sides = [at(right, over), at(left, over), at(right, under), at(left, under), at(middle, y - MARK - 6), at(middle, y + MARK + 13)];
    const inside = (b: Box) => b.x0 >= EDGE && b.x1 <= width - EDGE && b.y0 >= EDGE && b.y1 <= height - EDGE;
    // one out of the picture keeps its usual side, and takes no room
    const seen = x >= 0 && x <= width && y >= 0 && y <= height;
    const hides = (b: NameBox) => (inside(b) ? 0 : 1e6) + 10 * placed.reduce((n, o) => n + shared(b, o), 0) + marks.reduce((n, o, k) => n + (k === i ? 0 : shared(b, o)), 0);
    placed.push(seen ? sides.reduce((best, b) => (hides(b) < hides(best) ? b : best)) : sides[0]!);
  });
  return placed;
}

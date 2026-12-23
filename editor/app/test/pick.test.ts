import { describe, expect, it } from "vitest";
import { nextInPile, pickNearest, piles, pointHint, type Pixel } from "../src/ui/pick.ts";

const within = (r: number) => (_: number, d: number) => d <= r;

describe("which point the pointer is on", () => {
  it("is the nearest, not the last drawn", () => {
    const dots: Pixel[] = [[100, 100], [110, 100]];
    expect(pickNearest(dots, [103, 100], within(12), -1)).toEqual({ index: 0, pile: [0] });
    expect(pickNearest(dots, [107, 100], within(12), -1)).toEqual({ index: 1, pile: [1] });
    expect(pickNearest(dots, [140, 100], within(12), -1)).toBeNull();
  });

  it("stays on the selected point of a pile wherever in it the pointer is", () => {
    const dots: Pixel[] = [[100, 100], [200, 0], [102, 100]];
    for (const x of [92, 100, 101, 102, 110]) {
      expect(pickNearest(dots, [x, 100], within(12), -1)).toEqual({ index: 2, pile: [2, 0] });
      expect(pickNearest(dots, [x, 100], within(12), 0)).toEqual({ index: 0, pile: [2, 0] });
    }
  });

  it("goes through every point of a pile, then round again", () => {
    const dots: Pixel[] = [[5, 5], [5, 5], [5, 5]];
    const seen: number[] = [];
    let at = pickNearest(dots, [5, 5], within(12), -1)!.index;
    for (let i = 0; i < 4; i++) {
      seen.push(at);
      at = nextInPile(pickNearest(dots, [5, 5], within(12), at)!);
    }
    expect(seen).toEqual([2, 1, 0, 2]);
  });

  it("leaves no point out of reach in a row of close ones", () => {
    const dots: Pixel[] = [[0, 0], [3, 0], [6, 0], [9, 0]];
    expect(piles(dots).flat().sort()).toEqual([0, 1, 2, 3]);
    const reached = new Set<number>();
    for (let x = 0; x <= 9; x++) {
      let p = pickNearest(dots, [x, 0], within(12), -1)!;
      for (let i = 0; i < p.pile.length; i++) {
        reached.add(p.index);
        p = pickNearest(dots, [x, 0], within(12), nextInPile(p))!;
      }
    }
    expect([...reached].sort()).toEqual([0, 1, 2, 3]);
  });

  it("says what the click does", () => {
    expect(pointHint({ index: 2, pile: [2] }, 1, true)).toBe("Select 2");
    expect(pointHint({ index: 2, pile: [2] }, 2, true)).toBeNull();
    expect(pointHint({ index: 2, pile: [2] }, 1, false)).toBeNull();
    expect(pointHint({ index: 4, pile: [4, 0] }, 1, false)).toBe("Select 4 (0 is here too)");
    expect(pointHint({ index: 4, pile: [4, 0] }, 4, true)).toBe("Click for 0 (0, 4 are here)");
  });
});

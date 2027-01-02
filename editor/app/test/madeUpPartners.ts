// Three made-up autos in the form scouting gives them: [seconds, x, y, off]. The last two meet near (-0.5, -2) at 2 s.

/** A point each half second, straight between these [seconds, x, y]. */
const along = (...stops: readonly (readonly [number, number, number])[]): number[][] =>
  Array.from({ length: 40 }, (_, n) => {
    const t = n / 2;
    const i = Math.max(1, stops.findIndex((s) => s[0] >= t));
    const [a, b] = [stops[i - 1]!, stops[i]!];
    const k = (t - a[0]) / (b[0] - a[0]);
    const at = (j: 1 | 2) => Math.round(100 * (a[j] + k * (b[j] - a[j]))) / 100;
    return [t, at(1), at(2), 0.3];
  });

export const MADE_UP = [
  // the upper trench to the middle, and back to shoot
  { name: "99901", path: along([0, -4, 3.5], [1.5, 0, 3], [3, 0, 0.5], [5, -1, 3], [7, -4.5, 3], [8.5, -6, 2.5], [20, -6, 2.5]) },
  // out by the lower trench and back over the bump, twice
  { name: "99902", path: along([0, -4, -3.5], [1.5, -0.5, -3], [3, -0.5, -1], [5, -5.5, -2], [10, -5.5, -2], [11, -5, -3], [13, -0.5, -3], [14.5, -0.5, -1], [16.5, -5.5, -2], [20, -5.5, -2]) },
  // the same side of the middle, then the outpost
  { name: "99903", path: along([0, -4.5, -3], [1, -1, -2.5], [2, -0.5, -2], [4.5, -0.5, 0], [5.5, -1, -2], [7.5, -4.5, -3], [9, -6, -3], [11, -7.4, -3], [20, -7.4, -3]) },
];

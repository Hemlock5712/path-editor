// The 2026 game, REBUILT. Frame: WPILib 2027's, the field's centre as origin, metres, +x towards the blue wall. Positions are
// from WPILib's 2026-rebuilt-welded AprilTag layout (allwpilib fields/.../2026-rebuilt-welded.csv, c610ffd17f); sizes are the
// game manual's nominal ones, the bumps' checked against the field's CAD.
//
//   - HUB: a 47 in square, its centre where its four faces' tags put it (x ±3.645, y 0).
//   - TOWER: 49.25 in wide by 45 in deep against the alliance wall, centred on its two tags (y +0.073 blue, -0.073 red): the
//     uprights and supports can't be driven through.
//   - TRENCH: robots up to 22.25 in tall drive under each arm (a 50.34 in lane along the guardrail), so the lane is free; the
//     rest of the 65.65 in trench, beside the BUMP, is the arm's solid support, 47 in deep like the hub. (For a taller robot
//     the planner adds the arms as obstacles.)
//   - BUMP: between each hub and its trenches, 6.5 in high, 15° ramps, 47 in long, 73 in wide. Driven over, so no obstacle.
//   - Not obstacles either: the DEPOTS (a 1 in barrier), and the OUTPOSTS (part of the wall; the field's size is to their
//     inward faces). The walls themselves are checked as the field's edge.

import match2026 from "../../../../bench/fields/match_2026.json" with { type: "json" };
import type { Obstacle } from "../model/project.ts";
import type { Season, SeasonSpot } from "./season.ts";

const IN = 0.0254;
const LENGTH = 16.54;
const WIDTH = 8.07;
const r5 = (v: number) => Math.round(v * 1e5) / 1e5;
const rect = (name: string, x0: number, x1: number, y0: number, y1: number): Obstacle => ({
  name,
  polygon: [
    [r5(x0), r5(y0)],
    [r5(x1), r5(y0)],
    [r5(x1), r5(y1)],
    [r5(x0), r5(y1)],
  ],
});

const HUB_X = 3.645;
const HUB_HALF = (47 / 2) * IN;
const TOWER_DEPTH = 45 * IN;
const TOWER_HALF_W = (49.25 / 2) * IN;
const TOWER_Y = 0.073;
const TRENCH_SUPPORT_Y0 = HUB_HALF + 73 * IN; // the bump's outer edge
const TRENCH_SUPPORT_Y1 = WIDTH / 2 - 50.34 * IN; // where the lane under the arm begins
const TRENCH_HEIGHT = 22.25 * IN;
const TRENCH_LANE = 3.4;

/** The alliance zone, 158.6 in deep, ends with the starting line's far edge: the line is tape, 2 in wide, and part of the zone. */
const ZONE = 158.6 * IN;
const TAPE = 2 * IN;

const DEGREES = Math.PI / 180;

/** The file's names say high and low; on screen it is upper and lower. The poses inside the trench aren't places to stop. */
function spotOf(name: string, pose: readonly number[], of: string): SeasonSpot | null {
  const [side, ...words] = name.split(" ");
  const place = words.join(" ");
  if (side !== of || place.includes("trench") || place === "tower") return null;
  const kind = place.startsWith("shot") ? "score" : "pickup";
  // the file turns red's names round with the field; here upper is up the screen on both sides
  const label = place.replace(/high|low/, pose[1]! > 0 ? "upper" : "lower").replace(/^(shot|middle) (\w+)$/, "$2 $1");
  return { name: side === "red" ? label : `${side} ${label}`, kind, x: pose[0]!, y: pose[1]!, heading: pose[2]! * DEGREES };
}
const spotsOf = (side: string) => match2026.spots.flatMap((s) => spotOf(s.name, s.pose, side) ?? []);

/** The manual, 6.3.4: 24 in each depot and each outpost, and 360 or more in the middle. */
const STAGED = 24;
/** The middle in three parts across the field. Even parts are a guess. */
const MIDDLE_PART = 360 / 3;
/** The middle one reaches this far from the centre, metres: halfway to the spots either side. */
const MIDDLE_EDGE = 1.25;

export const REBUILT_2026: Season = {
  year: 2026,
  game: "REBUILT",
  lengthMeters: LENGTH,
  widthMeters: WIDTH,
  obstacles: [
    rect("blue hub", HUB_X - HUB_HALF, HUB_X + HUB_HALF, -HUB_HALF, HUB_HALF),
    rect("red hub", -HUB_X - HUB_HALF, -HUB_X + HUB_HALF, -HUB_HALF, HUB_HALF),
    rect("blue tower", LENGTH / 2 - TOWER_DEPTH, LENGTH / 2, TOWER_Y - TOWER_HALF_W, TOWER_Y + TOWER_HALF_W),
    rect("red tower", -LENGTH / 2, -LENGTH / 2 + TOWER_DEPTH, -TOWER_Y - TOWER_HALF_W, -TOWER_Y + TOWER_HALF_W),
    rect("blue trench, upper support", HUB_X - HUB_HALF, HUB_X + HUB_HALF, TRENCH_SUPPORT_Y0, TRENCH_SUPPORT_Y1),
    rect("blue trench, lower support", HUB_X - HUB_HALF, HUB_X + HUB_HALF, -TRENCH_SUPPORT_Y1, -TRENCH_SUPPORT_Y0),
    rect("red trench, upper support", -HUB_X - HUB_HALF, -HUB_X + HUB_HALF, TRENCH_SUPPORT_Y0, TRENCH_SUPPORT_Y1),
    rect("red trench, lower support", -HUB_X - HUB_HALF, -HUB_X + HUB_HALF, -TRENCH_SUPPORT_Y1, -TRENCH_SUPPORT_Y0),
  ],
  spots: spotsOf("red"),
  farSpots: spotsOf("blue"),
  bumps: [HUB_X, -HUB_X].flatMap((x) =>
    [1, -1].map((side) => ({ x, y: side * (23.5 + 36.5) * IN, halfLengthMeters: 23.5 * IN, halfWidthMeters: 36.5 * IN, heightMeters: 6.5 * IN, slope: Math.tan((15 * Math.PI) / 180) })),
  ),
  // over the lane between each trench's block and the wall
  roofs: [HUB_X, -HUB_X].flatMap((x) => [1, -1].map((side) => ({ x, from: side * TRENCH_SUPPORT_Y1, to: (side * WIDTH) / 2, heightMeters: TRENCH_HEIGHT }))),
  crossing: { x: HUB_X, bumpTo: 2.6, trenchLane: TRENCH_LANE, trenchHeightMeters: TRENCH_HEIGHT },
  // in a trench's lane, and in front of a bump beside the hub, which leaves the most room to a robot by the trench
  startLine: {
    from: ZONE - LENGTH / 2 - TAPE,
    to: ZONE - LENGTH / 2,
    places: [
      { name: "upper trench start", y: TRENCH_LANE, atBump: false },
      { name: "upper bump start", y: 1.3, atBump: true },
      { name: "lower bump start", y: -1.3, atBump: true },
      { name: "lower trench start", y: -TRENCH_LANE, atBump: false },
    ],
  },
  pieces: {
    stores: { depot: STAGED, outpost: STAGED, "blue depot": STAGED, "blue outpost": STAGED },
    middle: {
      reach: HUB_X,
      parts: [
        { name: "upper middle", above: MIDDLE_EDGE, holds: MIDDLE_PART },
        { name: "middle", above: -MIDDLE_EDGE, holds: MIDDLE_PART },
        { name: "lower middle", above: -Infinity, holds: MIDDLE_PART },
      ],
    },
    inWords: "The depot and the outpost have 24 each, and the middle 360, taken roughly as 120 in each of its upper, middle and lower parts.",
    mostPreload: 8,
    usualHopper: 60, // between the 40 and 80 most do
    pickupPerSecond: 10, // 5712's own, about 30 in 3 s
    scorePerSecond: 32 / 7, // 5712's usual burst at Mason was 32 in 7 s. That reads slow: the team says 30 in about 3 s
    middleFirstWorth: 2,
  },
};

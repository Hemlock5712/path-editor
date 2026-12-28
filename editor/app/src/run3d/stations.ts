// Where the drivers stand: three stations behind each alliance's wall, numbered from the driver's left.

import { flipPoint, type FieldFrame, type Vec2 } from "../../../core/src/index.ts";

export type Station = 1 | 2 | 3;

/** Stations 1 to 3 across the red wall, metres (AdvantageScope's 2026 field; the tower stands between the last two). */
const RED_Y = [3.08, 1.25, -1.83] as const;
/** How far behind the wall the driver stands, metres. */
const BEHIND_WALL = 0.9;

export function stationAt(station: Station, frame: FieldFrame, fieldLengthMeters: number): Vec2 {
  // a mirror swaps left and right, so the spot on blue's left is red's rightmost
  const y = RED_Y[frame === "BLUE_MIRROR" ? 3 - station : station - 1]!;
  return flipPoint(frame, { x: -fieldLengthMeters / 2 - BEHIND_WALL, y });
}

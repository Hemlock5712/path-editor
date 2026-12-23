// A robot straight from CAD: one .glb with no AdvantageScope config.json. A .glb is in metres with Y up; the
// field has Z up and the robot's front along +X. This works out the turns and the shift between them.

import type { CondensedMesh } from "./condense.ts";
import type { Turn } from "./models.ts";

/** The side of the CAD the robot drives forward with, as degrees to turn it so that side is along +X. */
export const FRONTS = [
  { value: "0", label: "+X" },
  { value: "-90", label: "+Y" },
  { value: "180", label: "−X" },
  { value: "90", label: "−Y" },
] as const;

/** The drive base is what is this close to the ground, metres: an arm that reaches out doesn't shift the robot. */
const BASE_METERS = 0.25;
/** Nothing with a base this wide is a robot in metres. */
const WIDEST_METERS = 3;
const NARROWEST_METERS = 0.1;

export interface PlainPlacement {
  readonly rotations: readonly Turn[];
  readonly position: readonly [number, number, number];
}

/** Stands the model on the floor, its drive base centred on the robot's middle, its front along +X. */
export function placePlain(mesh: CondensedMesh, frontDegrees: number): PlainPlacement {
  // glTF's (x, y up, z) is CAD's (x, -z, y)
  let floor = Infinity;
  for (const g of mesh.groups) for (let i = 1; i < g.positions.length; i += 3) floor = Math.min(floor, g.positions[i]!);
  if (floor === Infinity) throw new Error("there is nothing in it to draw");
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { positions: p } of mesh.groups)
    for (let i = 0; i < p.length; i += 3) {
      if (p[i + 1]! > floor + BASE_METERS) continue;
      x0 = Math.min(x0, p[i]!);
      x1 = Math.max(x1, p[i]!);
      y0 = Math.min(y0, -p[i + 2]!);
      y1 = Math.max(y1, -p[i + 2]!);
    }
  const across = Math.max(x1 - x0, y1 - y0);
  if (across > WIDEST_METERS || across < NARROWEST_METERS) throw new Error(`its base is ${across.toPrecision(2)} m across, so it isn't a robot in metres`);
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  const a = (frontDegrees * Math.PI) / 180;
  return {
    rotations: [
      { axis: "x", degrees: 90 },
      { axis: "z", degrees: frontDegrees },
    ],
    position: [-(cx * Math.cos(a) - cy * Math.sin(a)), -(cx * Math.sin(a) + cy * Math.cos(a)), -floor],
  };
}

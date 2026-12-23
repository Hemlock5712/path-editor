// Packs a robot in AdvantageScope's folder format into the one small file the editor ships with (run3d/pack.ts).
//   node --experimental-strip-types tools/pack-robot.mjs <folder> <out> [error in metres] [smallest part in metres]

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { condense } from "../editor/app/src/run3d/condense.ts";
import { pack } from "../editor/app/src/run3d/pack.ts";

const [folder, out, error = "0.004", smallest = "0.03"] = process.argv.slice(2);
if (!folder || !out) throw new Error("usage: pack-robot.mjs <folder> <out> [error metres] [smallest metres]");
const { rotations, position, components = [], name } = JSON.parse(readFileSync(join(folder, "config.json"), "utf8"));
const meshes = [];
for (const file of ["model.glb", ...components.map((_, i) => `model_${i}.glb`)]) {
  const bytes = readFileSync(join(folder, file));
  meshes.push(await condense(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), { errorMeters: Number(error), smallestMeters: Number(smallest) }));
}
const packed = await pack({ name, rotations, position, components }, meshes);
writeFileSync(out, packed);
console.log(`${name}: ${meshes.reduce((n, m) => n + m.triangles, 0)} triangles, ${(packed.length / 1e6).toFixed(2)} MB`);

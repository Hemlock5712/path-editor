// A robot small enough to ship with the editor: its slimmed meshes (condense.ts) on a 0.25 mm grid, corners shared,
// through meshoptimizer's codec and gzip. Normals aren't stored: they are worked out again as it is read.
// tools/pack-robot.mjs writes the file; the worker reads it.

import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { byteNormals, corners, type CondensedMesh, type MeshGroup } from "./condense.ts";

const STEP_METERS = 0.00025;
const VERTEX_BYTES = 8;

interface PackedGroup extends Omit<MeshGroup, "positions" | "normals"> {
  readonly vertices: number;
  readonly indices: number;
  /** Bytes of each in the file, one after the other. */
  readonly vertexBytes: number;
  readonly indexBytes: number;
}

interface Header {
  readonly config: unknown;
  readonly meshes: readonly (Omit<CondensedMesh, "groups"> & { readonly groups: readonly PackedGroup[] })[];
}

const through = async (bytes: Uint8Array<ArrayBuffer>, by: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(by)).arrayBuffer());

export async function pack(config: unknown, meshes: readonly CondensedMesh[]): Promise<Uint8Array> {
  await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  const parts: Uint8Array[] = [];
  const header: Header = {
    config,
    meshes: meshes.map((mesh) => ({
      ...mesh,
      groups: mesh.groups.map(({ positions, normals: _, ...look }) => {
        const count = positions.length / 3;
        const grid = Float32Array.from(positions, (v) => Math.round(v / STEP_METERS));
        if (grid.some((v) => Math.abs(v) > 32767)) throw new Error("the robot is over 8 m across");
        const same = MeshoptSimplifier.generatePositionRemap(grid, 3);
        const indices: number[] = [];
        for (let i = 0; i < count; i += 3) {
          const [a, b, c] = [same[i]!, same[i + 1]!, same[i + 2]!];
          if (a !== b && b !== c && a !== c) indices.push(a, b, c);
        }
        const index = Uint32Array.from(indices);
        const [order, vertices] = MeshoptEncoder.reorderMesh(index, true, false);
        const packed = new Int16Array(vertices * 4);
        order.forEach((to, from) => {
          if (to !== 0xffffffff) for (let k = 0; k < 3; k++) packed[to * 4 + k] = grid[from * 3 + k]!;
        });
        const v = MeshoptEncoder.encodeVertexBuffer(new Uint8Array(packed.buffer), vertices, VERTEX_BYTES);
        const i = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(index.buffer), index.length, 4);
        parts.push(v, i);
        return { ...look, vertices, indices: index.length, vertexBytes: v.length, indexBytes: i.length };
      }),
    })),
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + json.length + parts.reduce((n, p) => n + p.length, 0));
  new DataView(out.buffer).setUint32(0, json.length, true);
  out.set(json, 4);
  let at = 4 + json.length;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return through(out, new CompressionStream("gzip"));
}

export async function unpack(file: ArrayBuffer): Promise<{ config: unknown; meshes: CondensedMesh[] }> {
  await MeshoptDecoder.ready;
  const bytes = await through(new Uint8Array(file), new DecompressionStream("gzip"));
  const length = new DataView(bytes.buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as Header;
  let at = 4 + length;
  const next = (n: number) => bytes.subarray(at, (at += n));
  const meshes = header.meshes.map((mesh) => {
    const groups = mesh.groups.map(({ vertices, indices, vertexBytes, indexBytes, ...look }): MeshGroup => {
      const grid = new Uint8Array(vertices * VERTEX_BYTES);
      MeshoptDecoder.decodeVertexBuffer(grid, vertices, VERTEX_BYTES, next(vertexBytes));
      const index = new Uint8Array(indices * 4);
      MeshoptDecoder.decodeIndexBuffer(index, indices, 4, next(indexBytes));
      const steps = new Int16Array(grid.buffer);
      const shared = new Float32Array(vertices * 3);
      for (let i = 0; i < shared.length; i++) shared[i] = steps[Math.floor(i / 3) * 4 + (i % 3)]! * STEP_METERS;
      const { positions, normals } = corners(shared, new Uint32Array(index.buffer));
      return { ...look, positions, normals: byteNormals(normals) };
    });
    return { ...mesh, groups };
  });
  return { config: header.config, meshes };
}

// Makes a CAD export small enough to draw. A robot in AdvantageScope's format can be 160 MB and millions of
// triangles; this drops the parts too small to see, simplifies the rest to within an error in metres, and
// joins what is left into one mesh per material. It reads the .glb itself (positions, indices and plain
// material colours, which is all these exports hold), so it runs in a worker and in tests without three.js.

import { MeshoptSimplifier } from "meshoptimizer";

/** One material's triangles: three corners each, not indexed, in the file's own frame. */
export interface MeshGroup {
  /** Linear RGB and opacity, 0 to 1. */
  readonly colour: readonly [number, number, number];
  readonly opacity: number;
  readonly metalness: number;
  readonly roughness: number;
  readonly positions: Float32Array;
  /** Four signed bytes a corner (the last unused): a browser won't keep a model over 133 MB. */
  readonly normals: Int8Array;
}

export interface CondensedMesh {
  /** The file's top node, without the exporter's suffixes: "Hood". */
  readonly name: string;
  readonly groups: readonly MeshGroup[];
  readonly triangles: number;
  readonly sourceTriangles: number;
}

export interface CondenseOptions {
  /** How far the surface may move, metres. */
  readonly errorMeters: number;
  /** Meshes smaller than this across are left out, metres. */
  readonly smallestMeters: number;
}

type Matrix = readonly number[];

interface Gltf {
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: { name?: string; mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  materials?: { alphaMode?: string; pbrMetallicRoughness?: { baseColorFactor?: number[]; metallicFactor?: number; roughnessFactor?: number } }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number }[];
  bufferViews?: { byteOffset?: number; byteStride?: number }[];
  extensionsRequired?: string[];
}

const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** A mesh still over this many triangles is simplified again without keeping its holes and edges. */
const ROUGH_ABOVE_TRIANGLES = 60;
/** The surface moves by at most this share of the mesh's own size, so a small ball stays round. */
const ERROR_SHARE = 0.01;
/** But never held closer than this, metres: nobody sees it, and it doubles the triangles. */
const FINEST_METERS = 0.0025;
/** Faces that meet at less than 35° are shaded as one surface. */
const CREASE_COS = Math.cos((35 * Math.PI) / 180);

/** a × b, column-major. */
function multiply(a: Matrix, b: Matrix): Matrix {
  const out = new Array<number>(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r]! * b[c * 4]! + a[r + 4]! * b[c * 4 + 1]! + a[r + 8]! * b[c * 4 + 2]! + a[r + 12]! * b[c * 4 + 3]!;
  return out;
}

function localMatrix(n: NonNullable<Gltf["nodes"]>[number]): Matrix {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y! * y! + z! * z!)) * sx!, 2 * (x! * y! + z! * w!) * sx!, 2 * (x! * z! - y! * w!) * sx!, 0,
    2 * (x! * y! - z! * w!) * sy!, (1 - 2 * (x! * x! + z! * z!)) * sy!, 2 * (y! * z! + x! * w!) * sy!, 0,
    2 * (x! * z! + y! * w!) * sz!, 2 * (y! * z! - x! * w!) * sz!, (1 - 2 * (x! * x! + y! * y!)) * sz!, 0,
    tx!, ty!, tz!, 1,
  ];
}

function readGlb(buffer: ArrayBuffer): { json: Gltf; bin: DataView } {
  const head = new DataView(buffer);
  if (buffer.byteLength < 20 || head.getUint32(0, true) !== 0x46546c67) throw new Error("not a .glb file");
  const jsonLength = head.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength))) as Gltf;
  if (json.extensionsRequired?.length) throw new Error(`it needs ${json.extensionsRequired.join(", ")}, which this viewer can't read: export it without compression`);
  const binStart = 20 + jsonLength + 8;
  return { json, bin: new DataView(buffer, Math.min(binStart, buffer.byteLength)) };
}

function readPositions(json: Gltf, bin: DataView, index: number): Float32Array {
  const a = json.accessors![index]!;
  const out = new Float32Array(a.count * 3);
  if (a.bufferView === undefined) return out;
  if (a.componentType !== 5126) throw new Error("its positions aren't plain floats");
  const v = json.bufferViews![a.bufferView]!;
  const stride = v.byteStride ?? 12;
  const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = bin.getFloat32(start + i * stride + k * 4, true);
  return out;
}

function readIndices(json: Gltf, bin: DataView, index: number | undefined, vertices: number): Uint32Array {
  if (index === undefined) return Uint32Array.from({ length: vertices - (vertices % 3) }, (_, i) => i);
  const a = json.accessors![index]!;
  const v = json.bufferViews![a.bufferView!]!;
  const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const out = new Uint32Array(a.count);
  for (let i = 0; i < a.count; i++) out[i] = a.componentType === 5125 ? bin.getUint32(start + i * 4, true) : a.componentType === 5123 ? bin.getUint16(start + i * 2, true) : bin.getUint8(start + i);
  return out;
}

/**
 * The triangles with corners closer than about `within` made one, and those left with no area dropped. CAD
 * exporters give every face its own corners, a hair apart from the next face's, which stops the simplifier.
 */
function join(positions: Float32Array, indices: Uint32Array, within: number): Uint32Array {
  const snapped = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i++) snapped[i] = Math.round(positions[i]! / within);
  const same = MeshoptSimplifier.generatePositionRemap(snapped, 3);
  const out = new Uint32Array(indices.length);
  let n = 0;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const [a, b, c] = [same[indices[i]!]!, same[indices[i + 1]!]!, same[indices[i + 2]!]!];
    if (a === b || b === c || a === c) continue;
    out[n++] = a;
    out[n++] = b;
    out[n++] = c;
  }
  return out.slice(0, n);
}

/** Corner by corner positions and normals: smooth across a bend under 35°, sharp across an edge. */
export function corners(positions: Float32Array, indices: Uint32Array): { positions: Float32Array; normals: Float32Array } {
  const faces = indices.length / 3;
  const faceNormals = new Float32Array(faces * 3);
  const unit = new Float32Array(faces * 3);
  const starts = new Uint32Array(positions.length / 3 + 1);
  for (let f = 0; f < faces; f++) {
    const [a, b, c] = [indices[f * 3]! * 3, indices[f * 3 + 1]! * 3, indices[f * 3 + 2]! * 3];
    const [ux, uy, uz] = [positions[b]! - positions[a]!, positions[b + 1]! - positions[a + 1]!, positions[b + 2]! - positions[a + 2]!];
    const [vx, vy, vz] = [positions[c]! - positions[a]!, positions[c + 1]! - positions[a + 1]!, positions[c + 2]! - positions[a + 2]!];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    for (let k = 0; k < 3; k++) {
      faceNormals[f * 3 + k] = n[k]!;
      unit[f * 3 + k] = n[k]! / length;
      starts[indices[f * 3 + k]! + 1]!++;
    }
  }
  for (let i = 1; i < starts.length; i++) starts[i]! += starts[i - 1]!;
  const next = starts.slice();
  const around = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) around[next[indices[i]!]!++] = Math.floor(i / 3);

  const outPositions = new Float32Array(indices.length * 3);
  const outNormals = new Float32Array(indices.length * 3);
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i]!;
    const f = Math.floor(i / 3) * 3;
    let [x, y, z] = [0, 0, 0];
    for (let j = starts[v]!; j < starts[v + 1]!; j++) {
      const g = around[j]! * 3;
      if (unit[f]! * unit[g]! + unit[f + 1]! * unit[g + 1]! + unit[f + 2]! * unit[g + 2]! < CREASE_COS) continue;
      x += faceNormals[g]!;
      y += faceNormals[g + 1]!;
      z += faceNormals[g + 2]!;
    }
    const length = Math.hypot(x, y, z) || 1;
    outPositions.set(positions.subarray(v * 3, v * 3 + 3), i * 3);
    outNormals.set([x / length, y / length, z / length], i * 3);
  }
  return { positions: outPositions, normals: outNormals };
}

/** Normals as four signed bytes a corner. */
export function byteNormals(normals: Float32Array): Int8Array<ArrayBuffer> {
  const out = new Int8Array((normals.length / 3) * 4);
  for (let i = 0; i < normals.length; i++) out[Math.floor(i / 3) * 4 + (i % 3)] = Math.round(normals[i]! * 127);
  return out;
}

/** "Hood.002" and "Dual Wheel Shooter Assembly <1>.002" without what Blender and the CAD add. */
export function cleanName(name: string | undefined): string {
  return (name ?? "").replace(/\.\d+$/, "").replace(/\s*<\d+>$/, "").trim();
}

export async function condense(buffer: ArrayBuffer, options: CondenseOptions): Promise<CondensedMesh> {
  await MeshoptSimplifier.ready;
  const { json, bin } = readGlb(buffer);
  const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? [];

  // Where every mesh is drawn; the same mesh in several places is simplified once
  const placed = new Map<number, Matrix[]>();
  const visit = (index: number, parent: Matrix) => {
    const node = json.nodes![index]!;
    const world = multiply(parent, localMatrix(node));
    if (node.mesh !== undefined) placed.set(node.mesh, [...(placed.get(node.mesh) ?? []), world]);
    for (const c of node.children ?? []) visit(c, world);
  };
  for (const r of roots) visit(r, IDENTITY);

  const chunks = new Map<number, { positions: Float32Array; normals: Float32Array }[]>();
  let sourceTriangles = 0;
  let triangles = 0;
  for (const [meshIndex, places] of placed) {
    const scale = Math.max(...places.map((m) => Math.hypot(m[0]!, m[1]!, m[2]!)));
    for (const p of json.meshes![meshIndex]!.primitives) {
      if ((p.mode ?? 4) !== 4 || p.attributes.POSITION === undefined) continue;
      const positions = readPositions(json, bin, p.attributes.POSITION);
      const indices = readIndices(json, bin, p.indices, positions.length / 3);
      sourceTriangles += (indices.length / 3) * places.length;
      const low = [Infinity, Infinity, Infinity];
      const high = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < positions.length; i++) {
        low[i % 3] = Math.min(low[i % 3]!, positions[i]!);
        high[i % 3] = Math.max(high[i % 3]!, positions[i]!);
      }
      const across = Math.hypot(high[0]! - low[0]!, high[1]! - low[1]!, high[2]! - low[2]!) * scale;
      if (!(across >= options.smallestMeters)) continue;
      const error = Math.min(options.errorMeters, Math.max(FINEST_METERS, across * ERROR_SHARE)) / scale;
      // exporters split a vertex at every edge: joined again, the surface can be simplified across them
      const joined = join(positions, indices, error / 4);
      let [simple] = MeshoptSimplifier.simplify(joined, positions, 3, 0, error, ["ErrorAbsolute", "Prune"]);
      if (simple.length > ROUGH_ABOVE_TRIANGLES * 3) {
        // threads and knurls are holes and edges everywhere, which the careful simplifier has to keep
        const [rough] = MeshoptSimplifier.simplifySloppy(joined, positions, 3, null, 0, error / MeshoptSimplifier.getScale(positions, 3));
        if (rough.length > 0 && rough.length < simple.length) simple = rough;
      }
      if (simple.length === 0) continue;
      const shape = corners(positions, simple);
      for (const m of places) {
        const mirrored = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!) < 0;
        const at = new Float32Array(shape.positions.length);
        const normals = new Float32Array(shape.normals.length);
        const count = at.length / 3;
        for (let i = 0; i < count; i++) {
          // a mirrored part's corners go round the other way
          const to = (mirrored && i % 3 !== 0 ? (i % 3 === 1 ? i + 1 : i - 1) : i) * 3;
          const [x, y, z] = [shape.positions[i * 3]!, shape.positions[i * 3 + 1]!, shape.positions[i * 3 + 2]!];
          const [nx, ny, nz] = [shape.normals[i * 3]!, shape.normals[i * 3 + 1]!, shape.normals[i * 3 + 2]!];
          for (let k = 0; k < 3; k++) {
            at[to + k] = m[k]! * x + m[k + 4]! * y + m[k + 8]! * z + m[k + 12]!;
            normals[to + k] = (m[k]! * nx + m[k + 4]! * ny + m[k + 8]! * nz) / scale;
          }
        }
        triangles += count / 3;
        const key = p.material ?? -1;
        chunks.set(key, [...(chunks.get(key) ?? []), { positions: at, normals }]);
      }
    }
  }

  const groups: MeshGroup[] = [];
  for (const [index, parts] of chunks) {
    const material = json.materials?.[index];
    const pbr = material?.pbrMetallicRoughness;
    const [r, g, b, a] = pbr?.baseColorFactor ?? [0.8, 0.8, 0.8, 1];
    const length = parts.reduce((n, c) => n + c.positions.length, 0);
    const positions = new Float32Array(length);
    const normals = new Float32Array(length);
    let at = 0;
    for (const c of parts) {
      positions.set(c.positions, at);
      normals.set(c.normals, at);
      at += c.positions.length;
    }
    const opacity = material?.alphaMode === "BLEND" ? (a ?? 1) : 1;
    groups.push({ colour: [r!, g!, b!], opacity, metalness: pbr?.metallicFactor ?? 1, roughness: pbr?.roughnessFactor ?? 1, positions, normals: byteNormals(normals) });
  }
  return { name: cleanName(json.nodes?.[roots[0] ?? -1]?.name), groups, triangles, sourceTriangles };
}

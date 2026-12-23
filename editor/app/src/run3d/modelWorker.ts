// Slims one .glb, or reads the packed robot that ships with the editor, off the main thread (condense.ts, pack.ts).

import { condense, type CondensedMesh, type CondenseOptions } from "./condense.ts";
import { unpack } from "./pack.ts";

export interface ModelJob {
  /** A picked file, or a URL to fetch. */
  readonly source: Blob | string;
  /** How to slim a .glb; without it, the source is a packed robot. */
  readonly options?: CondenseOptions;
}

export type ModelAnswer = { readonly ok: true; readonly meshes: readonly CondensedMesh[]; readonly config?: unknown } | { readonly ok: false; readonly error: string };

self.onmessage = async (e: MessageEvent<ModelJob>) => {
  const post = (answer: ModelAnswer, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(answer, transfer);
  try {
    const { source, options } = e.data;
    let buffer: ArrayBuffer;
    if (typeof source === "string") {
      const response = await fetch(source);
      if (!response.ok) throw new Error(`the server answered ${response.status}`);
      buffer = await response.arrayBuffer();
    } else buffer = await source.arrayBuffer();
    const read: { meshes: CondensedMesh[]; config?: unknown } = options ? { meshes: [await condense(buffer, options)] } : await unpack(buffer);
    post({ ok: true, ...read }, read.meshes.flatMap((m) => m.groups.flatMap((g) => [g.positions.buffer, g.normals.buffer])));
  } catch (error) {
    post({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};

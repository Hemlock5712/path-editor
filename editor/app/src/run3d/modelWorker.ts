// Slims one .glb off the main thread (condense.ts).

import { condense, type CondensedMesh, type CondenseOptions } from "./condense.ts";

export interface ModelJob {
  /** A picked file, or a URL to fetch. */
  readonly source: Blob | string;
  readonly options: CondenseOptions;
}

export type ModelAnswer = { readonly ok: true; readonly mesh: CondensedMesh } | { readonly ok: false; readonly error: string };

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
    const mesh = await condense(buffer, options);
    post({ ok: true, mesh }, mesh.groups.flatMap((g) => [g.positions.buffer, g.normals.buffer]));
  } catch (error) {
    post({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};

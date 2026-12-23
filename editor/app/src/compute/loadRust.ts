// Loads the Rust library (path maths and planner) for this thread: the page and each worker have their own.

import wasmUrl from "../../../core/wasm/myelin_core.wasm?url";
import { hasRust, useRust } from "../../../core/src/index.ts";

let loading: Promise<void> | null = null;

/** Resolves once paths can be built here. After a failure the next call tries again. */
export function loadRust(): Promise<void> {
  loading ??= load().catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

async function load(): Promise<void> {
  if (hasRust()) return; // tests load it from disk
  const answer = await fetch(wasmUrl);
  if (!answer.ok) throw new Error(`the path maths didn't download (${answer.status})`);
  useRust(await WebAssembly.compile(await answer.arrayBuffer()));
}

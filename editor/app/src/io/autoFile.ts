// <name>.auto.json: an auto's steps, in the format the Java library's AutoFile reads. How long a command takes isn't in
// it, as only the preview uses that: it is in the sidecar.

import { writeJson } from "../../../core/src/index.ts";

export const AUTO_SCHEMA = 1;

export type FileStep = { readonly path: string } | { readonly command: string };

export function writeAuto(steps: readonly FileStep[]): string {
  return writeJson({ schema: AUTO_SCHEMA, steps: steps.map((s) => ({ ...s })) }, String);
}

/** Throws on anything it doesn't know, so an auto is never opened (and saved again) with a step missing. */
export function readAuto(text: string): FileStep[] {
  const root = JSON.parse(text) as { schema?: unknown; steps?: unknown };
  if (root.schema !== AUTO_SCHEMA) throw new RangeError(`auto schema ${String(root.schema)}`);
  if (!Array.isArray(root.steps)) throw new RangeError("'steps' must be a list");
  return root.steps.map((s: Record<string, unknown>, i): FileStep => {
    const keys = Object.keys(s ?? {});
    if (keys.length === 1 && typeof s.path === "string") return { path: s.path };
    if (keys.length === 1 && typeof s.command === "string") return { command: s.command };
    throw new RangeError(`step ${i + 1} is neither a path nor a command`);
  });
}

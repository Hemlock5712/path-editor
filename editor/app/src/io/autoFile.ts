// <name>.auto.json: an auto's steps, in the format the Java library's AutoFile reads. How long a command takes isn't in
// it, as only the preview uses that: it is in the sidecar.

import { writeJson } from "../../../core/src/index.ts";

export const AUTO_SCHEMA = 1;

export type FileStep = { readonly path: string } | { readonly command: string };

export interface AutoFile {
  readonly steps: readonly FileStep[];
  /** Whether it starts by setting the robot's pose to its first path's start. Written only when it doesn't. */
  readonly resetPose: boolean;
}

export function writeAuto({ steps, resetPose }: AutoFile): string {
  return writeJson({ schema: AUTO_SCHEMA, ...(resetPose ? {} : { resetPose }), steps: steps.map((s) => ({ ...s })) }, String);
}

/** Throws on anything it doesn't know, so an auto is never opened (and saved again) with a step missing. */
export function readAuto(text: string): AutoFile {
  const root = JSON.parse(text) as { schema?: unknown; resetPose?: unknown; steps?: unknown };
  if (root.schema !== AUTO_SCHEMA) throw new RangeError(`auto schema ${String(root.schema)}`);
  if (!Array.isArray(root.steps)) throw new RangeError("'steps' must be a list");
  const resetPose = root.resetPose ?? true;
  if (typeof resetPose !== "boolean") throw new RangeError("'resetPose' must be true or false");
  const steps = root.steps.map((s: Record<string, unknown>, i): FileStep => {
    const keys = Object.keys(s ?? {});
    if (keys.length === 1 && typeof s.path === "string") return { path: s.path };
    if (keys.length === 1 && typeof s.command === "string") return { command: s.command };
    throw new RangeError(`step ${i + 1} is neither a path nor a command`);
  });
  return { steps, resetPose };
}

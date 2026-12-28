// The order of the tools beside the field: ours until the user drags them into their own (ToolRail.tsx).

import type { Tool } from "./editor.ts";
import type { FlowKind } from "./flow.ts";

export type RailTool = Tool | FlowKind;

/** The most used first, after Select. */
export const TOOL_ORDER: readonly RailTool[] = ["select", "draw", "point", "event", "obstacle", "constraint", "rotation", "face", "measure"];

/** A remembered order, with tools that are gone left out and ones it doesn't know at the end. */
export function readToolOrder(saved: unknown): readonly RailTool[] {
  if (!Array.isArray(saved)) return TOOL_ORDER;
  const known = [...new Set(saved)].filter((id): id is RailTool => TOOL_ORDER.includes(id as RailTool));
  return [...known, ...TOOL_ORDER.filter((id) => !known.includes(id))];
}

/** The order with one tool at place `to` (kept inside the list). */
export function movedTool(order: readonly RailTool[], id: RailTool, to: number): readonly RailTool[] {
  const rest = order.filter((x) => x !== id);
  const at = Math.max(0, Math.min(rest.length, to));
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

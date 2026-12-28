import { describe, expect, it } from "vitest";
import { movedTool, readToolOrder, TOOL_ORDER } from "../src/state/toolOrder.ts";

describe("the order of the tools", () => {
  it("moves one tool and keeps the rest in order, inside the list", () => {
    expect(movedTool(["draw", "point", "event"], "event", 0)).toEqual(["event", "draw", "point"]);
    expect(movedTool(["draw", "point", "event"], "draw", 1)).toEqual(["point", "draw", "event"]);
    expect(movedTool(["draw", "point", "event"], "draw", 9)).toEqual(["point", "event", "draw"]);
    expect(movedTool(["draw", "point", "event"], "point", -1)).toEqual(["point", "draw", "event"]);
  });

  it("always lists every tool once, whatever was remembered", () => {
    expect(readToolOrder(undefined)).toEqual(TOOL_ORDER);
    expect(readToolOrder("draw")).toEqual(TOOL_ORDER);
    const read = readToolOrder(["measure", "lasso", "measure", 3, "draw"]);
    expect(read.slice(0, 2)).toEqual(["measure", "draw"]);
    expect([...read].sort()).toEqual([...TOOL_ORDER].sort());
  });
});

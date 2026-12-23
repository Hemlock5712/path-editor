// The tools down the left of the field: the five used on every path by name, and the rest under More.

import { Compass, Crosshair, Ellipsis, Flag, Gauge, Hexagon, MapPin, MousePointer2, Ruler, Spline } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { setTool, type Tool } from "../../state/editor.ts";
import { cancelFlow, flow, startFlow, type FlowKind } from "../../state/flow.ts";
import { useStore } from "../../state/store.ts";
import { openContextMenu } from "../../state/ui.ts";
import { FLOWS, TOOLS } from "../commands.ts";
import { TOOL_HINTS } from "../FieldCanvas.tsx";
import { useEditor } from "../panels/common.tsx";

const NAMES: Record<FlowKind, { name: string; icon: typeof Flag }> = {
  event: { name: "Event", icon: Flag },
  constraint: { name: "Slow zone", icon: Gauge },
  face: { name: "Aim at", icon: Crosshair },
  rotation: { name: "Turn", icon: Compass },
  point: { name: "Named point", icon: MapPin },
};

const pickTool = (tool: Tool) => {
  cancelFlow();
  setTool(tool);
};

export function ToolRail() {
  const tool = useEditor((s) => s.tool);
  const active = useStore(flow, (f) => f.kind);
  const more = useRef<HTMLButtonElement>(null);
  const button = (id: string, name: string, icon: ReactNode, on: boolean, tip: string, key: string, run: () => void) => (
    <button key={id} type="button" role="radio" aria-checked={on} aria-keyshortcuts={key} className="tool" data-tip={`${tip}|${key}`} onClick={run} data-testid={id}>
      {icon}
      {name}
    </button>
  );
  const flowButton = (kind: FlowKind) => {
    const f = FLOWS.find((x) => x.flow === kind)!;
    const { name, icon: Icon } = NAMES[kind];
    return button(`flow-${kind}`, name, <Icon size={21} />, active === kind, f.hint, f.key, () => (active === kind ? cancelFlow() : startFlow(kind)));
  };
  // a tool from More takes More's place while it is in use
  const extra = active === "rotation" || active === "point" ? NAMES[active] : !active && tool === "obstacle" ? { name: "Obstacle", icon: Hexagon } : !active && tool === "measure" ? { name: "Measure", icon: Ruler } : null;
  const MoreIcon = extra?.icon ?? Ellipsis;
  const openMore = () => {
    const r = more.current!.getBoundingClientRect();
    const key = (t: Tool) => TOOLS.find((x) => x.tool === t)!.key;
    openContextMenu(r.right + 6, r.top, "More tools", [
      { label: "Turn the robot partway", icon: <Compass size={16} />, shortcut: "R", run: () => startFlow("rotation") },
      { label: "Named point", icon: <MapPin size={16} />, shortcut: "N", run: () => startFlow("point") },
      { label: "Obstacle", icon: <Hexagon size={16} />, shortcut: key("obstacle"), run: () => pickTool("obstacle") },
      { label: "Measure", icon: <Ruler size={16} />, shortcut: key("measure"), run: () => pickTool("measure") },
    ]);
  };
  return (
    <div className="tool-rail" role="toolbar" aria-label="Tools" aria-orientation="vertical">
      <div role="radiogroup" aria-label="Tool">
        {button("tool-select", "Select", <MousePointer2 size={21} />, !active && tool === "select", TOOL_HINTS.select, "V", () => pickTool("select"))}
        {button("tool-draw", "Draw", <Spline size={21} />, !active && tool === "draw", TOOL_HINTS.draw, "W", () => pickTool("draw"))}
        {flowButton("event")}
        {flowButton("constraint")}
        {flowButton("face")}
      </div>
      <button ref={more} type="button" className={extra ? "tool on" : "tool"} aria-haspopup="menu" onClick={openMore} data-testid="tool-more">
        <MoreIcon size={21} />
        {extra?.name ?? "More"}
      </button>
    </div>
  );
}

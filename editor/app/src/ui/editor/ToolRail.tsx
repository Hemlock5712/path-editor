// The tools down the left of the field, every one by name. Drag them (or Alt+Up and Alt+Down) into your own order, which
// this browser remembers.

import { Compass, Crosshair, Flag, Gauge, Hexagon, MapPin, MousePointer2, RotateCcw, Ruler, Spline } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent as KeyPress, type PointerEvent } from "react";
import { setTool } from "../../state/editor.ts";
import { cancelFlow, flow, FLOW_TITLES, startFlow, type FlowKind } from "../../state/flow.ts";
import { useStore } from "../../state/store.ts";
import { movedTool, TOOL_ORDER, type RailTool } from "../../state/toolOrder.ts";
import { openContextMenu, ui } from "../../state/ui.ts";
import { FLOWS, TOOLS } from "../commands.ts";
import { TOOL_HINTS } from "../FieldCanvas.tsx";
import { useEditor } from "../panels/common.tsx";

const ICONS: Record<RailTool, typeof Flag> = {
  select: MousePointer2,
  draw: Spline,
  point: MapPin,
  event: Flag,
  obstacle: Hexagon,
  constraint: Gauge,
  face: Crosshair,
  rotation: Compass,
  measure: Ruler,
};

/** How far the pointer moves before a press is a drag, px. */
const DRAG_PX = 5;

const isFlow = (id: RailTool): id is FlowKind => id in FLOW_TITLES;

/** A tool's name, what it does and its key. */
function about(id: RailTool): { name: string; tip: string; key: string } {
  if (isFlow(id)) {
    const f = FLOWS.find((x) => x.flow === id)!;
    return { name: FLOW_TITLES[id], tip: f.hint, key: f.key };
  }
  const t = TOOLS.find((x) => x.tool === id)!;
  return { name: t.label, tip: TOOL_HINTS[id], key: t.key };
}

function pick(id: RailTool, on: boolean): void {
  if (isFlow(id)) {
    if (on) cancelFlow();
    else startFlow(id);
    return;
  }
  cancelFlow();
  setTool(id);
}

export function ToolRail() {
  const tool = useEditor((s) => s.tool);
  const active = useStore(flow, (f) => f.kind);
  const saved = useStore(ui, (u) => u.toolOrder);
  const list = useRef<HTMLDivElement>(null);
  const press = useRef<{ id: RailTool; y: number } | null>(null);
  /** The press was a drag, so the click that ends it picks nothing. */
  const dragged = useRef(false);
  const [drag, setDrag] = useState<{ id: RailTool; to: number } | null>(null);
  const dragging = drag !== null;
  const order = drag ? movedTool(saved, drag.id, drag.to) : saved;

  const stop = () => {
    press.current = null;
    setDrag(null);
  };
  useEffect(() => {
    if (!dragging) return;
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      stop();
    };
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [dragging]);

  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (e.buttons === 0) press.current = null; // let go outside the list
    const p = press.current;
    if (!p || (!dragged.current && Math.abs(e.clientY - p.y) < DRAG_PX)) return;
    dragged.current = true;
    // the list keeps the pointer: the button itself moves about in it
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
    const { scrollHeight } = list.current!; // all of it, also when the list scrolls
    setDrag({ id: p.id, to: Math.floor(((e.clientY - list.current!.getBoundingClientRect().top) / scrollHeight) * saved.length) });
  };
  const drop = () => {
    if (drag) ui.set({ toolOrder: order });
    stop();
  };
  const keyMove = (e: KeyPress, id: RailTool) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    const button = e.currentTarget as HTMLElement;
    ui.set({ toolOrder: movedTool(saved, id, saved.indexOf(id) + (e.key === "ArrowUp" ? -1 : 1)) });
    // moving it in the page can take the focus off it
    requestAnimationFrame(() => button.focus());
  };

  return (
    <div
      className="tool-rail"
      role="toolbar"
      aria-label="Tools"
      aria-orientation="vertical"
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY, "Tools", [
          { label: "Reset the order", icon: <RotateCcw size={14} />, disabled: saved.join() === TOOL_ORDER.join(), run: () => ui.set({ toolOrder: TOOL_ORDER }) },
        ]);
      }}
    >
      <div ref={list} role="radiogroup" aria-label="Tool" className={dragging ? "dragging" : undefined} onPointerMove={move} onPointerUp={drop} onPointerCancel={stop}>
        {order.map((id) => {
          const { name, tip, key } = about(id);
          const Icon = ICONS[id];
          const on = isFlow(id) ? active === id : !active && tool === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-keyshortcuts={key}
              className={drag?.id === id ? "tool lifted" : "tool"}
              data-tip={dragging ? undefined : `${tip}|${key}`}
              data-testid={isFlow(id) ? `flow-${id}` : `tool-${id}`}
              onPointerDown={(e) => {
                dragged.current = false;
                // (a finger scrolls the list)
                press.current = e.button === 0 && e.pointerType !== "touch" ? { id, y: e.clientY } : null;
              }}
              onKeyDown={(e) => keyMove(e, id)}
              onClick={(e) => {
                // (a key press is never the end of a drag)
                if (e.detail === 0 || !dragged.current) pick(id, on);
              }}
            >
              <Icon size={21} />
              {name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

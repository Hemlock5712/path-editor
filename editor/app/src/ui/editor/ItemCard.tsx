// The settings of whatever is selected, on a card beside it on the field. It takes the nearest spot that covers the
// least of the path, stays there while values change, and steps aside while something is dragged.

import { Trash2, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { deleteItem } from "../../state/actions.ts";
import { geometryOf } from "../../state/analysis.ts";
import { activePath, editor, type Selection } from "../../state/editor.ts";
import { eventMeters } from "../../../../core/src/index.ts";
import { flow } from "../../state/flow.ts";
import { useStore } from "../../state/store.ts";
import { ui } from "../../state/ui.ts";
import { IconButton } from "../controls.tsx";
import { rotationTargetS } from "../draw.ts";
import { makeView } from "../FieldCanvas.tsx";
import type { FieldView } from "../fieldView.ts";
import { ItemSettings, selectionTitle } from "../inspector/Items.tsx";
import { useActivePath, useEditor } from "../panels/common.tsx";

const WIDTH = 300;
const EDGE = 12;

type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/** Where the selected item is, canvas px. */
function anchorOf(sel: Selection, view: FieldView): readonly [number, number] | null {
  const { spec } = activePath();
  const { field, namedPoints } = editor.get().project;
  const g = geometryOf(spec);
  const along = (s: number): readonly [number, number] => {
    const p = g!.sample(Math.max(0, Math.min(g!.lengthMeters, s)));
    return view.toCanvas(p.xMeters, p.yMeters);
  };
  switch (sel.kind) {
    case "waypoint": {
      const w = spec.waypoints[sel.index];
      return w ? view.toCanvas(w.xMeters, w.yMeters) : null;
    }
    case "event":
      return g && spec.events[sel.index] ? along(eventMeters(spec.events[sel.index]!, g)) : null;
    case "rotation":
      return g && spec.rotationTargets[sel.index] ? along(rotationTargetS(spec.rotationTargets[sel.index]!, g)) : null;
    case "constraint":
    case "face": {
      const z = (sel.kind === "face" ? spec.facePointZones : spec.constraintZones)[sel.index];
      return g && z ? along((g.sAtWaypoint(z.fromWaypoint) + g.sAtWaypoint(z.toWaypoint)) / 2) : null;
    }
    case "obstacle": {
      const poly = field.obstacles[sel.index]?.polygon;
      if (!poly?.length) return null;
      const n = poly.length;
      return view.toCanvasRaw(poly.reduce((a, [x]) => a + x / n, 0), poly.reduce((a, [, y]) => a + y / n, 0));
    }
    case "point": {
      const p = namedPoints.find((q) => q.id === sel.id);
      return p ? view.toCanvas(p.x, p.y) : null;
    }
  }
}

/** The best of a ring of places round the anchor, and the corners: least path covered, then nearest. */
function place(anchor: readonly [number, number], reach: number, view: FieldView, w: number, h: number): Box {
  const { width, height } = view;
  const [ax, ay] = anchor;
  const { spec } = activePath();
  const g = geometryOf(spec);
  const path: (readonly [number, number])[] = [];
  if (g) {
    for (let i = 0; i <= 60; i++) {
      const p = g.sample((g.lengthMeters * i) / 60);
      path.push(view.toCanvas(p.xMeters, p.yMeters));
    }
  }
  const points = spec.waypoints.map((p) => view.toCanvas(p.xMeters, p.yMeters));
  const covers = (b: Box, [x, y]: readonly [number, number], pad: number) => x > b.x - pad && x < b.x + b.w + pad && y > b.y - pad && y < b.y + b.h + pad;
  const spots: [number, number][] = [
    [EDGE, EDGE],
    [EDGE, height - h - EDGE],
    [width - w - EDGE, EDGE + 48],
    [width - w - EDGE, height - h - EDGE],
  ];
  for (const f of [0.5, 0.15, 0.85]) {
    spots.push([ax + reach, ay - h * f], [ax - reach - w, ay - h * f], [ax - w * f, ay + reach], [ax - w * f, ay - reach - h]);
  }
  let best: Box = { x: EDGE, y: EDGE, w, h };
  let least = Infinity;
  for (const [x, y] of spots) {
    const b = { x: Math.max(EDGE, Math.min(width - w - EDGE, x)), y: Math.max(EDGE, Math.min(height - h - EDGE, y)), w, h };
    let cost = 0.1 * Math.hypot(Math.max(b.x - ax, 0, ax - b.x - w), Math.max(b.y - ay, 0, ay - b.y - h));
    if (covers(b, anchor, reach * 0.7)) cost += 2000;
    for (const p of path) if (covers(b, p, 10)) cost += 12;
    for (const p of points) if (covers(b, p, reach * 0.6)) cost += 60;
    // the View button's corner
    if (b.x + w > width - 120 && b.y < 56) cost += 200;
    if (cost < least) [best, least] = [b, cost];
  }
  return best;
}

export function ItemCard({ area }: { area: RefObject<HTMLDivElement | null> }) {
  const sel = useEditor((s) => s.selection);
  const tool = useEditor((s) => s.tool);
  const flowing = useStore(flow, (f) => f.kind !== null);
  const quiet = useEditor((s) => s.quiet);
  // drawing, measuring and the guided tools click the field: nothing in their way
  if (!sel || tool !== "select" || flowing || sel === quiet) return null;
  return <CardFor key={JSON.stringify(sel)} sel={sel} area={area} />;
}

function CardFor({ sel, area }: { sel: Selection; area: RefObject<HTMLDivElement | null> }) {
  const path = useActivePath();
  const view = useEditor((s) => s.view);
  const field = useEditor((s) => s.project.field);
  const points = useEditor((s) => s.project.namedPoints);
  const robot = useEditor((s) => s.project.robot);
  const dragging = useStore(ui, (s) => s.dragging);
  const card = useRef<HTMLElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, card: 0 });
  const [box, setBox] = useState<Box | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const [a, c] = [area.current, card.current];
      if (a && c) setSize({ width: a.clientWidth, height: a.clientHeight, card: c.offsetHeight });
    };
    measure();
    const o = new ResizeObserver(measure);
    o.observe(area.current!);
    o.observe(card.current!);
    return () => o.disconnect();
  }, [area]);

  // placed again when the item, the view or the room changes; not on every keystroke in the card
  useLayoutEffect(() => {
    if (size.width === 0 || dragging) return;
    const v = makeView(editor.get(), size.width, size.height);
    const at = anchorOf(sel, v);
    if (!at) return;
    const reach = sel.kind === "waypoint" || sel.kind === "rotation" ? (Math.hypot(robot.bumperLengthMeters, robot.bumperWidthMeters) / 2 + 0.25) * v.scale : 34;
    setBox(place(at, reach, v, WIDTH, Math.min(size.card, size.height - 2 * EDGE)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, view, dragging, path.id, robot]);

  const locked = sel.kind === "waypoint" && path.spec.waypoints.length <= 2;
  const title = selectionTitle(sel, { events: path.spec.events, obstacles: field.obstacles, points });
  return (
    <section
      ref={card}
      className={dragging ? "item-card aside" : "item-card"}
      style={{ width: WIDTH, left: box?.x ?? 0, top: box?.y ?? 0, visibility: box ? undefined : "hidden" }}
      aria-label={title}
      data-testid="inspector"
    >
      <header>
        <h2>{title}</h2>
        <IconButton label={locked ? "A path needs two points" : "Delete"} shortcut={locked ? undefined : "Del"} disabled={locked} onClick={() => deleteItem(sel)} testId="delete-item">
          <Trash2 size={17} />
        </IconButton>
        <IconButton label="Put the card away" onClick={() => editor.set({ quiet: sel })} testId="inspector-back">
          <X size={18} />
        </IconButton>
      </header>
      <ItemSettings sel={sel} />
    </section>
  );
}

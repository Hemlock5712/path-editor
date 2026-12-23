// Draw, the editor's page: the tools, the field with the selected item's card on it, and below them the timeline
// with the checks, the plan's numbers and Optimise path.

import { ChevronDown, CircleAlert, CircleCheck, Eye, LoaderCircle, TriangleAlert, Wrench, X } from "lucide-react";
import { useRef, useState } from "react";
import { makePathEvent } from "../../../../core/src/index.ts";
import { updateEvent } from "../../model/edits.ts";
import { round5, waypointAtS } from "../../model/positions.ts";
import { isDrawn } from "../../model/project.ts";
import type { Analysis } from "../../compute/analysis.ts";
import { deleteItem, fitView, toggleAlliance } from "../../state/actions.ts";
import { analysis, geometryOf, playback } from "../../state/analysis.ts";
import { activePath, beginGesture, endGesture, previewPath, refuseLinkedCopy, openItem, setView, type Selection } from "../../state/editor.ts";
import { fixesFor } from "../../state/fixes.ts";
import { live } from "../../state/live.ts";
import { useStore } from "../../state/store.ts";
import { ui } from "../../state/ui.ts";
import { SimResultRow, SimSwitch } from "../../sim/SimPanel.tsx";
import { simSettings } from "../../sim/state.ts";
import { Charts } from "../Charts.tsx";
import { formatNumber, IconButton, Popover, Portal, SelectField, Switch, useDismiss, usePopoverPosition } from "../controls.tsx";
import { atS } from "../draw.ts";
import { CanvasHint, FieldCanvas } from "../FieldCanvas.tsx";
import { LinkedNote, ListsPanel } from "../inspector/Lists.tsx";
import { Clearance, OptimiseButtons, OptimiseResult } from "../panels/OptimisePanel.tsx";
import { useActivePath, useAnalysis, useEditor } from "../panels/common.tsx";
import { percent, PlayButton, Stat, TimeStrip } from "../TimeStrip.tsx";
import { ItemCard } from "./ItemCard.tsx";
import { ToolRail } from "./ToolRail.tsx";

const KIND_LABELS = {
  cusp: "Cusp",
  curvature: "Bend",
  heading: "Turn",
  bumper: "Bumpers",
  event: "Event",
  footprint: "Footprint",
  position: "Placement",
  speed: "Speed",
};

/** "waypoints 2 and 3 are at the same place": the one to delete (the second, unless it's the end). */
function samePlace(failure: string): number | null {
  const m = /waypoints (\d+) and (\d+) are at the same place/.exec(failure);
  if (!m) return null;
  const n = activePath().spec.waypoints.length;
  const second = Number(m[2]);
  return second === n - 1 ? Number(m[1]) : second;
}

function ChecksBadge() {
  const a = useAnalysis();
  const spec = useActivePath().spec;
  // only this version of the path's failure: an old one would flash while the new plan is worked out
  const failure = useStore(analysis, (s) => (s.spec === spec && s.result && !s.result.ok ? s.result.error : null));
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const style = usePopoverPosition(button, open, 380);
  useDismiss(open, () => setOpen(false), button, pop);
  const drawn = isDrawn(spec);
  const planning = drawn && !failure && !a;
  const checks = a?.checks ?? [];
  const errors = checks.filter((c) => c.severity === "error").length;
  const issues = checks.filter((c) => c.severity !== "info").length;
  const notes = checks.length - issues;
  const level = planning ? "pending" : drawn && (failure || errors > 0) ? "error" : drawn && issues > 0 ? "warning" : "ok";
  const Icon = level === "pending" ? LoaderCircle : level === "error" ? CircleAlert : level === "warning" ? TriangleAlert : CircleCheck;
  const text = !drawn
    ? "No path yet"
    : planning
      ? "Planning…"
      : failure
      ? "Can't plan"
      : issues > 0
        ? `${issues} ${issues === 1 ? "problem" : "problems"}`
        : notes > 0
          ? `No problems (${notes} ${notes === 1 ? "note" : "notes"})`
          : "No problems";
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`check-badge ${level}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
        data-testid="checks-badge"
        data-tip="Checks on this path"
      >
        <Icon size={17} />
        {text}
      </button>
      {open && (
        <Portal>
          <div ref={pop} className="popover checks-popover" style={style} role="dialog" aria-label="Checks">
            {!drawn && <p className="hint">Draw (W): click the field to place the start, then the end.</p>}
            {drawn && failure && (
              <>
                <p className="check error" role="alert">
                  The path can't be planned: {failure}
                </p>
                {samePlace(failure) && (
                  <span className="fixes">
                    <button
                      type="button"
                      className="btn small"
                      data-testid="fix-same-place"
                      onClick={() => {
                        setOpen(false);
                        deleteItem({ kind: "waypoint", index: samePlace(failure)! });
                      }}
                    >
                      <Wrench size={12} />
                      Delete waypoint {samePlace(failure)}
                    </button>
                  </span>
                )}
              </>
            )}
            {a && issues === 0 && <p className="hint">No problems found: the plan keeps to the robot's limits and clear of obstacles.</p>}
            <ul className="checks" aria-label="Checks" data-testid="checks">
              {checks.map((c, i) => (
                <li key={i}>
                  <button
                    type="button"
                    className={`check ${c.severity}`}
                    onClick={() => a && playback.set({ t: atS(a.stations, a.stations.t, c.sFrom), playing: false })}
                  >
                    <span className="check-kind">{KIND_LABELS[c.kind]}</span> {c.message}
                  </button>
                  <span className="fixes">
                    {fixesFor(c).map((f, j) => (
                      <button
                        key={j}
                        type="button"
                        className="btn small"
                        data-tip={f.tip}
                        data-testid={`fix-${i}-${j}`}
                        onClick={() => {
                          setOpen(false);
                          f.run();
                        }}
                      >
                        <Wrench size={12} />
                        {f.label}
                      </button>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
            {errors > 0 && (
              <p className="hint">{errors === 1 ? "1 error" : `${errors} errors`}: the robot would run this path, but it won't do what the plan shows.</p>
            )}
          </div>
        </Portal>
      )}
    </>
  );
}

const SPACINGS = [
  { value: 0, label: "Waypoints only" },
  { value: 0.5, label: "Every 0.5 m" },
  { value: 1, label: "Every 1 m" },
  { value: 2, label: "Every 2 m" },
];

/** How the field is shown: one button, everything about looking (nothing here changes the path). */
function ViewMenu() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const view = useEditor((s) => s.view);
  const u = useStore(ui, (s) => s);
  const connected = useStore(live, (s) => s.status === "connected");
  const red = view.alliance === "red";
  return (
    <>
      <button ref={button} type="button" className={red ? "btn view-btn red" : "btn view-btn"} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="view-menu">
        <Eye size={17} />
        {red ? "Red view" : "View"}
        <ChevronDown size={15} />
      </button>
      <Popover anchor={button} open={open} close={() => setOpen(false)} width={280} label="View" alignRight className="view-menu">
        <Switch label="Red alliance's view" title="The paths as they run for red|A" checked={red} onChange={toggleAlliance} testId="alliance" />
        <Switch label="Field photo" checked={u.fieldPhoto} onChange={(fieldPhoto) => ui.set({ fieldPhoto })} testId="field-photo" />
        <Switch label="Snap to a 25 cm grid" checked={view.gridSnap} onChange={(gridSnap) => setView({ gridSnap })} testId="grid-snap" />
        <SimSwitch />
        {connected && <Switch label="Live robot" checked={u.liveOverlay} onChange={(liveOverlay) => ui.set({ liveOverlay })} testId="live-overlay" />}
        <SelectField
          label="Robot outlines"
          value={String(view.footprintSpacing)}
          options={SPACINGS.map((o) => ({ value: String(o.value), label: o.label }))}
          onChange={(v) => setView({ footprintSpacing: Number(v) })}
          testId="footprints"
        />
        <div className="menu-sep" role="separator" />
        <Switch label="Lists of everything" title="Every point, event and zone as rows, beside the field" checked={u.listsOpen} onChange={(listsOpen) => ui.set({ listsOpen })} testId="lists-toggle" />
        <Switch label="Charts" checked={u.chartsOpen} onChange={(chartsOpen) => ui.set({ chartsOpen })} testId="charts-toggle" />
        <button type="button" className="btn" onClick={fitView} data-tip="Show the whole field again|F" data-testid="fit">
          Fit the field ({Math.round(view.zoom * 100)} %)
        </button>
      </Popover>
    </>
  );
}

// ------------------------------------------------------------------------------ the timeline's marks

/** When the plan is s metres along. */
const timeAt = (a: Analysis, s: number) => atS(a.stations, a.stations.t, s);

/** How far along the plan is at time t. */
function metersAt(a: Analysis, t: number): number {
  const { t: times, s } = a.stations;
  let hi = 1;
  while (hi < times.length - 1 && times[hi]! < t) hi++;
  const f = (t - times[hi - 1]!) / (times[hi]! - times[hi - 1]! || 1);
  return s[hi - 1]! + Math.max(0, Math.min(1, f)) * (s[hi]! - s[hi - 1]!);
}

const same = (sel: Selection | null, kind: Selection["kind"], index: number) => sel !== null && sel.kind === kind && "index" in sel && sel.index === index;

function EventMark({ a, index, end }: { a: Analysis; index: number; end: number }) {
  const path = useActivePath();
  const selected = useEditor((s) => same(s.selection, "event", index));
  const played = useStore(playback, (p) => p.t);
  /** The plan as it was at the press: it is worked out again while the event moves. */
  const drag = useRef<{ a: Analysis; left: number; width: number; from: number; moved: boolean } | null>(null);
  const event = path.spec.events[index]!;
  const t = a.events.find((e) => e.index === index)?.t;
  if (t === undefined || !Number.isFinite(t)) return null;
  const move = (clientX: number) => {
    const d = drag.current!;
    const g = geometryOf(activePath().spec);
    if (!g) return;
    const s = metersAt(d.a, Math.max(0, Math.min(1, (clientX - d.left) / d.width)) * end);
    previewPath((p) => {
      const e = p.spec.events[index]!;
      return updateEvent(p, index, Number.isNaN(e.waypoint) ? makePathEvent(e.name, Number.NaN, round5(s), e.footprint) : makePathEvent(e.name, round5(waypointAtS(g, s)), Number.NaN, e.footprint));
    });
  };
  const finish = () => {
    if (drag.current?.moved) endGesture("Move event");
    drag.current = null;
  };
  return (
    <button
      type="button"
      className={["mark-event", selected && "selected", played >= t && played > 0 && "fired", t > end * 0.85 && "before"].filter(Boolean).join(" ")}
      style={{ left: percent(t, end) }}
      aria-label={`Event ${event.name}, ${t.toFixed(2)} s`}
      data-tip={`${event.name}, ${t.toFixed(2)} s: drag to move it, click to edit it`}
      data-testid={`mark-event-${index}`}
      onClick={() => openItem({ kind: "event", index })}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        const r = e.currentTarget.parentElement!.getBoundingClientRect();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { a, left: r.left, width: r.width, from: e.clientX, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        if (!d.moved) {
          if (Math.abs(e.clientX - d.from) < 4) return;
          if (refuseLinkedCopy()) {
            drag.current = null;
            return;
          }
          beginGesture();
          d.moved = true;
        }
        move(e.clientX);
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
    >
      <span>{event.name}</span>
    </button>
  );
}

function Marks({ a, end }: { a: Analysis; end: number }) {
  const path = useActivePath();
  const selection = useEditor((s) => s.selection);
  const g = geometryOf(path.spec);
  if (!g) return null;
  const zone = (kind: "constraint" | "face", z: { fromWaypoint: number; toWaypoint: number }, i: number, name: string) => {
    const [from, to] = [z.fromWaypoint, z.toWaypoint].map((w) => timeAt(a, g.sAtWaypoint(w))) as [number, number];
    return (
      <button
        key={`${kind}${i}`}
        type="button"
        className={same(selection, kind, i) ? `mark-zone ${kind} selected` : `mark-zone ${kind}`}
        style={{ left: percent(from, end), width: percent(to - from, end) }}
        aria-label={`${name} ${i + 1}, ${from.toFixed(2)} to ${to.toFixed(2)} s`}
        data-tip={`${name} ${i + 1}: click to edit it`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => openItem({ kind, index: i })}
      />
    );
  };
  return (
    <>
      {path.spec.constraintZones.map((z, i) => zone("constraint", z, i, "Slow zone"))}
      {path.spec.facePointZones.map((z, i) => zone("face", z, i, "Aim at"))}
      {a.checks
        .filter((c) => c.severity !== "info")
        .map((c, i) => (
          <span key={i} className={`mark-problem ${c.severity}`} style={{ left: percent(timeAt(a, c.sFrom), end), width: `max(4px, ${percent(timeAt(a, c.sTo) - timeAt(a, c.sFrom), end)})` }} data-tip={c.message} />
        ))}
      {path.spec.events.map((_, i) => (
        <EventMark key={i} a={a} index={i} end={end} />
      ))}
      {path.spec.waypoints.map((_, i) => {
        const t = timeAt(a, a.waypointS[i] ?? Number.NaN);
        if (!Number.isFinite(t)) return null;
        return (
          <button
            key={i}
            type="button"
            className={same(selection, "waypoint", i) ? "mark-point selected" : "mark-point"}
            style={{ left: percent(t, end) }}
            aria-label={`Point ${i}, ${t.toFixed(2)} s`}
            data-tip={`Point ${i}: click to edit it`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => openItem({ kind: "waypoint", index: i })}
          />
        );
      })}
    </>
  );
}

const NOTHING = new Float64Array(0);

/** The plan's headline numbers, or why there are none. */
function PathStats({ a }: { a: Analysis | null }) {
  const spec = useActivePath().spec;
  // a plan that failed says so (the checks say why), rather than "planning…" for ever
  const failed = useStore(analysis, (st) => isDrawn(spec) && st.spec === spec && st.result !== null && !st.result.ok);
  const note = !isDrawn(spec) ? "no path yet" : failed ? "can't plan: see the problem" : a ? null : "planning…";
  return (
    <div className="stats-row" data-testid="path-stats">
      {note || !a ? (
        <span className={failed ? "field-error" : "hint"}>{note}</span>
      ) : (
        <>
          <Stat value={a.totalTimeSeconds.toFixed(2)} unit="s" label={`over ${formatNumber(a.lengthMeters, 1)} m`} />
          <Stat value={Math.max(...a.stations.v).toFixed(1)} unit="m/s" label="top speed" />
        </>
      )}
    </div>
  );
}

function BottomBar() {
  const a = useAnalysis();
  const spec = useActivePath().spec;
  const drawn = isDrawn(spec);
  const simOn = useStore(simSettings, (s) => s.enabled) && drawn;
  const end = a && drawn ? a.totalTimeSeconds : 0;
  return (
    <footer className="bottom-bar" aria-label="Timeline">
      <PlayButton disabled={end === 0} testId="play" end={end} />
      <div className="bottom-main">
        <TimeStrip times={end ? a!.stations.t : NOTHING} speeds={end ? a!.stations.v : NOTHING} end={end || 1} label="Playback time" testId="scrub">
          {end > 0 && <Marks a={a!} end={end} />}
        </TimeStrip>
        <div className="bottom-foot">
          {drawn && <ChecksBadge />}
          {drawn && <Clearance />}
          {simOn ? <SimResultRow /> : <CanvasHint />}
        </div>
      </div>
      <div className="bottom-side">
        <PathStats a={drawn ? a : null} />
        <OptimiseButtons />
      </div>
    </footer>
  );
}

/** The plan's charts under the field, while they are on (View). */
function ChartsDrawer() {
  const open = useStore(ui, (s) => s.chartsOpen);
  if (!open) return null;
  return (
    <section className="drawer" aria-label="Charts">
      <IconButton label="Close the charts" className="drawer-close" onClick={() => ui.set({ chartsOpen: false })}>
        <X size={16} />
      </IconButton>
      <Charts />
    </section>
  );
}

export function EditorPage() {
  const lists = useStore(ui, (s) => s.listsOpen);
  const red = useEditor((s) => s.view.alliance === "red");
  const area = useRef<HTMLDivElement>(null);
  return (
    <div className="stage">
      <div className="stage-top">
        <ToolRail />
        <section className="canvas-area" ref={area} aria-label="Field">
          <FieldCanvas />
          <div className="stage-view">
            <ViewMenu />
          </div>
          {/* at the other alliance's end, clear of this one's path */}
          <div className={red ? "stage-notes red" : "stage-notes"}>
            <LinkedNote />
            <OptimiseResult />
          </div>
          <ItemCard area={area} />
        </section>
        {lists && <ListsPanel />}
      </div>
      <ChartsDrawer />
      <BottomBar />
    </div>
  );
}

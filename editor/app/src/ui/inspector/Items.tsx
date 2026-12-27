// The settings of one selected item, for its card on the field: a waypoint, a heading along the path, an event, a
// zone, an obstacle or a named point.

import { useMemo } from "react";
import { ChevronDown, Link2, MapPin, Navigation, Plus } from "lucide-react";
import { unlinkPoint } from "../../model/mirror.ts";
import { splitZone } from "../../state/fixes.ts";
import { faceNext, faceTargets, faceToward } from "../../state/helpers.ts";
import { BUMPERS, DEFAULT_BLEND_METERS, makeConstraintZone, makeFacePointZone, makePathEvent, makeRotationTarget } from "../../../../core/src/index.ts";
import {
  addWaypointAfter,
  moveWaypoint,
  setHeading,
  setPinned,
  setTangent,
  updateConstraintZone,
  updateEvent,
  updateFacePointZone,
  updateRotationTarget,
} from "../../model/edits.ts";
import { addNamedPoint, linkCount, linkToPoint, moveNamedPoint, renameNamedPoint, setPointHeading, uniquePointName } from "../../model/namedPoints.ts";
import { eventNames } from "../../model/project.ts";
import { round5, round5Radians } from "../../model/positions.ts";
import { newPath } from "../../state/actions.ts";
import { geometryOf, playback } from "../../state/analysis.ts";
import { editPath, editProject, select, type Selection } from "../../state/editor.ts";
import { Button, formatNumber, IconButton, NumberField, Segmented, SelectField, Switch, TextField } from "../controls.tsx";
import { NameField } from "../NameField.tsx";
import { useStore } from "../../state/store.ts";
import { ui } from "../../state/ui.ts";
import { waypointPose } from "../draw.ts";
import { DEGREES, PositionField, toDegrees, useActivePath, useAnalysis, useEditor, usePlaces } from "../panels/common.tsx";


export function WaypointInspector({ index }: { index: number }) {
  const path = useActivePath();
  const points = useEditor((s) => s.project.namedPoints);
  const places = usePlaces();
  const more = useStore(ui, (s) => s.cardMore);
  const analysisResult = useAnalysis();
  const w = path.spec.waypoints[index];
  if (!w) return null;
  const n = path.spec.waypoints.length;
  const link = path.links[index];
  const isEnd = index === 0 || index === n - 1;
  const passThrough = Number.isNaN(w.headingRadians);
  const projectNow = useEditor((s) => s.project);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const targets = useMemo(() => faceTargets(), [projectNow]);
  /** The plan's heading here, in 15° steps: where a newly set heading starts. */
  const plannedHeading = () => {
    const h = waypointPose({ active: path, analysis: analysisResult }, index).heading;
    return round5Radians(Math.round(h / (Math.PI / 12)) * (Math.PI / 12));
  };
  // a linked waypoint follows its point, so moving it moves the point (and every waypoint on it)
  const moveTo = (x: number, y: number) =>
    link ? editProject("Move point", (p) => moveNamedPoint(p, link, x, y)) : editPath("Move waypoint", (p) => moveWaypoint(p, index, x, y));
  // the keyboard's double-click: halfway to the next waypoint, or 1 m on past the end
  const insertAfter = () => {
    const g = geometryOf(path.spec);
    let at: [number, number];
    if (g && index < n - 1) {
      const mid = g.sample(g.sAtWaypoint(index + 0.5));
      at = [mid.xMeters, mid.yMeters];
    } else {
      const end = g?.sample(g.lengthMeters);
      const h = Number.isNaN(w.headingRadians) ? 0 : w.headingRadians;
      const [dx, dy] = end ? [end.tangentX, end.tangentY] : [Math.cos(h), Math.sin(h)];
      at = [w.xMeters + dx, w.yMeters + dy];
    }
    editPath("Add waypoint", (p) => addWaypointAfter(p, index, round5(at[0]), round5(at[1])), { kind: "waypoint", index: index + 1 });
  };
  return (
    <div className="inspector-body" role="group" aria-label={`Waypoint ${index}`}>
      <div className="grid3">
        <NumberField label="Across" unit="m" value={w.xMeters} from={places.x} title="x: from the middle of the field towards the blue wall" onCommit={(v) => moveTo(round5(v), w.yMeters)} />
        <NumberField label="Up" unit="m" value={w.yMeters} from={places.y} title="y: from the middle of the field, up the screen in the blue view" onCommit={(v) => moveTo(w.xMeters, round5(v))} />
        <NumberField
          label="Facing"
          unit="°"
          value={toDegrees(w.headingRadians)}
          blank={isEnd ? "" : "free"}
          blankValue={isEnd ? undefined : Number.NaN}
          step={15}
          testId="waypoint-heading"
          from={places.heading}
          title="Where the robot faces here, whichever way it drives. Blank: it just drives through"
          onCommit={(v) => editPath("Set heading", (p) => setHeading(p, index, Number.isNaN(v) ? v : round5Radians(v * DEGREES)))}
        />
      </div>
      <div>
        <span className="field-label">The robot here</span>
        <Segmented
          label="The robot here"
          value={passThrough ? "through" : "faces"}
          options={[
            { value: "through", label: "Drives through", disabled: isEnd, testId: "waypoint-pass-through", tip: isEnd ? "The first and last points always face a set way" : "No set facing: it blends between the points that have one" },
            { value: "faces", label: "Turns to face", tip: "It faces the set way as it gets here" },
          ]}
          onChange={(v) => {
            if ((v === "through") !== passThrough) editPath(v === "through" ? "Pass through" : "Set heading", (p) => setHeading(p, index, v === "through" ? Number.NaN : plannedHeading()));
          }}
        />
      </div>
      <button type="button" className="fold" aria-expanded={more} onClick={() => ui.set({ cardMore: !more })} data-testid="card-more">
        Lock, name or shape this point
        <ChevronDown size={16} />
      </button>
      {more && (
        <>
          <div className="row">
            <Button onClick={() => faceNext(index)} title="Turn it towards the next point (at the end: the way it arrives)" testId="face-next">
              <Navigation size={15} />
              Face next
            </Button>
            <Button onClick={insertAfter} label={`Add a waypoint after waypoint ${index}`} title="Add a point after this one" testId="add-after">
              <Plus size={15} />
              Add after
            </Button>
          </div>
          <SelectField
            label="Face target"
            value=""
            options={[{ value: "", label: "Face…" }, ...targets.map((t, i) => ({ value: String(i), label: t.name }))]}
            onChange={(v) => {
              const t = targets[Number(v)];
              if (t) faceToward(index, t.x, t.y, `Face ${t.name}`);
            }}
            testId="face-target"
          />
          <div className="position">
            <SelectField
              label="Named point"
              value={link ?? ""}
              options={[{ value: "", label: "none" }, ...points.map((p) => ({ value: p.id, label: p.name }))]}
              onChange={(id) => editProject("Link waypoint", (p) => linkToPoint(p, path.id, index, id || null))}
            />
            {!link && (
              <IconButton
                label={`New point at waypoint ${index}`}
                onClick={() => {
                  let id = "";
                  editProject("Add point", (pr) => {
                    const [withPoint, point] = addNamedPoint(pr, uniquePointName(pr), w.xMeters, w.yMeters);
                    id = point.id;
                    return linkToPoint(withPoint, path.id, index, point.id);
                  });
                  if (id) select({ kind: "point", id });
                }}
              >
                <MapPin size={16} />
              </IconButton>
            )}
          </div>
          <Switch
            label="Locked"
            title="Optimise path never moves it"
            checked={path.pinned[index] === true}
            testId="waypoint-lock"
            onChange={(on) => editPath(on ? "Lock" : "Unlock", (p) => setPinned(p, index, on))}
          />
          <div className="grid2">
            <NumberField
              label="Travel direction"
              unit="°"
              value={toDegrees(w.tangentRadians)}
              blank="auto"
              blankValue={Number.NaN}
              title="Direction of travel through this waypoint; blank = automatic. Optimise keeps one you set"
              onCommit={(v) => editPath("Change tangent", (p) => setTangent(p, index, Number.isNaN(v) ? v : round5Radians(v * DEGREES), w.tangentScale, true))}
            />
            <NumberField
              label="Tangent scale"
              value={w.tangentScale}
              min={0.01}
              title="Above 1 holds the direction longer"
              onCommit={(v) => editPath("Change tangent", (p) => setTangent(p, index, w.tangentRadians, v, true))}
            />
            <Button
              className="span2"
              variant="ghost"
              disabled={Number.isNaN(w.tangentRadians) && w.tangentScale === 1}
              onClick={() => editPath("Automatic tangent", (p) => setTangent(p, index, Number.NaN, 1))}
            >
              Reset to auto
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

export function RotationInspector({ index }: { index: number }) {
  const path = useActivePath();
  const t = path.spec.rotationTargets[index];
  if (!t) return null;
  return (
    <div className="inspector-body" role="group" aria-label={`Heading ${index + 1}`}>
      <p className="hint">The robot turns to this heading by here, blending from the one before.</p>
      <PositionField
        label="At"
        waypoint={t.waypoint}
        meters={t.meters}
        onCommit={(w, m) => editPath("Move rotation target", (p) => updateRotationTarget(p, index, makeRotationTarget(w, m, t.headingRadians)))}
      />
      <NumberField
        label="Heading"
        unit="°"
        step={15}
        value={toDegrees(t.headingRadians)}
        onCommit={(v) => editPath("Turn rotation target", (p) => updateRotationTarget(p, index, makeRotationTarget(t.waypoint, t.meters, round5Radians(v * DEGREES))))}
      />
    </div>
  );
}

/** "" in a footprint select: the event leaves the outline as it is. */
const NO_CHANGE = "";

/**
 * Picks one of the robot's footprints (Settings, Robot): the bumpers, each named one, and (for an event) no
 * change. A name the robot no longer has stays listed, marked missing, so the select still shows it.
 */
export function FootprintSelect({
  label,
  value,
  noChange,
  onChange,
  testId,
}: {
  label: string;
  value: string;
  noChange?: boolean;
  onChange: (name: string) => void;
  testId?: string;
}) {
  const footprints = useEditor((s) => s.project.robot.footprints);
  const options = [
    ...(noChange ? [{ value: NO_CHANGE, label: "No change" }] : []),
    { value: BUMPERS, label: noChange ? "Bumpers (all mechanisms in)" : "Bumpers" },
    ...footprints.map((f) => ({ value: f.name, label: f.name })),
  ];
  if (!options.some((o) => o.value === value)) options.push({ value, label: `${value} (missing)` });
  return <SelectField label={label} value={value} options={options} onChange={onChange} testId={testId} />;
}

export function EventInspector({ index }: { index: number }) {
  const path = useActivePath();
  const project = useEditor((s) => s.project);
  const a = useAnalysis();
  const e = path.spec.events[index];
  if (!e) return null;
  const placed = a?.events[index];
  const elsewhere = eventNames({ ...project, paths: project.paths.map((p) => (p.id === path.id ? { ...p, spec: { ...p.spec, events: p.spec.events.filter((_, i) => i !== index) } } : p)) });
  return (
    <div className="inspector-body" role="group" aria-label={`Event ${e.name}`} data-testid={`event-${index}`}>
      <NameField
        label="Name"
        value={e.name}
        names={elsewhere}
        testId={`event-name-${index}`}
        autoFocus={e.name === "event"}
        onCommit={(name) => editPath("Rename event", (p) => updateEvent(p, index, makePathEvent(name, e.waypoint, e.meters, e.footprint)))}
      />
      <PositionField
        label="At"
        waypoint={e.waypoint}
        meters={e.meters}
        testId={`event-at-${index}`}
        onCommit={(w, m) => editPath("Move event", (p) => updateEvent(p, index, makePathEvent(e.name, w, m, e.footprint)))}
      />
      {(project.robot.footprints.length > 0 || e.footprint !== undefined) && (
        <FootprintSelect
          label="Robot outline from here"
          value={e.footprint ?? NO_CHANGE}
          noChange
          testId={`event-footprint-${index}`}
          onChange={(f) =>
            editPath("Event footprint", (p) => updateEvent(p, index, makePathEvent(e.name, e.waypoint, e.meters, f === NO_CHANGE ? undefined : f)))
          }
        />
      )}
      {placed && (
        <p className="stats">
          {formatNumber(placed.s, 2)} m along, fires at{" "}
          <button type="button" className="link" onClick={() => playback.set({ t: placed.t, playing: false })}>
            {formatNumber(placed.t, 2)} s
          </button>
        </p>
      )}
      <p className="hint">
        Robot code binds each name once with <code>myelin.on</code>.
        {e.footprint !== undefined && " The path is checked with this outline from here until another event changes it."}
      </p>
    </div>
  );
}

export function FaceZoneInspector({ index }: { index: number }) {
  const path = useActivePath();
  const z = path.spec.facePointZones[index];
  if (!z) return null;
  const update = (label: string, changes: Partial<typeof z>) =>
    editPath(label, (p) => {
      const n = { ...z, ...changes };
      return updateFacePointZone(p, index, makeFacePointZone(n.fromWaypoint, n.toWaypoint, n.point, n.blendMeters));
    });
  return (
    <div className="inspector-body" role="group" aria-label={`Face-point zone ${index + 1}`}>
      <p className="hint">Between two waypoint positions the robot faces a field point, easing in and out over the blend.</p>
      <div className="grid2">
        <NumberField label="From" unit="wp" value={z.fromWaypoint} onCommit={(v) => update("Change zone", { fromWaypoint: v })} />
        <NumberField label="To" unit="wp" value={z.toWaypoint} onCommit={(v) => update("Change zone", { toWaypoint: v })} />
        <NumberField label="Point x" unit="m" value={z.point.x} onCommit={(v) => update("Move face point", { point: { x: v, y: z.point.y } })} />
        <NumberField label="Point y" unit="m" value={z.point.y} onCommit={(v) => update("Move face point", { point: { x: z.point.x, y: v } })} />
        <NumberField
          label="Blend"
          unit="m"
          value={z.blendMeters}
          min={0}
          title="Distance to ease in and out; short blends make fast turns that slow the plan"
          onCommit={(v) => update("Change blend", { blendMeters: v })}
        />
      </div>
      <Button onClick={() => splitZone("face", index)} label={`Split face-point zone ${index + 1} at its middle`}>
        Split at the middle
      </Button>
    </div>
  );
}

export function ConstraintZoneInspector({ index }: { index: number }) {
  const path = useActivePath();
  const z = path.spec.constraintZones[index];
  if (!z) return null;
  const update = (changes: Partial<typeof z>) =>
    editPath("Change constraint zone", (p) => {
      const n = { ...z, ...changes };
      return updateConstraintZone(p, index, makeConstraintZone(n.fromWaypoint, n.toWaypoint, n.maxMetersPerSecond, n.maxMetersPerSecondSquared));
    });
  return (
    <div className="inspector-body" role="group" aria-label={`Constraint zone ${index + 1}`}>
      <div className="grid2">
        <NumberField label="From" unit="wp" value={z.fromWaypoint} onCommit={(v) => update({ fromWaypoint: v })} />
        <NumberField label="To" unit="wp" value={z.toWaypoint} onCommit={(v) => update({ toWaypoint: v })} />
        <NumberField label="Top speed" unit="m/s" blank="none" blankValue={Infinity} min={0.01} value={z.maxMetersPerSecond} onCommit={(v) => update({ maxMetersPerSecond: v })} />
        <NumberField
          label="Max accel"
          unit="m/s²"
          blank="none"
          blankValue={Infinity}
          min={0.01}
          value={z.maxMetersPerSecondSquared}
          onCommit={(v) => update({ maxMetersPerSecondSquared: v })}
        />
      </div>
      <p className="hint">Waypoint positions run 0 to {path.spec.waypoints.length - 1}.</p>
      <Button onClick={() => splitZone("constraint", index)} label={`Split constraint zone ${index + 1} at its middle`}>
        Split at the middle
      </Button>
    </div>
  );
}

export function ObstacleInspector({ index }: { index: number }) {
  const o = useEditor((s) => s.project.field.obstacles[index]);
  if (!o) return null;
  return (
    <div className="inspector-body" role="group" aria-label={`Obstacle ${o.name}`}>
      <TextField
        label="Name"
        value={o.name}
        onCommit={(name) =>
          editProject("Rename obstacle", (p) => ({ ...p, field: { ...p.field, obstacles: p.field.obstacles.map((x, i) => (i === index ? { ...x, name } : x)) } }))
        }
      />
      <p className="stats">{o.polygon.length} corners. Drag them on the field; it is used as its convex hull.</p>
    </div>
  );
}

export function PointInspector({ id }: { id: string }) {
  const project = useEditor((s) => s.project);
  const places = usePlaces(id);
  const p = project.namedPoints.find((q) => q.id === id);
  if (!p) return null;
  const n = linkCount(project, p.id);
  const twin = p.twin ? project.namedPoints.find((q) => q.id === p.twin!.id) : undefined;
  return (
    <div className="inspector-body" role="group" aria-label={`Point ${p.name}`}>
      <TextField
        label="Name"
        value={p.name}
        validate={(v) => (project.namedPoints.some((q) => q.id !== p.id && q.name === v) ? "Another point has that name" : null)}
        onCommit={(name) => editProject("Rename point", (pr) => renameNamedPoint(pr, p.id, name))}
      />
      <div className="grid2">
        <NumberField label="x" unit="m" value={p.x} from={places.x} onCommit={(v) => editProject("Move point", (pr) => moveNamedPoint(pr, p.id, v, p.y))} />
        <NumberField label="y" unit="m" value={p.y} from={places.y} onCommit={(v) => editProject("Move point", (pr) => moveNamedPoint(pr, p.id, p.x, v))} />
        <NumberField
          label="Heading"
          unit="°"
          step={15}
          blank="none"
          blankValue={Number.NaN}
          value={toDegrees(p.heading ?? Number.NaN)}
          from={places.heading}
          title="The heading a robot has here (a path started here starts facing it). Blank: none"
          onCommit={(v) => editProject("Point heading", (pr) => setPointHeading(pr, p.id, Number.isNaN(v) ? v : round5Radians(v * DEGREES)))}
        />
      </div>
      {twin && (
        <p className="link-badge" data-testid="point-twin">
          <Link2 size={11} />
          Twin of {twin.name} ({p.twin!.transform === "flip" ? "flipped" : "mirrored"}): moving either moves both.
          <button type="button" className="link" onClick={() => editProject("Unlink twin", (pr) => unlinkPoint(pr, p.id))} data-testid="unlink-twin">
            Unlink
          </button>
        </p>
      )}
      <p className="stats">{n === 0 ? "No waypoints linked" : n === 1 ? "1 waypoint linked" : `${n} waypoints linked`}. Moving it moves every one, in every path.</p>
      <Button onClick={() => newPath({ x: p.x, y: p.y, heading: Number.isNaN(p.heading ?? Number.NaN) ? 0 : p.heading!, pointId: p.id })} label={`Start a new path at ${p.name}`}>
        Start a path here
      </Button>
    </div>
  );
}

/** The inspector title for a selection. */
export function selectionTitle(sel: Selection, names: { events: readonly { name: string }[]; obstacles: readonly { name: string }[]; points: readonly { id: string; name: string }[] }): string {
  switch (sel.kind) {
    case "waypoint":
      return `Point ${sel.index}`;
    case "rotation":
      return `Heading ${sel.index + 1}`;
    case "event":
      return `Event: ${names.events[sel.index]?.name ?? ""}`;
    case "face":
      return `Aim at ${sel.index + 1}`;
    case "constraint":
      return `Slow zone ${sel.index + 1}`;
    case "obstacle":
      return `Obstacle: ${names.obstacles[sel.index]?.name ?? ""}`;
    case "point":
      return `Named point: ${names.points.find((p) => p.id === sel.id)?.name ?? ""}`;
  }
}

export const NEW_FACE_ZONE = (last: number) => makeFacePointZone(Math.max(0, last - 1), last, { x: 0, y: 0 }, Math.max(1.0, DEFAULT_BLEND_METERS));

/** The selected item's own settings. */
export function ItemSettings({ sel }: { sel: Selection }) {
  switch (sel.kind) {
    case "waypoint":
      return <WaypointInspector index={sel.index} />;
    case "rotation":
      return <RotationInspector index={sel.index} />;
    case "event":
      return <EventInspector index={sel.index} />;
    case "face":
      return <FaceZoneInspector index={sel.index} />;
    case "constraint":
      return <ConstraintZoneInspector index={sel.index} />;
    case "obstacle":
      return <ObstacleInspector index={sel.index} />;
    case "point":
      return <PointInspector id={sel.id} />;
  }
}

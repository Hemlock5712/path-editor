// The lists panel: every waypoint, turn, event, zone and named point as rows (click one to open its card on the
// field), and the optimiser's and the sim's settings.

import { ChevronLeft, ChevronRight, Flag, Gauge, Link2, Lock, MapPin, Plus, RotateCw, Spline, Trash2, WandSparkles } from "lucide-react";
import { deleteItem, unlinkActivePath } from "../../state/actions.ts";
import { TRANSFORM_LABELS } from "../../model/mirror.ts";
import { hasFieldPoints, withFieldPoints } from "../../model/fieldPoints.ts";
import { editProject, openItem } from "../../state/editor.ts";
import { useStore } from "../../state/store.ts";
import { INSPECTOR_TABS, ui, type InspectorTab } from "../../state/ui.ts";
import { startFlow } from "../../state/flow.ts";
import { Button, Card, formatNumber, IconButton } from "../controls.tsx";
import { OptimiserSettings } from "../panels/OptimisePanel.tsx";
import { toDegrees, useActivePath, useEditor } from "../panels/common.tsx";
import { SimCard } from "../../sim/SimPanel.tsx";

function WaypointsCard() {
  const path = useActivePath();
  const points = useEditor((s) => s.project.namedPoints);
  const n = path.spec.waypoints.length;
  return (
    <Card title="Waypoints" count={n}>
      <ol className="item-list" aria-label="Waypoints">
        {path.spec.waypoints.map((w, i) => {
          const set = !Number.isNaN(w.headingRadians);
          return (
            <li key={i}>
              <button type="button" className="item" onClick={() => openItem({ kind: "waypoint", index: i })}>
                <span className="idx">{i}</span>
                <span className="main">
                  ({formatNumber(w.xMeters, 2)}, {formatNumber(w.yMeters, 2)})
                </span>
                {path.pinned[i] && <Lock size={12} aria-label="locked" />}
                {path.links[i] && <span className="tag accent">{points.find((q) => q.id === path.links[i])?.name}</span>}
                <span className={set ? "heading-tag set" : "heading-tag"}>{set ? `${formatNumber(toDegrees(w.headingRadians), 1)}°` : "pass"}</span>
              </button>
              <RowDelete label={`Delete waypoint ${i}`} onClick={() => deleteItem({ kind: "waypoint", index: i })} />
            </li>
          );
        })}
      </ol>
      <p className="hint" data-testid="add-waypoint-hint">
        {n === 0
          ? "Draw (W): click the field to place the start, then the end."
          : n === 1
            ? "Draw (W): click the field to place the end."
            : "Draw (W): click the field to add a point after the selected one, or at the end."}
      </p>
    </Card>
  );
}

function RotationCard() {
  const path = useActivePath();
  const spec = path.spec;
  return (
    <Card title="Rotation targets" count={spec.rotationTargets.length}>
      <ul className="item-list" aria-label="Rotation targets">
        {spec.rotationTargets.map((t, i) => (
          <li key={i}>
            <button type="button" className="item" onClick={() => openItem({ kind: "rotation", index: i })}>
              <span className="idx">{i + 1}</span>
              <span className="main">{Number.isNaN(t.waypoint) ? `${formatNumber(t.meters, 2)} m` : `waypoint ${formatNumber(t.waypoint, 2)}`}</span>
              <span className="heading-tag set">{formatNumber(toDegrees(t.headingRadians), 1)}°</span>
            </button>
            <RowDelete label={`Delete heading ${i + 1}`} onClick={() => deleteItem({ kind: "rotation", index: i })} />
          </li>
        ))}
      </ul>
      <Button onClick={() => startFlow("rotation")} label="Add a heading along the path" title="Click the path, then turn the robot there|R" testId="add-rotation">
        <Plus size={14} />
        Heading
      </Button>
      <p className="hint">Waypoints carry their own headings; these turn the robot partway along.</p>
    </Card>
  );
}

function EventsCard() {
  const events = useActivePath().spec.events;
  return (
    <Card title="Event markers" count={events.length}>
      <ul className="item-list" aria-label="Event markers">
        {events.map((e, i) => (
          <li key={i}>
            <button type="button" className="item" onClick={() => openItem({ kind: "event", index: i })} data-testid={`event-item-${i}`}>
              <span className="idx">{i + 1}</span>
              <span className="main">{e.name}</span>
              {e.footprint !== undefined && (
                <span className="heading-tag footprint" title={`Robot outline from here: ${e.footprint}`}>
                  {e.footprint}
                </span>
              )}
              <span className="heading-tag">{Number.isNaN(e.waypoint) ? `${formatNumber(e.meters, 2)} m` : `wp ${formatNumber(e.waypoint, 2)}`}</span>
            </button>
            <RowDelete label={`Delete event ${e.name}`} onClick={() => deleteItem({ kind: "event", index: i })} />
          </li>
        ))}
      </ul>
      <Button onClick={() => startFlow("event")} label="Add an event" title="Click the path, then name it|M" testId="add-event">
        <Plus size={14} />
        Event
      </Button>
    </Card>
  );
}

function ConstraintZonesCard() {
  const spec = useActivePath().spec;
  return (
    <Card title="Constraint zones" count={spec.constraintZones.length}>
      <ul className="item-list" aria-label="Constraint zones">
        {spec.constraintZones.map((z, i) => (
          <li key={i}>
            <button type="button" className="item" onClick={() => openItem({ kind: "constraint", index: i })}>
              <span className="idx">{i + 1}</span>
              <span className="main">
                wp {formatNumber(z.fromWaypoint, 2)} to {formatNumber(z.toWaypoint, 2)}
              </span>
              <span className="heading-tag">{Number.isFinite(z.maxMetersPerSecond) ? `${formatNumber(z.maxMetersPerSecond, 2)} m/s` : ""}</span>
            </button>
            <RowDelete label={`Delete constraint zone ${i + 1}`} onClick={() => deleteItem({ kind: "constraint", index: i })} />
          </li>
        ))}
      </ul>
      <Button label="Add a constraint zone" onClick={() => startFlow("constraint")} title="Click its start and end on the path, then set its speed limit|Z" testId="add-constraint">
        <Plus size={14} />
        Constraint zone
      </Button>
    </Card>
  );
}

function FaceZonesCard() {
  const spec = useActivePath().spec;
  return (
    <Card title="Point-towards zones" count={spec.facePointZones.length}>
      <ul className="item-list" aria-label="Point-towards zones">
        {spec.facePointZones.map((z, i) => (
          <li key={i}>
            <button type="button" className="item" onClick={() => openItem({ kind: "face", index: i })}>
              <span className="idx">{i + 1}</span>
              <span className="main">
                wp {formatNumber(z.fromWaypoint, 2)} to {formatNumber(z.toWaypoint, 2)}
              </span>
              <span className="heading-tag">
                ({formatNumber(z.point.x, 1)}, {formatNumber(z.point.y, 1)})
              </span>
            </button>
            <RowDelete label={`Delete point-towards zone ${i + 1}`} onClick={() => deleteItem({ kind: "face", index: i })} />
          </li>
        ))}
      </ul>
      <Button label="Add a point-towards zone" onClick={() => startFlow("face")} title="Click its start and end on the path, then the point to face|T" testId="add-face">
        <Plus size={14} />
        Point-towards zone
      </Button>
    </Card>
  );
}

function PointsCard() {
  const points = useEditor((s) => s.project.namedPoints);
  return (
    <Card title="Named points" count={points.length}>
      <ul className="item-list" aria-label="Named points">
        {points.map((p) => (
          <li key={p.id}>
            <button type="button" className="item" onClick={() => openItem({ kind: "point", id: p.id })}>
              <span className="main">{p.name}</span>
              <span className="heading-tag">
                ({formatNumber(p.x, 2)}, {formatNumber(p.y, 2)})
              </span>
            </button>
            <RowDelete label={`Delete point ${p.name}`} onClick={() => deleteItem({ kind: "point", id: p.id })} />
          </li>
        ))}
      </ul>
      <Button label="Add a named point" onClick={() => startFlow("point")} title="Click the spot, then name it|N" testId="add-point">
        <Plus size={14} />
        Point
      </Button>
      {!hasFieldPoints(points) && (
        <Button label="Add the field's points" onClick={() => editProject("Add the field's points", (p) => ({ ...p, namedPoints: withFieldPoints(p.namedPoints) }))} title="The depot, the outpost, the middle and the shots" testId="add-field-points">
          <Plus size={14} />
          The field's points
        </Button>
      )}
      <p className="hint">Field points shared across paths: moving one moves every waypoint linked to it. Link a waypoint from its row.</p>
    </Card>
  );
}

/** The trash icon at the end of an item's row. */
function RowDelete({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <IconButton label={label} onClick={onClick} className="row-delete">
      <Trash2 size={13} />
    </IconButton>
  );
}

/** On a linked copy: what it follows, and Unlink. */
export function LinkedNote() {
  const path = useActivePath();
  const paths = useEditor((s) => s.project.paths);
  const source = path.mirrorOf ? paths.find((p) => p.id === path.mirrorOf!.id) : undefined;
  if (!source) return null;
  return (
    <p className="link-badge banner" data-testid="linked-note">
      <Link2 size={12} />
      A linked copy of {source.name} ({TRANSFORM_LABELS[path.mirrorOf!.transform].toLowerCase()}): it follows {source.name}, so edit that one.
      <button type="button" className="link" onClick={() => unlinkActivePath(path.id)}>
        Unlink to edit it on its own
      </button>
    </p>
  );
}

const TABS: Record<InspectorTab, { label: string; title: string; icon: typeof Spline; tip: string }> = {
  path: { label: "Points", title: "Points", icon: Spline, tip: "Every point on the path" },
  heading: { label: "Turns", title: "Turns and aim", icon: RotateCw, tip: "Headings along the path and point-towards zones" },
  events: { label: "Events", title: "Events", icon: Flag, tip: "Event markers" },
  zones: { label: "Zones", title: "Slow zones", icon: Gauge, tip: "Constraint zones (speed limits on a stretch)" },
  points: { label: "Named", title: "Named points", icon: MapPin, tip: "Named points, shared across paths" },
  optimise: { label: "Tune", title: "Optimiser and sim", icon: WandSparkles, tip: "Optimiser settings and the sim preview" },
};

function TabBar({ tab }: { tab: InspectorTab }) {
  const spec = useActivePath().spec;
  const points = useEditor((s) => s.project.namedPoints.length);
  const counts: Partial<Record<InspectorTab, number>> = {
    path: spec.waypoints.length,
    heading: spec.rotationTargets.length + spec.facePointZones.length,
    events: spec.events.length,
    zones: spec.constraintZones.length,
    points,
  };
  return (
    <div className="inspector-tabs" role="tablist" aria-label="Path details">
      {INSPECTOR_TABS.map((t) => {
        const { label, icon: Icon, tip } = TABS[t];
        const n = counts[t];
        return (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={t === tab}
            className="inspector-tab"
            data-tip={tip}
            data-testid={`inspector-tab-${t}`}
            onClick={() => ui.set({ inspectorTab: t })}
          >
            <span className="icon">
              <Icon size={15} />
              {n !== undefined && n > 0 && <span className="badge">{n}</span>}
            </span>
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** The strip between the field and the lists: a click collapses them, and the same strip brings them back. */
export function ListsEdge() {
  const open = useStore(ui, (s) => s.listsOpen);
  const Icon = open ? ChevronRight : ChevronLeft;
  return (
    <button
      type="button"
      className="lists-edge"
      aria-label="Lists"
      aria-expanded={open}
      data-tip={open ? "Collapse the lists" : "Every point, event and zone on this path"}
      onClick={() => ui.set({ listsOpen: !open })}
      data-testid="lists-edge"
    >
      <Icon size={18} />
      {!open && <span>Lists</span>}
    </button>
  );
}

/** Everything on this path as lists, and the optimiser's settings: open until collapsed (ListsEdge). */
export function ListsPanel() {
  const tab = useStore(ui, (s) => s.inspectorTab);
  return (
    <aside className="lists" aria-label="Lists">
      <header>
        <h2>{TABS[tab].title}</h2>
      </header>
      <TabBar tab={tab} />
      <div className="pane-body" role="tabpanel" aria-label={TABS[tab].label}>
        {tab === "path" && <WaypointsCard />}
        {tab === "heading" && (
          <>
            <RotationCard />
            <FaceZonesCard />
          </>
        )}
        {tab === "events" && <EventsCard />}
        {tab === "zones" && <ConstraintZonesCard />}
        {tab === "points" && <PointsCard />}
        {tab === "optimise" && (
          <>
            <Card title="Optimiser settings">
              <OptimiserSettings />
            </Card>
            <SimCard />
          </>
        )}
      </div>
    </aside>
  );
}

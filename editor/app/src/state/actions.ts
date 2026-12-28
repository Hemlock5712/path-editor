// Actions bound to keys and toolbar buttons that aren't a single panel's.

import { deleteWaypoint, moveWaypoint, removeConstraintZone, removeEvent, removeFacePointZone, removeRotationTarget } from "../model/edits.ts";
import { autosWith, makeAuto, removePath, uniqueAutoName } from "../model/autos.ts";
import { moveNamedPoint, removeNamedPoint } from "../model/namedPoints.ts";
import { isDrawn, makeEditorPath, startSpec, uniquePathName } from "../model/project.ts";
import { round5 } from "../model/positions.ts";
import { playback } from "./analysis.ts";
import { playbackEnd } from "./playbackEnd.ts";
import { insertPath } from "./commands.ts";
import { cancelFlow, flow } from "./flow.ts";
import { activeAuto, activePath, editor, editPath, editProject, execute, notify, openAuto, refuseLinkedCopy, select, setActivePath, setTool, setView, stepBack, type Selection } from "./editor.ts";
import { setPage } from "./ui.ts";
import type { ItemRef } from "../ui/drawItems.ts";
import { transformPath, unlinkPath, type Transform, type TransformMode } from "../model/mirror.ts";

export function deleteSelection(): void {
  const sel = editor.get().selection;
  if (sel) deleteItem(sel);
}

/** The selection an item on the field stands for. */
export function selectionOfItem(ref: ItemRef): Selection {
  return ref.kind === "point" ? { kind: "point", id: ref.id } : { kind: ref.kind, index: ref.index };
}

/** Deletes one item (a waypoint, marker, target, zone, obstacle or named point) as one undo step. */
export function deleteItem(sel: Selection): void {
  const s = editor.get();
  switch (sel.kind) {
    case "waypoint": {
      const { name, spec } = activePath(s);
      if (!editPath("Delete waypoint", (p) => deleteWaypoint(p, sel.index), null)) return;
      stepBack(s);
      if (spec.waypoints.length !== 2) return;
      // no longer a path: nothing can be placed along it
      if (flow.get().kind !== "point") cancelFlow();
      const lost = spec.rotationTargets.length + spec.facePointZones.length + spec.constraintZones.length + spec.events.length > 0;
      notify(`${name} needs a start and an end to be a path${lost ? ", so what was on it is gone too" : ""}: Ctrl+Z brings it back (saving removes its file).`);
      return;
    }
    case "rotation":
      editPath("Delete rotation target", (p) => removeRotationTarget(p, sel.index), null);
      return;
    case "event":
      editPath("Delete event", (p) => removeEvent(p, sel.index), null);
      return;
    case "face":
      editPath("Delete zone", (p) => removeFacePointZone(p, sel.index), null);
      return;
    case "constraint":
      editPath("Delete zone", (p) => removeConstraintZone(p, sel.index), null);
      return;
    case "obstacle":
      editProject("Delete obstacle", (p) => ({ ...p, field: { ...p.field, obstacles: p.field.obstacles.filter((_, i) => i !== sel.index) } }), null);
      return;
    case "point":
      editProject("Delete point", (p) => removeNamedPoint(p, sel.id), null);
      return;
  }
}

/** Nudges the selected waypoint or point by (dx, dy) metres in the displayed frame. */
export function nudge(dx: number, dy: number): void {
  const s = editor.get();
  const sel = s.selection;
  // on the blue view the screen's axes are the flipped field's
  const flipX = s.view.alliance === "blue" ? -1 : 1;
  const flipY = s.view.alliance === "blue" && s.project.settings.blueFrame === "BLUE_HALF_TURN" ? -1 : 1;
  const [ddx, ddy] = [dx * flipX, dy * flipY];
  if (sel?.kind === "waypoint") {
    const path = activePath(s);
    const w = path.spec.waypoints[sel.index]!;
    const link = path.links[sel.index];
    const x = round5(w.xMeters + ddx);
    const y = round5(w.yMeters + ddy);
    if (link) editProject("Move point", (p) => moveNamedPoint(p, link, x, y));
    else editPath("Move waypoint", (p) => moveWaypoint(p, sel.index, x, y));
  } else if (sel?.kind === "point") {
    const point = s.project.namedPoints.find((p) => p.id === sel.id)!;
    editProject("Move point", (p) => moveNamedPoint(p, sel.id, round5(point.x + ddx), round5(point.y + ddy)));
  }
}

/**
 * A new path starting where the active one ends, facing the way the robot ends up (a swerve auto is a
 * chain of paths), or at a given pose: just its start, selected, so Draw clicks carry on from there.
 * After an empty path, an empty one.
 */
export function newPath(start?: { x: number; y: number; heading: number; pointId?: string }): void {
  const s = editor.get();
  const from = activePath(s).spec.waypoints.at(-1);
  const pose = start ?? (from ? { x: from.xMeters, y: from.yMeters, heading: Number.isNaN(from.headingRadians) ? 0 : from.headingRadians } : null);
  let path = makeEditorPath(uniquePathName(s.project), startSpec(pose, s.project.settings.pathDefaults), s.project.paths.length);
  if (start?.pointId) path = { ...path, links: path.links.map((l, i) => (i === 0 ? start.pointId! : l)) };
  execute(insertPath("New path", path, s.project.paths.length));
  setActivePath(path.id);
  if (pose) select({ kind: "waypoint", index: 0 });
  // a new path is for drawing: each click on the field adds the next point
  setTool("draw");
}

/** Flips or mirrors the active path: in place, as a copy, or as a linked copy (one undo step). */
export function transformActivePath(t: Transform, mode: TransformMode): void {
  const s = editor.get();
  const path = activePath(s);
  if (mode === "inPlace" && refuseLinkedCopy()) return;
  let made = path.id;
  const label = t === "flip" ? "Flip path" : "Mirror path";
  const ok = editProject(label, (pr) => {
    const [next, id] = transformPath(pr, path.id, t, mode);
    made = id;
    return next;
  });
  if (ok && made !== path.id) {
    setActivePath(made);
    const copy = activePath();
    notify(mode === "linked" ? `${copy.name} follows ${path.name}: edit ${path.name} and it updates.` : `Made ${copy.name}.`);
  }
}

/** Makes a linked copy an ordinary path again. */
export function unlinkActivePath(id: string): void {
  editProject("Unlink copy", (pr) => unlinkPath(pr, id));
}

export function duplicatePath(): void {
  const s = editor.get();
  const source = activePath(s);
  const index = s.project.paths.indexOf(source);
  const copy = { ...makeEditorPath(uniquePathName(s.project, `${source.name}Copy`), source.spec, s.project.paths.length, source.links) };
  execute(insertPath("Duplicate path", copy, index + 1));
  setActivePath(copy.id);
}

export function removeActivePath(): void {
  const s = editor.get();
  if (s.project.paths.length <= 1) {
    notify("A project keeps at least one path.", "error");
    return;
  }
  const path = activePath(s);
  const autos = autosWith(s.project, path.id).map((a) => a.name);
  editProject("Delete path", (p) => removePath(p, path.id), null);
  notify(`Deleted ${path.name}${autos.length > 0 ? `, and took it out of ${autos.join(" and ")}` : ""}: Ctrl+Z brings it back (saving removes its file).`);
}

/** A new auto, open: the active path is its first step, if it is drawn. */
export function newAuto(): void {
  const s = editor.get();
  const path = activePath(s);
  const auto = makeAuto(uniqueAutoName(s.project), isDrawn(path.spec) ? [{ kind: "path", id: path.id }] : []);
  editProject("New auto", (p) => ({ ...p, autos: [...p.autos, auto] }));
  openAuto(auto.id);
  setPage("editor");
}

export function duplicateAuto(): void {
  const auto = activeAuto();
  if (!auto) return;
  const copy = makeAuto(uniqueAutoName(editor.get().project, auto.name), auto.steps, auto.resetPose);
  editProject("Duplicate auto", (p) => ({ ...p, autos: [...p.autos, copy] }));
  openAuto(copy.id);
}

export function removeActiveAuto(): void {
  const auto = activeAuto();
  if (!auto) return;
  editProject("Delete auto", (p) => ({ ...p, autos: p.autos.filter((a) => a.id !== auto.id) }));
  notify(`Deleted ${auto.name}: Ctrl+Z brings it back (saving removes its file).`);
}

export function cyclePath(step: number): void {
  const s = editor.get();
  const i = s.project.paths.findIndex((p) => p.id === s.activePathId);
  const n = s.project.paths.length;
  setActivePath(s.project.paths[(i + step + n) % n]!.id);
}

export function togglePlay(): void {
  const end = playbackEnd();
  if (end === null) return;
  const p = playback.get();
  if (p.playing) playback.set({ playing: false });
  else playback.set({ playing: true, t: p.t >= end - 1e-6 ? 0 : p.t });
}

export function stepPlayback(dt: number): void {
  const end = playbackEnd();
  if (end === null) return;
  const t = Math.min(end, Math.max(0, playback.get().t + dt));
  playback.set({ t, playing: false });
}

export function toggleAlliance(): void {
  setView({ alliance: editor.get().view.alliance === "blue" ? "red" : "blue" });
}

export function fitView(): void {
  setView({ zoom: 1, centerX: 0, centerY: 0 });
}

/** Zooms the field about its centre (the keyboard and the palette; the wheel zooms about the pointer). */
export function zoomBy(factor: number): void {
  const v = editor.get().view;
  setView({ zoom: Math.min(40, Math.max(0.3, v.zoom * factor)) });
}

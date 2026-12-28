// Every app command in one list: the command palette (Ctrl+K) searches it, and menus and tooltips
// take their labels and shortcuts from it.

import { canOpenFolders } from "../io/files.ts";
import { cyclePath, duplicatePath, fitView, newAuto, newPath, removeActivePath, stepPlayback, toggleAlliance, togglePlay, zoomBy } from "../state/actions.ts";
import { editor, redo, setTool, setView, undo, type Tool } from "../state/editor.ts";
import { startOptimise } from "../state/optimiser.ts";
import { preload } from "../run3d/preload.ts";
import { startFlow, type FlowKind } from "../state/flow.ts";
import { downloadZip, newProject, openFolder, save } from "../state/session.ts";
import { openSettings, setPage, setView3d, ui } from "../state/ui.ts";

export interface Command {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly shortcut?: string;
  readonly enabled?: () => boolean;
  readonly run: () => void;
}

export const TOOLS: readonly { readonly tool: Tool; readonly label: string; readonly key: string }[] = [
  { tool: "select", label: "Select", key: "V" },
  { tool: "draw", label: "Draw", key: "W" },
  { tool: "obstacle", label: "Obstacle", key: "O" },
  { tool: "measure", label: "Measure", key: "L" },
];

/** The guided flows, among the tools beside the field (their names: FLOW_TITLES). */
export const FLOWS: readonly { readonly flow: FlowKind; readonly key: string; readonly hint: string }[] = [
  { flow: "rotation", key: "R", hint: "Set which way the robot faces at a spot between two points: click the path, then turn the robot there" },
  { flow: "event", key: "M", hint: "Run a command partway along: click the path, then name the event" },
  { flow: "constraint", key: "Z", hint: "Limit the speed on part of the path: click where it starts and ends, then set the limit" },
  { flow: "face", key: "T", hint: "Keep the robot facing one spot along part of the path: click where it starts and ends, then the spot" },
  { flow: "point", key: "N", hint: "Name a spot on the field, for paths and robot code to share: click it, then name it" },
];

/** What works on the open path, or on Draw's own view of it: left out while an auto is open in its place. */
const PATH_ONLY = new Set(["duplicate-path", "delete-path", "prev-path", "next-path", "optimise", "transform", "view-3d", "play", "fit", "zoom-in", "zoom-out", "grid", "lists", "step-back", "step-forward", "charts"]);
const pathOnly = (c: Command) => PATH_ONLY.has(c.id) || c.group === "Tools" || c.group === "Add";

const ALL: readonly Command[] = [
  { id: "save", label: "Save", group: "File", shortcut: "Ctrl+S", run: () => void save() },
  { id: "open", label: "Open a robot project folder…", group: "File", shortcut: "Ctrl+O", enabled: canOpenFolders, run: () => void openFolder() },
  { id: "zip", label: "Download the project as a zip", group: "File", run: downloadZip },
  { id: "new-project", label: "New project", group: "File", run: newProject },
  { id: "undo", label: "Undo", group: "Edit", shortcut: "Ctrl+Z", enabled: () => editor.get().canUndo, run: undo },
  { id: "redo", label: "Redo", group: "Edit", shortcut: "Ctrl+Y", enabled: () => editor.get().canRedo, run: redo },
  ...TOOLS.map((t) => ({ id: `tool-${t.tool}`, label: `Tool: ${t.label}`, group: "Tools", shortcut: t.key, run: () => setTool(t.tool) })),
  { id: "new-path", label: "New path (from this one's end)", group: "Path", run: () => newPath() },
  { id: "duplicate-path", label: "Duplicate this path", group: "Path", run: duplicatePath },
  { id: "delete-path", label: "Delete this path", group: "Path", run: removeActivePath },
  { id: "new-auto", label: "New auto", group: "Path", run: newAuto },
  { id: "prev-path", label: "Previous path", group: "Path", shortcut: "[", run: () => cyclePath(-1) },
  { id: "next-path", label: "Next path", group: "Path", shortcut: "]", run: () => cyclePath(1) },
  { id: "optimise", label: "Optimise path", group: "Path", run: () => startOptimise() },
  { id: "transform", label: "Flip or mirror path…", group: "Path", run: () => ui.set({ transformOpen: true }) },
  { id: "flow-constraint", label: "Add a slow zone (speed limit)…", group: "Add", shortcut: "Z", run: () => startFlow("constraint") },
  { id: "flow-rotation", label: "Add a heading along the path…", group: "Add", shortcut: "R", run: () => startFlow("rotation") },
  { id: "flow-event", label: "Add an event marker…", group: "Add", shortcut: "M", run: () => startFlow("event") },
  { id: "flow-face", label: "Add an aim-at zone (face a spot)…", group: "Add", shortcut: "T", run: () => startFlow("face") },
  { id: "flow-point", label: "Add a named point…", group: "Add", shortcut: "N", run: () => startFlow("point") },
  { id: "view-3d", label: "2D or 3D view", group: "View", run: () => preload.get().state === "ready" && setView3d(!ui.get().view3d) },
  { id: "play", label: "Play or pause", group: "View", shortcut: "Space", run: togglePlay },
  { id: "alliance", label: "Red or blue view", group: "View", shortcut: "A", run: toggleAlliance },
  { id: "fit", label: "Fit the field", group: "View", shortcut: "F", run: fitView },
  { id: "zoom-in", label: "Zoom in", group: "View", shortcut: "Ctrl+=", run: () => zoomBy(1.25) },
  { id: "zoom-out", label: "Zoom out", group: "View", shortcut: "Ctrl+-", run: () => zoomBy(0.8) },
  { id: "grid", label: "Snap to the grid on or off", group: "View", run: () => setView({ gridSnap: !editor.get().view.gridSnap }) },
  { id: "lists", label: "Show or hide the lists of points, events and zones", group: "View", run: () => ui.set({ listsOpen: !ui.get().listsOpen }) },
  { id: "step-back", label: "Playback back a tenth of a second", group: "View", shortcut: ",", run: () => stepPlayback(-0.1) },
  { id: "step-forward", label: "Playback on a tenth of a second", group: "View", shortcut: ".", run: () => stepPlayback(0.1) },
  { id: "charts", label: "Show or hide the charts", group: "View", run: () => ui.set({ chartsOpen: !ui.get().chartsOpen }) },
  { id: "page-editor", label: "Go to Draw", group: "Go", run: () => setPage("editor") },
  { id: "page-plan", label: "Go to Plan (fastest cycles and autos, Claude)", group: "Go", run: () => setPage("plan") },
  { id: "page-telemetry", label: "Go to Review (matches, live robot, telemetry)", group: "Go", run: () => setPage("telemetry") },
  { id: "page-bench", label: "Go to the bench comparison", group: "Go", run: () => setPage("bench") },
  { id: "settings", label: "Go to Robot (settings)", group: "Go", shortcut: "Ctrl+,", run: () => openSettings() },
  { id: "settings-robot", label: "Settings: robot", group: "Go", run: () => openSettings("robot") },
  { id: "settings-field", label: "Settings: field and obstacles", group: "Go", run: () => openSettings("field") },
  { id: "help", label: "Quick start and keyboard shortcuts", group: "Help", shortcut: "?", run: () => ui.set({ helpOpen: true }) },
  { id: "docs", label: "Library documentation (opens in a new tab)", group: "Help", run: openDocs },
];

export const COMMANDS: readonly Command[] = ALL.map((c) => (pathOnly(c) ? { ...c, enabled: () => editor.get().activeAutoId === null && (c.enabled?.() ?? true) } : c));

/**
 * Where something the site serves beside the editor is (see tools/vercel-build.sh). On a deployed site (production or a
 * preview) it is that deployment's own; in development and in the desktop app, which don't have it, the published one.
 */
export function onSite(path: string): string {
  const { protocol, hostname } = window.location;
  const deployed = protocol === "https:" && hostname !== "localhost" && !hostname.endsWith(".localhost");
  return deployed ? path : `https://paths.frc5712.com${path}`;
}

/** Opens the library's documentation in a new tab. */
export function openDocs(): void {
  window.open(onSite("/docs/"), "_blank", "noopener");
}

export function commandById(id: string): Command | undefined {
  return COMMANDS.find((c) => c.id === id);
}

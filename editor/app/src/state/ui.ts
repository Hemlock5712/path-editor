// The app's own state (not the document's): which page is showing, the lists panel, the charts drawer,
// the settings tab, the command palette, toasts and the context menu. Layout choices are remembered in
// this browser.

import type { ReactNode } from "react";
import { bench, loadSnapshot } from "./bench.ts";
import { editor } from "./editor.ts";
import { createStore } from "./store.ts";
import { readToolOrder, TOOL_ORDER, type RailTool } from "./toolOrder.ts";

export type Page = "editor" | "plan" | "telemetry" | "bench" | "settings";
/** The lists panel's tabs. */
export type InspectorTab = "path" | "heading" | "events" | "zones" | "points" | "optimise";
export const INSPECTOR_TABS: readonly InspectorTab[] = ["path", "heading", "events", "zones", "points", "optimise"];

export type SettingsTab = "robot" | "follower" | "defaults" | "field" | "project" | "sim" | "editor";

export interface UiState {
  readonly page: Page;
  /** Draw shows the simulated run in 3D instead of the field to draw on. */
  readonly view3d: boolean;
  readonly settingsTab: SettingsTab;
  /** The lists panel (every waypoint, event and zone, and the optimiser's settings), beside the field: open until collapsed. */
  readonly listsOpen: boolean;
  /** The real field's photo instead of the plain drawing. */
  readonly fieldPhoto: boolean;
  /** Something on the field is being dragged: the card on it steps aside. */
  readonly dragging: boolean;
  /** The point card's second half is unfolded. */
  readonly cardMore: boolean;
  readonly inspectorTab: InspectorTab;
  readonly chartsOpen: boolean;
  readonly paletteOpen: boolean;
  readonly helpOpen: boolean;
  /** The Flip or mirror dialog, for the active path. */
  readonly transformOpen: boolean;
  /** Draw the live robot (NT4) on the editor's field. */
  readonly liveOverlay: boolean;
  /** The tools beside the field, top to bottom. */
  readonly toolOrder: readonly RailTool[];
}

const LAYOUT_KEY = "pathEditor.layout";

/** A phone, or a window as narrow: phone.css lays it out. */
export const NARROW = "(max-width: 859px)";
const narrow = () => typeof matchMedia === "function" && matchMedia(NARROW).matches;

type Saved = Partial<UiState> & { readonly listsCollapsed?: boolean };

function remembered(): Partial<UiState> {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "{}") as Saved;
    return {
      inspectorTab: INSPECTOR_TABS.includes(saved.inspectorTab as InspectorTab) ? saved.inspectorTab : undefined,
      chartsOpen: saved.chartsOpen === true,
      // not the old `listsOpen`: it was saved as false for everyone who had never opened the lists
      // on a phone they would cover the field
      listsOpen: saved.listsCollapsed !== true && !narrow(),
      fieldPhoto: saved.fieldPhoto === true,
      liveOverlay: saved.liveOverlay !== false,
      toolOrder: readToolOrder(saved.toolOrder),
    };
  } catch {
    return {};
  }
}

export const ui = createStore<UiState>({
  page: "editor",
  view3d: false,
  settingsTab: "robot",
  listsOpen: true,
  fieldPhoto: false,
  dragging: false,
  cardMore: false,
  inspectorTab: "path",
  chartsOpen: false,
  paletteOpen: false,
  helpOpen: false,
  transformOpen: false,
  liveOverlay: true,
  toolOrder: TOOL_ORDER,
  ...Object.fromEntries(Object.entries(remembered()).filter(([, v]) => v !== undefined)),
});

ui.subscribe(() => {
  const s = ui.get();
  if (narrow()) return; // a phone opens the same each time, and a narrow window keeps the wide one's layout
  try {
    localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({
        listsCollapsed: !s.listsOpen,
        fieldPhoto: s.fieldPhoto,
        inspectorTab: s.inspectorTab,
        chartsOpen: s.chartsOpen,
        liveOverlay: s.liveOverlay,
        // only the user's own, so ours can still change
        toolOrder: s.toolOrder.join() === TOOL_ORDER.join() ? undefined : s.toolOrder,
      }),
    );
  } catch {
    // not remembered
  }
});

/** Goes to a page; Draw opens on the field you draw on. */
export function setPage(page: Page): void {
  if (ui.get().page === page && !ui.get().view3d) return;
  ui.set({ page, view3d: false });
  if (page === "bench" && !bench.get().data && !bench.get().loadingSnapshot) void loadSnapshot();
}

export function setView3d(view3d: boolean): void {
  if (ui.get().view3d !== view3d) ui.set({ page: "editor", view3d });
}

export function openSettings(tab?: SettingsTab): void {
  setPage("settings");
  if (tab) ui.set({ settingsTab: tab });
}

// ------------------------------------------------------------------------------ toasts

export interface Toast {
  readonly id: number;
  readonly text: string;
  readonly kind: "info" | "ok" | "error";
  /** A one-click follow-up, offered on the toast. */
  readonly action?: { readonly label: string; readonly run: () => void };
}

export const toasts = createStore<{ readonly list: readonly Toast[] }>({ list: [] });
let toastId = 0;

export function toast(text: string, kind: Toast["kind"] = "info", ms = kind === "error" ? 6000 : 3200, action?: Toast["action"]): void {
  const id = ++toastId;
  // one offer at a time: a new one replaces the last
  toasts.set((s) => ({ list: [...s.list.filter((t) => !(action && t.action)).slice(-3), { id, text, kind, action }] }));
  setTimeout(() => toasts.set((s) => ({ list: s.list.filter((t) => t.id !== id) })), ms);
}

// every status the editor reports (save, open, refusals) also shows as a toast
let lastStatus = 0;
editor.subscribe(() => {
  const st = editor.get().status;
  if (!st || st.at === lastStatus) return;
  lastStatus = st.at;
  toast(st.text, st.kind === "error" ? "error" : /^(Saved|Opened|Wrote)/.test(st.text) ? "ok" : "info");
});

// ------------------------------------------------------------------------------ context menu

export interface MenuItem {
  readonly label: string;
  readonly icon?: ReactNode;
  readonly shortcut?: string;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly run: () => void;
}

export type MenuEntry = MenuItem | "separator";

export const contextMenu = createStore<{ readonly at: { x: number; y: number } | null; readonly items: readonly MenuEntry[]; readonly label: string }>({
  at: null,
  items: [],
  label: "",
});

export function openContextMenu(x: number, y: number, label: string, items: readonly MenuEntry[]): void {
  contextMenu.set({ at: { x, y }, items, label });
}

export function closeContextMenu(): void {
  if (contextMenu.get().at) contextMenu.set({ at: null, items: [] });
}

/** Opens the lists panel on one of its tabs. */
export function showLists(tab: InspectorTab): void {
  ui.set({ listsOpen: true, inspectorTab: tab });
}

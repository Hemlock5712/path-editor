// The app's window: the top bar, the page (Draw, Plan, Review, Robot or the bench), and
// the app-wide layers (tooltips, toasts, menus, the palette, dialogs). Starts the analysis worker and the
// playback clock.

import { lazy, Suspense, useEffect } from "react";
import { loadView, startPreload } from "./run3d/preload.ts";
import { startSim } from "./sim/state.ts";
import { playback, startAnalysis } from "./state/analysis.ts";
import { activeAuto, editor, isDirty } from "./state/editor.ts";
import { playbackEnd } from "./state/playbackEnd.ts";
import { useStore } from "./state/store.ts";
import { ui } from "./state/ui.ts";
import { BenchView } from "./ui/BenchView.tsx";
import { EditorPage } from "./ui/editor/Stage.tsx";
import { AutoPage } from "./ui/pages/AutoPage.tsx";
import { useEditor } from "./ui/panels/common.tsx";
import { PlanPage } from "./ui/pages/PlanPage.tsx";
import { SettingsPage } from "./ui/pages/SettingsPage.tsx";
import { TelemetryPage } from "./ui/pages/TelemetryPage.tsx";
import { isTauri } from "./io/native.ts";
import { reopenLastProject } from "./state/session.ts";
import { listenToNativeMenu } from "./ui/nativeMenu.ts";
import { onKeyDown } from "./ui/shortcuts.ts";
import { TransformDialog } from "./ui/editor/TransformDialog.tsx";
import { CommandPalette, ConfirmHost, ContextMenuHost, HelpDialog, installAppBehaviour, Toasts, TooltipHost } from "./ui/shell.tsx";
import { TopBar } from "./ui/TopBar.tsx";

/** The 3D view brings three.js with it, so it loads after the editor is up (run3d/preload.ts). */
const Run3D = lazy(loadView);

/** Advances the playback clock while playing. */
function usePlaybackClock(): void {
  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const p = playback.get();
      const end = p.playing ? playbackEnd() : null;
      if (end !== null) {
        const t = p.t + dt;
        if (t >= end) playback.set({ t: end, playing: false });
        else playback.set({ t });
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
}

export function App() {
  const page = useStore(ui, (s) => s.page);
  const view3d = useStore(ui, (s) => s.view3d);
  const auto = useEditor(activeAuto);
  usePlaybackClock();

  useEffect(() => startAnalysis(), []);
  useEffect(() => startSim(), []);
  useEffect(() => {
    // after the editor has drawn and settled, so it never waits for the 3D view
    const later = setTimeout(() => void startPreload(), 500);
    return () => clearTimeout(later);
  }, []);

  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      if (!isDirty(editor.get())) return;
      e.preventDefault();
      e.returnValue = ""; // (older browsers ask only when this is set)
    };
    const uninstall = installAppBehaviour();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("beforeunload", leave);
    // the splash in index.html goes once the app has drawn
    document.getElementById("splash")?.remove();
    // the desktop app: native menus, and the robot project from last time
    if (isTauri()) {
      void reopenLastProject();
      void listenToNativeMenu();
    }
    return () => {
      uninstall();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("beforeunload", leave);
    };
  }, []);

  // Switching paths starts the playback over
  useEffect(() => {
    let shown = editor.get().activePathId;
    return editor.subscribe(() => {
      const id = editor.get().activePathId;
      if (id !== shown) {
        shown = id;
        playback.set({ t: 0, playing: false });
      }
    });
  }, []);

  return (
    <div className="app">
      <TopBar />
      <div className="page" data-page={page}>
        {page === "editor" && auto && <AutoPage key={auto.id} auto={auto} />}
        {page === "editor" && !auto && !view3d && <EditorPage />}
        {page === "editor" && !auto && view3d && (
          <Suspense fallback={<div className="run-wait">Loading the 3D view…</div>}>
            <Run3D />
          </Suspense>
        )}
        {page === "plan" && <PlanPage />}
        {page === "telemetry" && <TelemetryPage />}
        {page === "bench" && <BenchView />}
        {page === "settings" && <SettingsPage />}
      </div>
      <TooltipHost />
      <Toasts />
      <ContextMenuHost />
      <CommandPalette />
      <ConfirmHost />
      <HelpDialog />
      <TransformDialog />
    </div>
  );
}

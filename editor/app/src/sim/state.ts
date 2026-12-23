// The sim preview's settings and its latest result. When the preview is on, the worker gets a new run
// whenever the active path, the robot or a sim setting changes. The drivetrain (latency, lag, grip) is the
// project's (Settings > Sim preview, saved in the editor's sidecar file, not robot.json: it describes the
// sim, not the robot); whether the preview is on and the shove are this browser's.

import { DEFAULT_DRIVE, type DriveSettings, type PathSpec, type RobotConfig, type Shove } from "../../../core/src/index.ts";
import { isDrawn, type Project, type SimPreviewSettings } from "../model/project.ts";
import { simFloorCapMetersPerSecondSquared } from "../model/traction.ts";
import { activePath, editor } from "../state/editor.ts";
import { createStore } from "../state/store.ts";
import { ui } from "../state/ui.ts";
import { bumpsOf } from "./bump.ts";
import type { SimInput, SimPreview, SimResult } from "./preview.ts";
import { SimRunner } from "./runner.ts";

export interface SimSettings {
  /** Whether the preview runs and is drawn. */
  readonly enabled: boolean;
  /** A hit at a chosen time, m/s in the blue frame. */
  readonly shoveOn: boolean;
  readonly shoveAtSeconds: number;
  readonly shoveDvx: number;
  readonly shoveDvy: number;
  /** Drive over the field's bumps, not a flat floor. */
  readonly bumps: boolean;
}

export const DEFAULT_SIM_SETTINGS: SimSettings = {
  enabled: false,
  shoveOn: false,
  shoveAtSeconds: 1.0,
  shoveDvx: 0.0,
  shoveDvy: 1.5,
  bumps: true,
};

const STORAGE_KEY = "pathEditor.simPreview";

function loadSettings(): SimSettings {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? "null") as Partial<Record<keyof SimSettings, unknown>> | null;
    if (!saved || typeof saved !== "object") return DEFAULT_SIM_SETTINGS;
    const s: Record<string, unknown> = { ...DEFAULT_SIM_SETTINGS };
    for (const [k, v] of Object.entries(DEFAULT_SIM_SETTINGS)) {
      const got = saved[k as keyof SimSettings];
      if (typeof got === typeof v) s[k] = got;
    }
    return s as unknown as SimSettings;
  } catch {
    return DEFAULT_SIM_SETTINGS;
  }
}

export const simSettings = createStore<SimSettings>(loadSettings());

simSettings.subscribe(() => {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(simSettings.get()));
  } catch {
    // private window or storage blocked: the settings last for this session
  }
});

export interface SimState {
  /** What the result is for; it may lag the document while a run is in flight. */
  readonly input: SimInput | null;
  readonly result: SimResult | null;
}

export const sim = createStore<SimState>({ input: null, result: null });

/** The run of the path as it is now; null while it is being simulated, or when it can't be. */
export function currentRun(s: SimState = sim.get()): SimPreview | null {
  return s.result?.ok && s.input?.spec === activePath().spec ? s.result : null;
}

/**
 * The project's sim drivetrain as the core's DriveSettings. The floor's tread μ caps the chassis at
 * min(μ·g, g·tip/h) with the robot's centre of mass (simFloorCapMetersPerSecondSquared).
 */
export function driveOf(d: SimPreviewSettings, robot: RobotConfig): DriveSettings {
  return {
    latencySeconds: d.latencyMs / 1000,
    lagSeconds: Math.max(0.001, d.lagMs / 1000),
    substepSeconds: DEFAULT_DRIVE.substepSeconds,
    ...(d.gripMu !== null ? { gripMetersPerSecondSquared: simFloorCapMetersPerSecondSquared(d.gripMu, robot) } : {}),
  };
}

export function shoveOf(s: SimSettings): Shove | null {
  return s.shoveOn ? { atSeconds: s.shoveAtSeconds, dvx: s.shoveDvx, dvy: s.shoveDvy } : null;
}

export function simInput(project: Project, spec: PathSpec, s: SimSettings): SimInput {
  return {
    spec,
    robot: project.robot.config,
    drive: driveOf(project.settings.simPreview, project.robot.config),
    shove: shoveOf(s),
    follower: project.robot.follower,
    bumps: s.bumps ? bumpsOf(project.field) : [],
  };
}

/** Starts feeding the sim worker; returns a stop function. */
export function startSim(runner = new SimRunner()): () => void {
  let last: { spec: PathSpec; robot: unknown; field: unknown; drive: unknown; settings: SimSettings } | null = null;
  const update = () => {
    const settings = simSettings.get();
    // the Run page always shows the simulated robot, whether or not the editor's preview is on
    if (!settings.enabled && ui.get().page !== "run") {
      if (last) {
        last = null;
        runner.clear();
        sim.set({ input: null, result: null });
      }
      return;
    }
    const s = editor.get();
    const spec = activePath(s).spec;
    const drive = s.project.settings.simPreview;
    if (last && last.spec === spec && last.robot === s.project.robot && last.field === s.project.field && last.drive === drive && last.settings === settings) return;
    last = { spec, robot: s.project.robot, field: s.project.field, drive, settings };
    if (!isDrawn(spec)) {
      // nothing to drive yet
      runner.clear();
      sim.set({ input: null, result: null });
      return;
    }
    const input = simInput(s.project, spec, settings);
    runner.request(input, (result) => sim.set({ input, result }));
  };
  update();
  const unsubscribers = [editor.subscribe(update), simSettings.subscribe(update), ui.subscribe(update)];
  return () => {
    for (const u of unsubscribers) u();
    runner.dispose();
  };
}

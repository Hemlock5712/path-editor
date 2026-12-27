// The open auto's paths, each planned and simulated once in the workers, one after another. A run is kept while the path,
// the robot, the field and the simulated drivetrain are what it was made with.

import type { PathSpec } from "../../../core/src/index.ts";
import { AnalysisRunner } from "../compute/runner.ts";
import { isDrawn, type Project } from "../model/project.ts";
import type { PathRun } from "../plan/autoItem.ts";
import { SimRunner } from "../sim/runner.ts";
import { DEFAULT_SIM_SETTINGS, simInput } from "../sim/state.ts";
import { analysisInput } from "./analysis.ts";
import { activeAuto, editor } from "./editor.ts";
import { createStore } from "./store.ts";

export const autoRuns = createStore<{ readonly runs: ReadonlyMap<PathSpec, PathRun> }>({ runs: new Map() });

const madeWith = ({ robot, field, settings }: Project) => [robot, field, settings.simPreview];

/** Starts feeding the workers while an auto is open; returns a stop function. */
export function startAutoRuns(planner = new AnalysisRunner(), driver = new SimRunner()): () => void {
  let setup: readonly unknown[] = [];
  let working: PathSpec | null = null;

  const next = () => {
    const s = editor.get();
    const auto = activeAuto(s);
    if (!auto) return;
    const latest = madeWith(s.project);
    if (latest.some((v, i) => v !== setup[i])) {
      setup = latest;
      working = null;
      autoRuns.set({ runs: new Map() });
    }
    if (working) return;
    const { runs } = autoRuns.get();
    const specs = auto.steps.flatMap((step) => (step.kind === "path" ? s.project.paths.filter((p) => p.id === step.id).map((p) => p.spec) : []));
    const spec = specs.find((x) => isDrawn(x) && !runs.has(x));
    if (!spec) return;
    working = spec;
    const project = s.project;
    const mine = setup;
    const stale = () => setup !== mine || working !== spec; // the robot or field has changed since
    const done = (run: PathRun) => {
      if (stale()) return;
      working = null;
      // only what the auto still drives, so runs of a path being changed don't pile up
      const kept = [...autoRuns.get().runs].filter(([x]) => editor.get().project.paths.some((p) => p.spec === x));
      autoRuns.set({ runs: new Map([...kept, [spec, run]]) });
      next();
    };
    planner.request(analysisInput(project, spec), (analysis) => {
      if (stale()) return;
      if (!analysis.ok) return done({ ok: false, error: analysis.error });
      driver.request(simInput(project, spec, DEFAULT_SIM_SETTINGS), (run) => done(run.ok ? { ok: true, analysis, run } : { ok: false, error: run.error }));
    });
  };
  next();
  const stop = editor.subscribe(next);
  return () => {
    stop();
    planner.dispose();
    driver.dispose();
  };
}

// An auto as the player shows it: its paths as they were simulated, and its commands for as long as they are said to take.

import type { Analysis } from "../compute/analysis.ts";
import { commandSeconds, type Auto } from "../model/autos.ts";
import type { Project } from "../model/project.ts";
import type { SimPreview } from "../sim/preview.ts";
import type { PathSpec } from "../../../core/src/index.ts";
import { curveOf, runOf } from "./items.ts";
import type { Stop, ViewItem, ViewLeg } from "./wire.ts";

/** A path planned and simulated, or why it couldn't be. */
export type PathRun = { readonly ok: true; readonly analysis: Analysis; readonly run: SimPreview } | { readonly ok: false; readonly error: string };

export interface PlayedAuto {
  /** Null with no path to drive. */
  readonly item: ViewItem | null;
  /** When each step starts and how long it takes. */
  readonly steps: readonly { readonly from: number; readonly seconds: number }[];
  readonly seconds: number;
}

const stopOf = (parts: readonly Stop[]): Stop | null =>
  parts.length === 0 ? null : { what: parts.map((p) => p.what).join(", then "), short: parts.map((p) => p.short).join(", "), seconds: parts.reduce((sum, p) => sum + p.seconds, 0), parts };

/** The auto over time, or null while one of its paths has no run (yet). */
export function playAuto(project: Project, auto: Auto, runOfPath: (spec: PathSpec) => PathRun | undefined): PlayedAuto | null {
  const legs: ViewLeg[] = [];
  const steps: { from: number; seconds: number }[] = [];
  let before: Stop | null = null;
  let waiting: Stop[] = [];
  let from = 0;
  const settle = () => {
    const stop = stopOf(waiting);
    waiting = [];
    const last = legs.pop();
    if (last) legs.push({ ...last, then: stop });
    else before = stop;
  };
  for (const s of auto.steps) {
    let seconds: number;
    if (s.kind === "command") {
      seconds = commandSeconds(project, s.name);
      waiting.push({ what: s.name, short: s.name, seconds });
    } else {
      const path = project.paths.find((p) => p.id === s.id)!;
      const made = runOfPath(path.spec);
      // the next step starts when the path's command finishes, not when the robot first gets there
      if (!made?.ok || !Number.isFinite(made.run.finishSeconds)) return null;
      settle();
      seconds = made.run.finishSeconds;
      legs.push({
        path,
        curve: curveOf(path.spec),
        analysis: made.analysis,
        run: runOf(made.run),
        seconds,
        note: null,
        then: null,
        save: null,
        name: path.name,
        events: made.run.events.filter((e) => Number.isFinite(e.t)).map(({ name, t }) => ({ name, t })),
      });
    }
    steps.push({ from, seconds });
    from += seconds;
  }
  settle();
  return { item: legs.length === 0 ? null : { id: auto.id, title: auto.name, note: "", ...(before ? { before } : {}), legs }, steps, seconds: from };
}

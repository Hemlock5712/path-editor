// How long the playback runs: the plan's time in the editor, and on the Run page the simulated run's, which
// goes on until the robot has settled.

import { currentRun } from "../sim/state.ts";
import { analysis } from "./analysis.ts";
import { ui } from "./ui.ts";

/** Seconds, or null with nothing to play. */
export function playbackEnd(): number | null {
  if (ui.get().page === "run") return currentRun()?.t.at(-1) ?? null;
  const plan = analysis.get().result;
  return plan?.ok ? plan.totalTimeSeconds : null;
}

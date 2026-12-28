// Autos: paths and stops, one after another. A stop runs one of the robot's commands, by the name an event would use,
// and the robot waits until it is done. How long that takes is typed here, for the preview only.

import { isDrawn, newId, type Project } from "./project.ts";

/** A path is kept by its id, so renaming it keeps it in the auto. */
export type AutoStep = { readonly kind: "path"; readonly id: string } | { readonly kind: "command"; readonly name: string };

export interface Auto {
  readonly id: string;
  /** File name without .auto.json; also its constant in the generated names. */
  readonly name: string;
  readonly steps: readonly AutoStep[];
  /** On the robot, it starts by setting the pose to its first path's start. */
  readonly resetPose: boolean;
}

/** The autonomous period, seconds. */
export const AUTO_SECONDS = 20;
/** A command nobody has said the time of. */
export const DEFAULT_COMMAND_SECONDS = 1;

/** Further apart than this, one path doesn't start where the last ended: metres, radians and m/s. */
const GAP_METERS = 0.1;
const GAP_RADIANS = (5 * Math.PI) / 180;
const GAP_SPEED = 0.1;

export function makeAuto(name: string, steps: readonly AutoStep[] = [], resetPose = true): Auto {
  return { id: newId("auto"), name, steps, resetPose };
}

export function uniqueAutoName(project: Pick<Project, "autos">, base = "Auto"): string {
  const taken = new Set(project.autos.map((a) => a.name));
  for (let i = 1; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

export const commandSeconds = (project: Pick<Project, "settings">, name: string) => project.settings.commandSeconds[name] ?? DEFAULT_COMMAND_SECONDS;

export function setCommandSeconds(project: Project, name: string, seconds: number): Project {
  return { ...project, settings: { ...project.settings, commandSeconds: { ...project.settings.commandSeconds, [name]: seconds } } };
}

/** The project with one auto's steps changed in place. */
const withSteps = (project: Project, id: string, change: (steps: AutoStep[]) => void): Project => ({
  ...project,
  autos: project.autos.map((a) => {
    if (a.id !== id) return a;
    const steps = [...a.steps];
    change(steps);
    return { ...a, steps };
  }),
});

export const setResetPose = (project: Project, id: string, resetPose: boolean): Project => ({ ...project, autos: project.autos.map((a) => (a.id === id ? { ...a, resetPose } : a)) });

export const insertStep = (project: Project, id: string, at: number, step: AutoStep) => withSteps(project, id, (s) => void s.splice(at, 0, step));
export const replaceStep = (project: Project, id: string, at: number, step: AutoStep) => withSteps(project, id, (s) => void s.splice(at, 1, step));
export const removeStep = (project: Project, id: string, at: number) => withSteps(project, id, (s) => void s.splice(at, 1));
export const moveStep = (project: Project, id: string, from: number, to: number) => withSteps(project, id, (s) => void s.splice(to, 0, ...s.splice(from, 1)));

/** The project without a path, in its autos too. */
export function removePath(project: Project, pathId: string): Project {
  const has = (a: Auto) => a.steps.some((s) => s.kind === "path" && s.id === pathId);
  return {
    ...project,
    paths: project.paths.filter((p) => p.id !== pathId),
    autos: project.autos.some(has) ? project.autos.map((a) => (has(a) ? { ...a, steps: a.steps.filter((s) => s.kind !== "path" || s.id !== pathId) } : a)) : project.autos,
  };
}

export const autosWith = (project: Pick<Project, "autos">, pathId: string) => project.autos.filter((a) => a.steps.some((s) => s.kind === "path" && s.id === pathId));

const turn = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** What wouldn't go as the auto shows it: which step, and what to know. */
export function autoProblems(project: Project, auto: Auto): { readonly step: number; readonly text: string }[] {
  const problems: { step: number; text: string }[] = [];
  let last: { name: string; x: number; y: number; heading: number } | null = null;
  auto.steps.forEach((s, i) => {
    if (s.kind !== "path") return;
    const path = project.paths.find((p) => p.id === s.id)!;
    if (!isDrawn(path.spec)) {
      problems.push({ step: i, text: `${path.name} isn't drawn yet, so it won't be saved in the auto.` });
      return;
    }
    const start = path.spec.waypoints[0]!;
    const end = path.spec.waypoints.at(-1)!;
    if (last) {
      const gap = Math.hypot(start.xMeters - last.x, start.yMeters - last.y);
      const turned = turn(start.headingRadians, last.heading);
      if (gap > GAP_METERS) problems.push({ step: i, text: `${path.name} starts ${gap.toFixed(1)} m from where ${last.name} ends.` });
      else if (turned > GAP_RADIANS) problems.push({ step: i, text: `${path.name} starts turned ${((turned * 180) / Math.PI).toFixed(0)}° from how ${last.name} ends.` });
    }
    const after = auto.steps[i + 1];
    const next = after?.kind === "path" ? project.paths.find((p) => p.id === after.id)! : null;
    const speed = path.spec.endMetersPerSecond;
    if (!next && speed > 0) problems.push({ step: i, text: `${path.name} ends at ${speed} m/s with no path after it: the robot brakes past its end.` });
    else if (next && Math.abs(next.spec.startMetersPerSecond - speed) > GAP_SPEED) problems.push({ step: i, text: `${path.name} ends at ${speed} m/s but ${next.name} starts at ${next.spec.startMetersPerSecond} m/s.` });
    last = { name: path.name, x: end.xMeters, y: end.yMeters, heading: end.headingRadians };
  });
  return problems;
}

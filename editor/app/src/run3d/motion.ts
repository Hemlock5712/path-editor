// How the robot model's parts move on the Run page. The editor has no robot code to run, so the user says what
// each event does to the model: "intakeOut turns part 3 to 90° in 0.4 s". It is a picture of the mechanism,
// not a check of the command. Kept in this browser, by model (the robot never reads it).

import { createStore } from "../state/store.ts";

export type Axis = "x" | "y" | "z";

export interface Motion {
  readonly id: string;
  /** The event that starts it, or START. */
  readonly event: string;
  /** Which of the model's parts, from 0. */
  readonly part: number;
  readonly kind: "slide" | "turn";
  /** The robot's axes: x forward, y left, z up. */
  readonly axis: Axis;
  /** Where it ends up, from where the CAD has it: metres or degrees. */
  readonly to: number;
  readonly seconds: number;
}

/** Stands for the start of the path: the part is already there when the path begins. */
export const START = "";

export interface FiredEvent {
  readonly name: string;
  readonly t: number;
}

/** A part's place away from where the CAD has it: metres along and degrees about each axis. */
export interface PartOffset {
  readonly slide: Readonly<Record<Axis, number>>;
  readonly turn: Readonly<Record<Axis, number>>;
}

const smooth = (f: number) => f * f * (3 - 2 * f);

/** Where a part is at time t. A motion that starts before the last one finished carries on from where the part is. */
export function partOffset(motions: readonly Motion[], fired: readonly FiredEvent[], part: number, t: number): PartOffset {
  const value = (kind: Motion["kind"], axis: Axis) => {
    const steps = motions
      .filter((m) => m.part === part && m.kind === kind && m.axis === axis)
      .flatMap((m) => (m.event === START ? [{ m, at: -Infinity }] : fired.filter((f) => f.name === m.event && Number.isFinite(f.t)).map((f) => ({ m, at: f.t }))))
      .filter((s) => s.at <= t)
      .sort((a, b) => a.at - b.at);
    let from = 0;
    let last: (typeof steps)[number] | null = null;
    const at = (when: number) => {
      if (!last) return 0;
      const f = last.m.seconds > 0 ? Math.min(1, (when - last.at) / last.m.seconds) : 1;
      return from + (last.m.to - from) * smooth(f);
    };
    for (const s of steps) {
      from = at(s.at);
      last = s;
    }
    return at(t);
  };
  const all = (kind: Motion["kind"]) => ({ x: value(kind, "x"), y: value(kind, "y"), z: value(kind, "z") });
  return { slide: all("slide"), turn: all("turn") };
}

/** How a robot model moves: its motions, and which part carries which (the hood rides on the turret). */
export interface Rig {
  readonly motions: readonly Motion[];
  /** By part: the part that carries it. A part not here is on the chassis. */
  readonly carriedBy: Readonly<Record<number, number>>;
}

export const NO_RIG: Rig = { motions: [], carriedBy: {} };

/** Whether part is on carrier, directly or through others. */
export function rides(rig: Rig, part: number, carrier: number): boolean {
  for (let p: number | undefined = rig.carriedBy[part], n = 0; p !== undefined && n < 32; p = rig.carriedBy[p], n++) if (p === carrier) return true;
  return false;
}

/**
 * What a model starts with until it is edited. The team's 2026 robot: the hood is on the turret, and the intake
 * is a four-bar whose rollers stay level as the links swing out. The angle is by eye, not the robot's setpoint.
 */
const STARTERS: Readonly<Record<string, Rig>> = {
  "2026 Robot": {
    carriedBy: { 1: 0, 4: 2 },
    motions: [
      { id: "links", event: "intakeOut", part: 2, kind: "turn", axis: "y", to: 60, seconds: 0.4 },
      { id: "idler", event: "intakeOut", part: 3, kind: "turn", axis: "y", to: 60, seconds: 0.4 },
      { id: "rollers", event: "intakeOut", part: 4, kind: "turn", axis: "y", to: -60, seconds: 0.4 },
    ],
  },
};

const KEY = "pathEditor.run3d.rigs";

function load(): Record<string, Rig> {
  try {
    const saved: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "{}");
    return saved && typeof saved === "object" ? (saved as Record<string, Rig>) : {};
  } catch {
    return {};
  }
}

/** Each robot model's rig, by the model's name. */
export const rigs = createStore<{ readonly byModel: Readonly<Record<string, Rig>> }>({ byModel: { ...STARTERS, ...load() } });

export function setRig(model: string, rig: Rig): void {
  rigs.set((s) => ({ byModel: { ...s.byModel, [model]: rig } }));
  try {
    localStorage.setItem(KEY, JSON.stringify(rigs.get().byModel));
  } catch {
    // not remembered
  }
}

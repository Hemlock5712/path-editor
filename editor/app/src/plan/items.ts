// What a player shows of a plan: each cycle or route as its legs, drawn and timed, with the names its paths would be saved as.

import { curveNumbers, rust, type PathSpec } from "../../../core/src/index.ts";
import { makeEditorPath, type NamedPoint } from "../model/project.ts";
import type { SimPreview } from "../sim/preview.ts";
import type { Compared } from "./compare.ts";
import type { Cycle, Leg, Route } from "./cycles.ts";
import type { Meeting } from "./conflicts.ts";
import type { Partner } from "./partners.ts";
import type { Spot } from "./spots.ts";
import type { Stop, ViewItem, ViewLeg, ViewRun } from "./wire.ts";
import { overBump } from "./words.ts";

export const curveOf = (spec: PathSpec) => rust().run(curveNumbers(spec.waypoints), (r) => r.myelin_curve());

export const runOf = ({ t, x, y, heading, s, bump }: SimPreview): ViewRun => ({ t, x, y, heading, s, bump });

export const title = (c: Cycle) => `${c.score.name} to ${c.pickup.name}`;

/** "upper middle" → "UpperMiddle". */
const pascal = (name: string) => name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join("");

/** The spots as named points, for drawing, each once. */
export const pointsOf = (spots: readonly Spot[]) =>
  [...new Map(spots.map((s) => [`${s.name} ${s.x} ${s.y}`, s])).values()].map((s, i): NamedPoint => ({ id: `spot-${i}`, name: s.name, x: s.x, y: s.y, heading: s.heading }));

function legItem(l: Leg, then: Stop, save: ViewLeg["save"]): ViewLeg {
  return {
    path: makeEditorPath(save?.name ?? "Again", l.spec, 0),
    curve: curveOf(l.spec),
    analysis: l.analysis,
    run: runOf(l.run),
    seconds: l.run.arriveSeconds,
    note: overBump(l.run, l.bumpLimit),
    then,
    save,
  };
}

const WAITING = { what: "Waiting", short: "Wait" };

/** What a route does at a stop: its own thing, then any waiting. */
function stopOf({ spot, seconds, wait = 0 }: Route["stops"][number]): Stop {
  const does = { ...DOING[spot.kind], seconds };
  if (wait <= 0) return does;
  const waits = { ...WAITING, seconds: wait };
  return seconds <= 0 ? waits : { ...does, seconds: seconds + wait, parts: [does, waits] };
}

const DOING = { score: { what: "Scoring", short: "Score" }, pickup: { what: "Picking up", short: "Pick up" }, point: { what: "Stopped", short: "Stop" } } as const;

export function routeItem(id: string, r: Route, beside?: { readonly title: string; readonly partners: readonly Partner[]; readonly meetings: readonly Meeting[] } & Pick<ViewItem, "whatIf">): ViewItem {
  const known = new Set<Leg>();
  return {
    id,
    title: `from ${r.stops[0]!.spot.name}`,
    note: `${r.seconds.toFixed(2)} s`,
    stops: r.stops.map((s) => s.spot.name),
    ...beside,
    before: stopOf(r.stops[0]!),
    legs: r.legs.map((l, i) => {
      const { spot } = r.stops[i + 1]!;
      const again = known.has(l);
      known.add(l);
      return legItem(l, stopOf(r.stops[i + 1]!), again ? null : { label: `${known.size}. To ${spot.name}`, name: `${pascal(l.from.name)}To${pascal(l.to.name)}` });
    }),
  };
}

/** A comparison's routes to play. Its paths are for comparing, so none is offered for saving. */
export function whatIfItems({ comparison, played }: Compared): ViewItem[] {
  return played.map(({ id, title, route, setup, parked, row, column }) => {
    const { before, ...item } = routeItem(id, route);
    // a trip to a pickup starts at its score, whose time is at the end
    return {
      ...item,
      ...(comparison.job !== "pickups" && before ? { before } : {}),
      title,
      whatIf: { row, column, robot: setup.robot, parked },
      legs: item.legs.map((l) => ({ ...l, save: null })),
    };
  });
}

/** Autos run together, each as it was tracked: nothing of ours is driven. */
export const trackedItem = (id: string, title: string, note: string, partners: readonly Partner[], meetings: readonly Meeting[]): ViewItem => ({ id, title, note, partners, meetings, legs: [] });

export function cycleItem(id: string, c: Cycle, stops: { pickup: number; score: number }, note: string): ViewItem {
  const leg = (l: Leg, what: string, short: string, seconds: number, label: string, name: string) => legItem(l, { what, short, seconds }, { label, name });
  return {
    id,
    title: title(c),
    note,
    legs: [
      leg(c.out, "Picking up", "Pick up", stops.pickup, "To the pickup", `${pascal(c.score.name)}To${pascal(c.pickup.name)}`),
      leg(c.back, "Scoring", "Score", stops.score, "Back to score", `${pascal(c.pickup.name)}To${pascal(c.score.name)}`),
    ],
  };
}

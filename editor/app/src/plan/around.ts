// Plans our route round partners' autos: which spots, which way and where to wait.
//
// With nothing else moving, the quickest way to a stop is all that later stops need (cycles.ts). With partners moving it
// isn't: getting there sooner can mean standing there as one drives through, and a slower way can miss it. So this keeps the
// best way to be done at each place by each twentieth of a second, where best is the least time touching, then the least time
// it could touch, and it may wait at any stop. Every way is a path the planner made, driven in simulation as any other.

import { LOOK, meetingsOf, partnersMeet, routePose, Tracked, watchSeconds, type Meeting, type Pose } from "./conflicts.ts";
import { autoThrough, countsAs, firstPickupAt, inMiddle, inTime, MIDDLE_WORTH, MOST_TRIPS, Planning, poseOf, routesThrough, type Leg, type Legs, type Route, type RouteStop, type Setup } from "./cycles.ts";
import { emptied, fuelOf, goneTo, halfFull, holding, loadAt, NO_LOADS, secondsFor, USUAL_HOPPER, type Loads } from "./fuel.ts";
import { mirrorPartner, partnersEnd, type Partner } from "./partners.ts";
import type { Spot } from "./spots.ts";
import { freeStarts, fromLine } from "./startLine.ts";

/** What to drive: the stops given, or the auto that picks up the most fuel in the time. */
export type Goal =
  | { readonly kind: "stops"; readonly stops: readonly RouteStop[] }
  | { readonly kind: "auto"; readonly score: readonly Spot[]; readonly pickup: readonly Spot[]; readonly seconds: { readonly score: number; readonly pickup: number }; readonly limit: number; /** Its first pickup needn't be in the middle. */ readonly anyFirst?: boolean; /** Fuel it holds. The seconds are for that much. */ readonly hopper?: number; /** And starts with. */ readonly preload?: number };

/** A route, and how it gets on with the partners. */
export interface Option {
  readonly route: Route;
  readonly meetings: readonly Meeting[];
  /** Seconds it touches a partner, if they are as they were tracked, and seconds it only could. */
  readonly touching: number;
  readonly near: number;
  readonly pickups: number;
  /** Picked up by an auto; 0 for one that isn't done in its time, and for given stops, which aren't ranked by it. */
  readonly fuel: number;
}

/** Our routes beside the partners, each run as shown or mirrored. */
export interface Mix {
  readonly partners: readonly Partner[];
  /** The two partners with each other; null with one. */
  readonly between: Meeting | null;
  /** The one that scores most: the most fuel of those that don't touch a partner that is where it was tracked. */
  readonly best: Option;
  /** Sure to keep clear where the best isn't; or else there sooner, and could touch. */
  readonly other: Option | null;
}

/** A plan that could work with any number of ways between two places. */
export interface Ways extends Legs {
  ways(from: Spot, to: Spot): readonly Leg[];
}

/** The times planned with are this far apart, seconds, and this many looks. */
const TICK = LOOK;
const PER_TICK = Math.round(TICK / LOOK);
/** One touch counts for more than any number of could-touches. */
const SURE = 1e6;
/** Could-touches this close are the same, looks: half a second. */
const SAME_LOOKS = 10;
/** Room after the partners are done to finish in, seconds, over what the route takes alone. */
const SPARE = 10;
/** What is tried for a last load there is no time to make a whole one, of a full one; filled() tops it up. */
const LAST_LOADS = [0.75, 0.5, 0.25];
/** Less than this isn't quicker, seconds. */
const WORTH = 0.1;

const ticks = (seconds: number) => Math.ceil(seconds / TICK - 1e-6);

/** What it costs to be somewhere among the partners. Kept: the same drives are asked about again and again. */
class Cost {
  private readonly tracked: readonly Tracked[];
  /** The look the last partner stands still from. */
  readonly still: number;
  private readonly drives = new Map<Leg, Float64Array>();
  private readonly stands = new Map<Spot, Float64Array>();
  private readonly poses = new Map<Leg, readonly Pose[]>();

  constructor(partners: readonly Partner[], private readonly robot: Setup["robot"]) {
    this.tracked = partners.map((p) => new Tracked(p));
    this.still = Math.max(0, ...this.tracked.map((t) => t.last));
  }

  at(look: number, pose: Pose): number {
    let cost = 0;
    for (const t of this.tracked) {
      const level = t.level(look, pose, this.robot);
      cost += level === 2 ? SURE : level;
    }
    return cost;
  }

  /** Driving a leg from a tick on. */
  drive(leg: Leg, tick: number): number {
    const last = Math.ceil(this.still / PER_TICK);
    let costs = this.drives.get(leg);
    if (!costs) this.drives.set(leg, (costs = new Float64Array(last + 1).fill(-1)));
    const k = Math.min(tick, last);
    if (costs[k]! < 0) {
      let poses = this.poses.get(leg);
      if (!poses) {
        const pose = routePose({ stops: [{ spot: leg.from, seconds: 0 }, { spot: leg.to, seconds: 0 }], legs: [leg] });
        this.poses.set(leg, (poses = Array.from({ length: Math.ceil(leg.run.arriveSeconds / LOOK) }, (_, i) => pose(i * LOOK))));
      }
      let cost = 0;
      for (let i = 0; i < poses.length; i++) cost += this.at(k * PER_TICK + i, poses[i]!);
      costs[k] = cost;
    }
    return costs[k]!;
  }

  /** Standing at a spot, from one look up to another. */
  stand(s: Spot, from: number, to: number): number {
    if (to <= from) return 0;
    let sums = this.stands.get(s);
    if (!sums) {
      sums = new Float64Array(this.still + 2);
      for (let i = 0; i <= this.still; i++) sums[i + 1] = sums[i]! + this.at(i, s);
      this.stands.set(s, sums);
    }
    const last = this.still + 1;
    const upTo = (i: number) => (i <= last ? sums[i]! : sums[last]! + (i - last) * (sums[last]! - sums[last - 1]!));
    return upTo(to) - upTo(from);
  }

  /** A whole route, until it and the partners are done. */
  route(r: Route, partners: readonly Partner[]): number {
    const pose = routePose(r);
    let cost = 0;
    for (let i = 0; i * LOOK <= watchSeconds(r, partners); i++) cost += this.at(i, pose(i * LOOK));
    return cost;
  }
}

type Stopped = Route["stops"][number];

/** The best way to be done at one place by every tick. */
interface Node {
  /** It scored what it starts with before its first pickup. */
  readonly scored: boolean;
  /** What it has picked up. */
  readonly loads: Loads;
  readonly stop: Stopped;
  readonly been: readonly string[];
  /** By tick; Infinity where it can't be. */
  readonly cost: Float64Array;
  /** How it got to be done there at a tick: null when it was done before, and waited. */
  readonly how: (readonly [from: Node, left: number, leg: Leg] | null)[];
}

const nodeOf = (stop: Stopped, been: readonly string[], count: number, scored = false, loads = NO_LOADS): Node => ({ stop, been, scored, loads, cost: new Float64Array(count).fill(Infinity), how: Array<null>(count).fill(null) });

/** Having been done there for a while is a way to be there still. */
function waitOn(node: Node, cost: Cost): void {
  for (let t = 1; t < node.cost.length; t++) {
    const waited = node.cost[t - 1]! + cost.stand(node.stop.spot, (t - 1) * PER_TICK, t * PER_TICK);
    // the same cost: better there early and waiting than coming later
    if (waited > node.cost[t]! || waited === Infinity) continue;
    node.cost[t] = waited;
    node.how[t] = null;
  }
}

function routeTo(node: Node, tick: number): Route {
  const stops: (Stopped & { wait: number })[] = [];
  const legs: Leg[] = [];
  let [n, left]: [Node, number] = [node, tick];
  for (;;) {
    let done = left;
    while (done > 0 && !n.how[done] && n.cost[done - 1]! < Infinity) done--;
    const how = n.how[done];
    const ready = how ? how[1] * TICK + how[2].run.arriveSeconds + n.stop.seconds : n.stop.seconds;
    // it waits for nothing at the end
    stops.unshift({ ...n.stop, wait: n === node ? 0 : Math.max(0, left * TICK - ready) });
    if (!how) break;
    legs.unshift(how[2]);
    [n, left] = [how[0], how[1]];
  }
  return timed(stops, legs);
}

function timed(stops: readonly (Stopped & { readonly wait: number })[], legs: readonly Leg[]): Route {
  const driveSeconds = legs.reduce((sum, l) => sum + l.run.arriveSeconds, 0);
  return {
    stops: stops.map(({ wait, ...s }) => (wait > 1e-6 ? { ...s, wait } : s)),
    legs,
    driveSeconds,
    seconds: driveSeconds + stops.reduce((sum, s) => sum + s.seconds + s.wait, 0),
  };
}

/** The same route with no wait longer than it has to be: the search waits out the rest of each tick. */
function tightened(route: Route, cost: Cost, partners: readonly Partner[]): Route {
  const most = cost.route(route, partners);
  let best = route;
  for (const i of route.stops.keys()) {
    const waits = best.stops.map((s) => s.wait ?? 0);
    for (let w = 0; w < waits[i]! - 1e-9; w += LOOK) {
      const tried = timed(best.stops.map((s, k) => ({ ...s, wait: k === i ? w : waits[k]! })), best.legs);
      if (cost.route(tried, partners) > most) continue;
      best = tried;
      break;
    }
  }
  return best;
}

const hopperOf = (goal: Goal) => (goal.kind === "auto" ? (goal.hopper ?? USUAL_HOPPER) : USUAL_HOPPER);
const preloadOf = (goal: Goal) => (goal.kind === "auto" ? (goal.preload ?? 0) : 0);
const picksUp = (goal: Goal, route: Route, gone = NO_LOADS) => (goal.kind === "auto" ? fuelOf(route, hopperOf(goal), gone, preloadOf(goal)) : 0);
/** What counts of that: nothing when it isn't done in its time. */
const fuelFor = (goal: Goal, route: Route, gone = NO_LOADS) => (goal.kind === "auto" && !inTime(route, goal.limit) ? 0 : picksUp(goal, route, gone));

/** One with a last load cut short, with as much more in it as there is time for and keeps as clear. */
function filled(route: Route, goal: Goal, cost: Cost, partners: readonly Partner[], gone: Loads): Route {
  const at = route.stops.map((s) => s.most !== undefined).lastIndexOf(true);
  if (goal.kind !== "auto" || at < 0) return route;
  const [grabs, shoots] = [goal.seconds.pickup / hopperOf(goal), goal.seconds.score / hopperOf(goal)];
  const clear = cost.route(route, partners);
  let best = route;
  for (;;) {
    const more = timed(best.stops.map((s, i) => ({ ...s, wait: s.wait ?? 0, ...(i === at ? { most: s.most! + 1, seconds: s.seconds + grabs } : i === at + 1 ? { seconds: s.seconds + shoots } : {}) })), best.legs);
    if (more.seconds > goal.limit || fuelFor(goal, more, gone) <= fuelFor(goal, best, gone) || cost.route(more, partners) > clear) return best;
    best = more;
  }
}
const pickupsIn = (r: Route) => r.stops.filter((s) => s.spot.kind === "pickup").length;

function optionOf(route: Route, goal: Goal, setup: Setup, partners: readonly Partner[]): Option {
  const meetings = meetingsOf(route, setup.robot, partners);
  const total = (sure: boolean) => meetings.reduce((sum, m) => sum + m.touches.reduce((s, t) => s + (t.sure === sure ? t.to - t.from + LOOK : 0), 0), 0);
  return { route, meetings, touching: total(true), near: total(false), pickups: pickupsIn(route), fuel: fuelFor(goal, route, goneTo(partners)) };
}

interface End {
  readonly node: Node;
  readonly tick: number;
  readonly cost: number;
  readonly fuel: number;
}

/** The tick it is done at its first pickup. */
function firstPickup(end: End): number {
  let [n, left, first]: [Node, number, number] = [end.node, end.tick, 0];
  for (;;) {
    while (left > 0 && !n.how[left] && n.cost[left - 1]! < Infinity) left--;
    if (n.stop.spot.kind === "pickup") first = left;
    const how = n.how[left];
    if (!how) return first;
    [n, left] = [how[0], how[1]];
  }
}

/** The ways through the stops worth choosing from for one mix of partners: the clearest, the most fuel, the quickest. `preferring`: near ties go to the trench. */
function around(plan: Ways, goal: Goal, stopsOf: readonly RouteStop[], setup: Setup, once: boolean, partners: readonly Partner[], alone: Route, preferring = true, late = false): readonly Option[] {
  const cost = new Cost(partners, setup.robot);
  // in nobody's way as it is: nothing is quicker
  const gone = goneTo(partners);
  if (cost.route(alone, partners) === 0 && picksUp(goal, alone, gone) === picksUp(goal, alone)) return [optionOf(alone, goal, setup, partners)];
  const limit = goal.kind === "auto" ? goal.limit : Infinity;
  // an auto that is done after its time is only looked at when none is done in it
  const count = goal.kind === "auto" && !late ? ticks(limit) + 1 : ticks(Math.max(alone.seconds, goal.kind === "auto" ? limit : 0) + partnersEnd(partners) + SPARE);
  const counts = (s: Spot) => once && s.kind !== "score";

  let layer = new Map<string, Node>();
  for (const stop of stopsOf[0]!) {
    if (!plan.fits(stop.spot)) continue;
    const shoots = goal.kind === "auto" && stop.spot.kind === "score";
    const begun = shoots ? secondsFor(preloadOf(goal), stop.seconds, hopperOf(goal)) : stop.seconds;
    const node = nodeOf({ spot: stop.spot, seconds: begun }, counts(stop.spot) ? [poseOf(stop.spot)] : [], count, false, holding(gone, shoots ? 0 : preloadOf(goal)));
    const ready = ticks(begun);
    if (ready < count) node.cost[ready] = cost.stand(stop.spot, 0, ready * PER_TICK);
    waitOn(node, cost);
    layer.set(poseOf(stop.spot), node);
  }

  const ends: End[] = [];
  /** Every way to be done for good now, staying there as the partners go on. */
  const finish = (within: number) => {
    for (const node of layer.values()) {
      for (let t = 0; t < count && t * TICK < within - 1e-6; t++) {
        if (node.how[t] && node.cost[t]! < Infinity) ends.push({ node, tick: t, fuel: goal.kind === "auto" ? node.loads.fuel : 0, cost: node.cost[t]! + cost.stand(node.stop.spot, t * PER_TICK, Math.max(cost.still + 1, t * PER_TICK)) });
      }
    }
  };
  /** Every drive from one set of stops to the next. Ways that scored first are kept apart, to choose between at the end. */
  const extend = (layer: ReadonlyMap<string, Node>, choices: RouteStop, made: Map<string, Node>, scoring = false, most?: number) => {
    for (const from of layer.values()) {
      for (const choice of choices) {
        const { spot } = choice;
        const here = poseOf(spot);
        if (!plan.fits(spot) || poseOf(from.stop.spot) === here || from.been.includes(here)) continue;
        const been = counts(spot) ? [...from.been, here].sort() : from.been;
        const scored = scoring || from.scored;
        const collects = goal.kind === "auto" && spot.kind !== "score";
        const loads = collects ? loadAt(from.loads, spot, hopperOf(goal), most) : goal.kind === "auto" ? emptied(from.loads) : from.loads;
        // nothing left there
        if (collects && loads === from.loads) continue;
        const moved = collects ? loads.fuel - from.loads.fuel : from.loads.aboard;
        const stop: Stopped = { spot, seconds: goal.kind === "auto" ? secondsFor(moved, choice.seconds, hopperOf(goal)) : choice.seconds, ...(collects && most !== undefined && { most: moved }) };
        const key = `${here} ${been.join(" ")}${scored ? " scored" : ""} ${loads.key} ${moved}`;
        let node = made.get(key);
        if (!node) made.set(key, (node = nodeOf(stop, been, count, scored, loads)));
        for (const leg of plan.ways(from.stop.spot, stop.spot)) {
          const arrives = Math.ceil(leg.run.arriveSeconds / LOOK);
          const takes = ticks((preferring ? countsAs(leg, setup) : leg.run.arriveSeconds) + stop.seconds);
          for (let t = 0; t + takes < count; t++) {
            const so = from.cost[t]!;
            if (so >= node.cost[t + takes]!) continue;
            const total = so + cost.drive(leg, t) + cost.stand(stop.spot, t * PER_TICK + arrives, (t + takes) * PER_TICK);
            if (total >= node.cost[t + takes]!) continue;
            node.cost[t + takes] = total;
            node.how[t + takes] = [from, t, leg];
          }
        }
      }
    }
  };
  const next = (choices: RouteStop, scoringFirst?: RouteStop, most?: number) => {
    const made = new Map<string, Node>();
    extend(layer, choices, made, false, most);
    if (scoringFirst) {
      const scored = new Map<string, Node>();
      extend(layer, scoringFirst, scored, true);
      for (const node of scored.values()) waitOn(node, cost);
      extend(scored, choices, made, false, most);
    }
    for (const node of made.values()) waitOn(node, cost);
    layer = made;
  };

  if (goal.kind === "stops") {
    for (const s of stopsOf.slice(1)) next(s);
    finish(Infinity);
  } else {
    const [grab, shoot] = [goal.pickup.map((spot) => ({ spot, seconds: goal.seconds.pickup })), goal.score.map((spot) => ({ spot, seconds: goal.seconds.score }))];
    // in the middle first where the quickest alone is
    const middle = goal.anyFirst ? [] : inMiddle(alone.stops.slice(1, 2).map((s) => s.spot));
    const first = middle.length > 0 ? inMiddle(goal.pickup).map((spot) => ({ spot, seconds: goal.seconds.pickup })) : grab;
    // a robot that starts at a score does it there
    const starts = stopsOf[0]!.every((s) => s.spot.kind !== "score");
    for (let trips = 1; trips <= MOST_TRIPS && layer.size > 0; trips++) {
      const sofar = layer;
      const trip = (most?: number) => {
        layer = sofar;
        if (trips === 1) next(first, starts ? shoot : undefined, most);
        else next(grab, undefined, most);
        next(shoot);
        finish(limit);
      };
      const before = ends.length;
      // no time for another whole load: some of one
      for (const part of LAST_LOADS) {
        trip(Math.max(1, Math.round(part * hopperOf(goal))));
        if (ends.length > before) break;
      }
      const some = ends.length;
      trip();
      // not even one trip fits: that one trip, as without partners
      if (trips === 1 && ends.length === 0) {
        if (!late) return around(plan, goal, stopsOf, setup, once, partners, alone, preferring, true);
        finish(Infinity);
      }
      if (ends.length === some) break;
    }
  }
  if (ends.length === 0) return [];

  const sooner = (a: End, b: End) => b.fuel - a.fuel || a.tick - b.tick || a.cost - b.cost;
  const crowded = halfFull(preloadOf(goal), hopperOf(goal));
  const sureIn = (e: End) => Math.floor(e.cost / SURE);
  const least = Math.min(...ends.map(sureIn));
  const safest = ends.filter((e) => sureIn(e) === least);
  const best = (of: readonly End[]) => {
    const [straight, scored] = [false, true].map((first) => of.filter((e) => e.node.scored === first).reduce<End | null>((a, b) => (a && sooner(a, b) <= 0 ? a : b), null));
    if (!straight || !scored) return (straight ?? scored)!;
    if (crowded) return sooner(straight, scored) <= 0 ? straight : scored;
    if (straight.fuel > scored.fuel) return straight;
    // more fuel for the room it makes isn't worth being there later: teams go straight there
    // with time to wait out anyway, it scores what it starts with: only where that gets it to its first pickup no later
    const no = (later: number) => later * TICK <= WORTH + 1e-9;
    return no(firstPickup(scored) - firstPickup(straight)) && no(scored.tick - straight.tick) ? scored : straight;
  };
  /** The best of those near them for the least time. */
  const clearest = (of: readonly End[]) => {
    const fewest = Math.min(...of.map((e) => e.cost));
    return best(of.filter((e) => e.cost <= (fewest === 0 ? 0 : fewest + SAME_LOOKS)));
  };
  const most = Math.max(...safest.map((e) => e.fuel));
  const picked = new Set([clearest(safest), clearest(safest.filter((e) => e.fuel === most)), best(safest)]);
  return [...picked].map((e) => optionOf(filled(tightened(routeTo(e.node, e.tick), cost, partners), goal, cost, partners, gone), goal, setup, partners));
}

/** Whether `a` is the better: not touching a partner as tracked, then the most fuel, then clear of them, then the middle first, then time. */
function betterOption(a: Option, b: Option, goal: Goal): number {
  const aside = ({ route }: Option) => {
    const first = route.stops.slice(1).find((s) => s.spot.kind === "pickup");
    return Number(first !== undefined && inMiddle([first.spot]).length === 0);
  };
  // a fuel or two is less than these numbers can tell
  // and scoring what it starts with first only makes room for that much, as it gets there later
  const scored = ({ route }: Option) => Number(goal.kind === "auto" && !halfFull(preloadOf(goal), hopperOf(goal)) && route.stops[0]!.spot.kind !== "score" && route.stops[1]?.spot.kind === "score");
  const worth = (o: Option) => o.fuel - aside(o) * MIDDLE_WORTH - scored(o) * preloadOf(goal);
  return differs(a.touching, b.touching) || worth(b) - worth(a) || Number(a.near > 0) - Number(b.near > 0) || aside(a) - aside(b) || scored(a) - scored(b) || a.route.seconds - b.route.seconds;
}

const differs = (x: number, y: number) => (Math.abs(x - y) > 1e-6 ? x - y : 0);

function pick(options: readonly Option[], goal: Goal): Pick<Mix, "best" | "other"> | null {
  const [best, ...rest] = [...options].sort((a, b) => betterOption(a, b, goal));
  if (!best) return null;
  if (best.touching > 0) return { best, other: null };
  const safe = rest.filter((o) => o.touching === 0);
  const sooner = (o: Option) => (firstPickupAt(o.route) ?? Infinity) < (firstPickupAt(best.route) ?? Infinity) - WORTH || (o.fuel === best.fuel && o.route.seconds < best.route.seconds - WORTH);
  return { best, other: (best.near > 0 ? safe.find((o) => o.near === 0) : undefined) ?? safe.find(sooner) ?? null };
}

/** Each partner as shown and mirrored, all together; as they are given first. */
function mixesOf(partners: readonly Partner[]): (readonly Partner[])[] {
  return partners.reduce<(readonly Partner[])[]>((mixes, p) => mixes.flatMap((m) => [[...m, p], [...m, mirrorPartner(p)]]), [[]]);
}

export interface Around {
  /** Best first. */
  readonly mixes: readonly Mix[];
  /** The quickest route with nobody else on the field, from the same places on the line. */
  readonly alone: Route;
  /** Our robot drives to its first stop from the line, as that stop isn't on it. */
  readonly addedStart: boolean;
  readonly failed: readonly string[];
}

/** Whether `a` is the better mix: partners that keep clear of each other, then the better of our routes. */
function better(a: Mix, b: Mix, goal: Goal): number {
  const sure = (m: Mix) => m.between?.touches.reduce((s, t) => s + (t.sure ? t.to - t.from + LOOK : 0), 0) ?? 0;
  return (
    differs(sure(a), sure(b)) ||
    betterOption(a.best, b.best, goal)
  );
}

/** Our best routes beside the partners. `tryMirrored`: with each of them as given and mirrored. Throws where there is no route at all. */
export function planAround(goal: Goal, given: readonly Partner[], setup: Setup, once: boolean, tryMirrored = false): Around {
  const plan = new Planning(setup);
  try {
    return aroundWith(plan, goal, given, setup, once, tryMirrored);
  } finally {
    plan.close();
  }
}

export function aroundWith(plan: Ways, goal: Goal, given: readonly Partner[], setup: Setup, once: boolean, tryMirrored = false): Around {
  const { robot, field } = setup;
  const at = (spots: readonly Spot[], seconds: number) => spots.map((spot) => ({ spot, seconds }));
  const stopsFrom = (starts: readonly Spot[]): readonly RouteStop[] =>
    goal.kind === "stops" ? fromLine(goal.stops, starts, robot, field) : [starts.length > 0 ? at(starts, 0) : at(goal.score, goal.seconds.score)];
  const everywhere = stopsFrom(freeStarts(robot, field, []));
  const alone = (goal.kind === "stops" ? routesThrough(plan, everywhere, once) : autoThrough(plan, goal.score, goal.pickup, goal.seconds, goal.limit, once, everywhere[0], goal.anyFirst, goal.hopper, goal.preload).routes)[0];
  if (!alone) throw new Error(`No route works, partners or not. ${[...new Set(plan.failed)].join(". ")}`);

  const mixes = (tryMirrored ? mixesOf(given) : [given]).flatMap((partners): Mix[] => {
    const starts = stopsFrom(freeStarts(robot, field, partners));
    const first = around(plan, goal, starts, setup, once, partners, alone);
    // what it takes to prefer the trench in a near tie mustn't cost a load at the very end
    const short = setup.robot.bump?.cornerFirst && !first.some((o) => o.touching === 0 && o.fuel >= fuelFor(goal, alone));
    const options = short ? [...first, ...around(plan, goal, starts, setup, once, partners, alone, false)] : first;
    // with the middle first costing fuel, or a clear way, it may go elsewhere first
    const asGood = options.some((o) => o.touching === 0 && o.near === 0 && o.fuel >= fuelFor(goal, alone) - MIDDLE_WORTH);
    const found = pick(goal.kind === "auto" && !goal.anyFirst && !asGood ? [...options, ...around(plan, { ...goal, anyFirst: true }, starts, setup, once, partners, alone)] : options, goal);
    return found ? [{ partners, between: partners.length === 2 ? partnersMeet(partners[0]!, partners[1]!) : null, ...found }] : [];
  });
  if (mixes.length === 0) throw new Error(`No route works. ${[...new Set(plan.failed)].join(". ")}`);
  return { mixes: mixes.sort((a, b) => better(a, b, goal)), alone, addedStart: goal.kind === "stops" && everywhere.length > goal.stops.length, failed: [...new Set(plan.failed)] };
}

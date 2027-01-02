// A whole alliance's autos, planned together: some robots run the auto they were scouted with, and the rest get a new one.
//
// Planning every robot at once is too much to search. So each is planned by itself round the ones before it (around.ts), in
// every order, and then each again round all the others while that makes the alliance better. That finds a good set, not one
// proven to be the best.

import { aroundWith, type Goal, type Option, type Ways } from "./around.ts";
import { LOOK, meetingsOf, partnersMeet, routePose, type Meeting } from "./conflicts.ts";
import { inTime, Planning, poseOf, type Leg, type Route, type Setup } from "./cycles.ts";
import { goneTo, secondsFor, takenOn } from "./fuel.ts";
import { reachOf } from "./intake.ts";
import type { Partner } from "./partners.ts";
import { MAY_BE_OFF, TIMES_AS_LONG, type Tool } from "./pathTools.ts";
import type { Spot } from "./spots.ts";

/** Whether a robot gets through a trench or over a bump. */
export type Can = "yes" | "no" | "unsure";

/** A robot to plan an auto for. */
export interface Member {
  readonly name: string;
  readonly setup: Setup;
  readonly tool: Tool;
  /** "unsure" is planned as yes, and said. */
  readonly trench: Can;
  readonly bump: Can;
  readonly hopper: number;
  readonly preload: number;
  /** For a full load. */
  readonly seconds: { readonly score: number; readonly pickup: number };
  readonly score: readonly Spot[];
  readonly pickup: readonly Spot[];
}

/** One planned robot's auto among the rest. */
export interface Planned {
  readonly member: Member;
  readonly route: Route;
  /** Scored in all, with what it starts with; 0 when it isn't done in the time. */
  readonly fuel: number;
  readonly late: boolean;
  /** As the others see it. */
  readonly robot: Partner;
}

export interface Together {
  /** In the order given. */
  readonly planned: readonly Planned[];
  /** Every two robots, the fixed ones too. */
  readonly meetings: readonly Meeting[];
  /** Seconds any two touch as planned and tracked, and seconds they only could. */
  readonly touching: number;
  readonly near: number;
  /** Scored by the planned robots in the time. */
  readonly fuel: number;
  readonly failed: readonly string[];
  /** Orders tried, of how many: fewer when time ran out. */
  readonly orders: { readonly tried: number; readonly of: number };
}

/** A robot's ways to drive: only those it can, and as long as they take with its path tool. */
export class Able implements Ways {
  private readonly kept = new Map<string, readonly Leg[]>();
  readonly fits: Ways["fits"];
  readonly failed: string[];

  constructor(private readonly plan: Ways, private readonly member: Pick<Member, "trench" | "bump" | "tool">) {
    this.fits = plan.fits;
    this.failed = plan.failed;
  }

  private can = (l: Leg) => !l.crosses.some((c) => this.member[c] === "no");

  private readonly slowed = new Map<Leg, Leg>();
  private slow(l: Leg): Leg {
    const k = TIMES_AS_LONG[this.member.tool];
    if (k === 1) return l;
    let made = this.slowed.get(l);
    if (!made) this.slowed.set(l, (made = { ...l, run: { ...l.run, t: l.run.t.map((t) => t * k), arriveSeconds: l.run.arriveSeconds * k } }));
    return made;
  }

  leg(from: Spot, to: Spot): Leg | null {
    const quickest = this.plan.leg(from, to);
    if (!quickest) return null;
    return this.can(quickest) ? this.slow(quickest) : (this.ways(from, to)[0] ?? null);
  }

  ways(from: Spot, to: Spot): readonly Leg[] {
    const key = `${poseOf(from)} ${poseOf(to)}`;
    let ways = this.kept.get(key);
    if (!ways) this.kept.set(key, (ways = this.plan.ways(from, to).filter(this.can).sort((a, b) => a.run.arriveSeconds - b.run.arriveSeconds).map((l) => this.slow(l))));
    return ways;
  }
}

/** A planned robot as another sees it: where it is, for how long, and what it takes. */
function seenAs(member: Member, route: Route, takes: Record<string, number>): Partner {
  const pose = routePose(route);
  const reach = reachOf(member.setup.robot);
  const count = Math.ceil(route.seconds / (2 * LOOK));
  return {
    name: member.name,
    mirrored: false,
    path: Array.from({ length: Math.max(2, count + 1) }, (_, i) => {
      const { x, y } = pose(i * 2 * LOOK);
      return { t: i * 2 * LOOK, x, y, off: MAY_BE_OFF[member.tool] };
    }),
    // about its centre, so as long again at the other end
    lengthMeters: 2 * Math.max(reach.frontMeters, reach.backMeters),
    widthMeters: 2 * Math.max(reach.leftMeters, reach.rightMeters),
    fuel: [],
    takes,
  };
}

/** With room for how far `member` itself may be off too. */
const roomier = (robots: readonly Partner[], { tool }: Member) => robots.map((r): Partner => ({ ...r, path: r.path.map((p) => ({ ...p, off: p.off + MAY_BE_OFF[tool] })) }));

/** Every order of the first `n` whole numbers. */
const orders = (n: number): number[][] => (n === 0 ? [[]] : orders(n - 1).flatMap((o) => Array.from({ length: n }, (_, i) => [...o.slice(0, i), n - 1, ...o.slice(i)])));

/** Times every robot is planned again round the others, at most. */
const MOST_ROUNDS = 3;

/**
 * The autos for `members` beside `fixed`. First no two robots touching, then the most fuel the alliance scores, then the
 * least time any only could touch, then time. `keepClear`: never near enough to, where there is a way, before fuel.
 * `mostSeconds`: starts on nothing more after this long, once it has something.
 */
export function planTogether(members: readonly Member[], fixed: readonly Partner[], limit: number, waysOf: (m: Member) => Ways, keepClear = false, mostSeconds = Infinity): Together {
  const began = Date.now();
  const late = () => Date.now() - began > mostSeconds * 1000;
  const ways = members.map((m) => new Able(waysOf(m), m));
  const known = new Map<string, Planned>();
  const ids = new Map<Planned, number>();

  /** The best for one robot round the others, the same others asked about once. */
  const planOne = (i: number, others: readonly Planned[]): Planned => {
    const member = members[i]!;
    const key = `${i}: ${others.map((o) => ids.get(o)).sort().join()}`;
    let made = known.get(key);
    if (made) return made;
    const goal: Goal = { kind: "auto", score: member.score, pickup: member.pickup, seconds: member.seconds, limit, hopper: member.hopper, preload: member.preload };
    const beside = [...fixed, ...others.map((o) => o.robot)];
    const room = roomier(beside, member);
    const by = (g: Goal): Option | null => {
      try {
        const { best, other } = aroundWith(ways[i]!, g, room, member.setup, false).mixes[0]!;
        return keepClear && other?.near === 0 ? other : best;
      } catch (e) {
        why = e instanceof Error ? e.message : String(e);
        return null;
      }
    };
    let why = "";
    let found = by(goal);
    // with nothing left to pick up, no time to, or no way to without touching one: it scores what it starts with and stays there
    const late = (o: Option) => !inTime(o.route, limit);
    if (!found || found.touching > 0 || late(found)) {
      const only = by({ kind: "stops", stops: [member.score.map((spot) => ({ spot, seconds: secondsFor(member.preload, member.seconds.score, member.hopper) }))] });
      if (only && (!found || only.touching < found.touching || (only.touching <= found.touching && late(found) && !late(only)))) found = only;
    }
    if (!found) throw new Error(`No auto for ${member.name}: ${why}`);
    const { route } = found;
    const takes = takenOn(route, member.hopper, goneTo(beside), member.preload);
    made = { member, route, late: late(found), fuel: late(found) ? 0 : member.preload + Object.values(takes).reduce((a, b) => a + b, 0), robot: seenAs(member, route, takes) };
    known.set(key, made);
    ids.set(made, ids.size);
    return made;
  };

  const pairs = new Map<string, Meeting>();
  const meet = (a: Planned, b: Planned | Partner): Meeting => {
    const key = `${ids.get(a)} ${"robot" in b ? ids.get(b) : b.name}`;
    let m = pairs.get(key);
    if (!m) {
      const [met] = meetingsOf(a.route, a.member.setup.robot, roomier(["robot" in b ? b.robot : b], a.member));
      pairs.set(key, (m = { ...met!, with: `${a.member.name} and ${met!.with}` }));
    }
    return m;
  };
  const between = fixed.flatMap((a, i) => fixed.slice(i + 1).map((b) => partnersMeet(a, b)));
  const judge = (planned: readonly Planned[]): Omit<Together, "failed" | "orders"> => {
    const meetings = [...planned.flatMap((a, i) => [...planned.slice(i + 1), ...fixed].map((b) => meet(a, b))), ...between];
    const total = (sure: boolean) => meetings.reduce((sum, m) => sum + m.touches.reduce((s, t) => s + (t.sure === sure ? t.to - t.from + LOOK : 0), 0), 0);
    return { planned, meetings, touching: total(true), near: total(false), fuel: planned.reduce((sum, p) => sum + p.fuel, 0) };
  };
  type Judged = ReturnType<typeof judge>;
  const differs = (x: number, y: number) => (Math.abs(x - y) > 1e-6 ? x - y : 0);
  const seconds = (j: Judged) => j.planned.reduce((sum, p) => sum + p.route.seconds, 0);
  const better = (a: Judged, b: Judged) =>
    differs(a.touching, b.touching) || (keepClear ? Number(a.near > 0) - Number(b.near > 0) : 0) || differs(b.fuel, a.fuel) || differs(a.near, b.near) || differs(seconds(a), seconds(b));

  let best: Judged | null = null;
  // the biggest loads choose first in the first one, in case there is no time for more: each of theirs counts for most
  const smallest = [...members.keys()].sort((a, b) => members[a]!.hopper - members[b]!.hopper);
  const all = orders(members.length).map((order) => order.map((i) => smallest[i]!));
  let tried = 0;
  for (const order of all) {
    if (best && late()) break;
    tried++;
    const made: Planned[] = [];
    for (const i of order) made[i] = planOne(i, made.filter((p) => p !== undefined));
    const judged = judge(made);
    if (!best || better(judged, best) < 0) best = judged;
  }
  for (let round = 0; round < MOST_ROUNDS && !late(); round++) {
    const before: Judged = best!;
    for (const i of members.keys()) {
      if (late()) break;
      const now: readonly Planned[] = best!.planned;
      const judged = judge(now.map((p, k) => (k === i ? planOne(i, now.filter((_, j) => j !== i)) : p)));
      if (better(judged, best!) < 0) best = judged;
    }
    if (best === before) break;
  }
  return { ...best!, orders: { tried, of: all.length }, failed: [...new Set(ways.flatMap((w) => w.failed))] };
}

/** The same with Myelin's planner. Robots that drive alike share one, as most of the time goes into planning drives. */
export function planAlliance(members: readonly Member[], fixed: readonly Partner[], limit: number, keepClear = false, mostSeconds = Infinity): Together {
  const plans = new Map<string, Planning>();
  const waysOf = ({ setup }: Member) => {
    const key = JSON.stringify([setup.robot, setup.defaults, setup.fitsTrench]);
    let plan = plans.get(key);
    if (!plan) plans.set(key, (plan = new Planning(setup)));
    return plan;
  };
  try {
    return planTogether(members, fixed, limit, waysOf, keepClear, mostSeconds);
  } finally {
    for (const p of plans.values()) p.close();
  }
}

/** The ways through a route takes that nobody is sure the robot manages. */
export const unsureOf = ({ member, route }: Planned) => (["trench", "bump"] as const).filter((by) => member[by] === "unsure" && route.legs.some((l) => l.crosses.includes(by)));

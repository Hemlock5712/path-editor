// When two robots of an alliance could touch. Ours is its bumpers where the simulated run has them. A partner's heading
// isn't known: surely its bumpers reach as far as half its narrow side all round, and at most as far as its corners.

import type { RobotSettings } from "../model/project.ts";
import { runPoseAt } from "../run3d/run.ts";
import type { Route } from "./cycles.ts";
import { reachOf } from "./intake.ts";
import { partnerAt, partnerName, partnersEnd, type Partner } from "./partners.ts";

/** Every this often it is looked at, seconds: a robot goes 20 cm in it. */
export const LOOK = 0.05;
/** A scouted time can be off by about this, seconds. */
export const TIME_OFF = 0.5;
const WINDOW_STEP = 0.1;

/** Why two robots only could touch: one is nearer than it may be off, nobody saw it then, or it may be early or late. */
export type Why = "place" | "unseen" | "timing";

export interface Touch {
  readonly from: number;
  readonly to: number;
  /** They touch if the partner is where and when it was tracked. Otherwise they only could. */
  readonly sure: boolean;
  readonly why: Why;
}

export interface Meeting {
  /** Whose robots, by name. */
  readonly with: string;
  /** The two robots it is between, by their place in the list, where ours isn't one. */
  readonly of?: readonly [number, number];
  /** Between their centres, metres, and when. */
  readonly closest: { readonly meters: number; readonly t: number };
  readonly touches: readonly Touch[];
}

export interface Pose {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}

/** A disc a partner may be in. */
interface Disc {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/** 0 clear, 1 could touch, 2 would. */
export type Level = 0 | 1 | 2;

type Size = Pick<RobotSettings, "bumperLengthMeters" | "bumperWidthMeters" | "intakeOut">;

/** From a point to a robot with its intake out, metres: 0 inside it. */
function gapTo(x: number, y: number, p: Pose, robot: Size): number {
  const [dx, dy] = [x - p.x, y - p.y];
  const [c, s] = [Math.cos(p.heading), Math.sin(p.heading)];
  const [ahead, left] = [dx * c + dy * s, dy * c - dx * s];
  const reach = reachOf(robot);
  const u = Math.max(0, ahead - reach.frontMeters, -ahead - reach.backMeters);
  const v = Math.max(0, left - reach.leftMeters, -left - reach.rightMeters);
  return Math.hypot(u, v);
}

/** One partner at every look, ready to be asked about. */
export class Tracked {
  private readonly sure: (Disc | null)[] = [];
  private readonly could: Disc[] = [];
  private readonly window: Disc[][] = [];
  /** A disc round all of the window's, and the sure one: clear of it is clear of them. */
  private readonly round: Disc[] = [];
  /** From this look on it stands still. */
  readonly last: number;

  constructor(readonly partner: Partner) {
    const inner = Math.min(partner.lengthMeters, partner.widthMeters) / 2;
    const outer = Math.hypot(partner.lengthMeters, partner.widthMeters) / 2;
    const disc = (t: number): Disc => {
      const p = partnerAt(partner, t);
      return { x: p.x, y: p.y, r: outer + p.off };
    };
    this.last = Math.ceil((partnersEnd([partner]) + TIME_OFF) / LOOK) + 1;
    const steps = Math.round(TIME_OFF / WINDOW_STEP);
    for (let i = 0; i <= this.last; i++) {
      const t = i * LOOK;
      const p = partnerAt(partner, t);
      this.sure.push(p.seen ? { x: p.x, y: p.y, r: inner } : null);
      this.could.push(disc(t));
      const around: Disc[] = [];
      for (let k = -steps; k <= steps; k++) {
        const d = disc(Math.max(0, t + k * WINDOW_STEP));
        const before = around.at(-1);
        if (!before || Math.hypot(d.x - before.x, d.y - before.y) + Math.abs(d.r - before.r) > 0.01) around.push(d);
      }
      this.window.push(around);
      const { x, y } = p;
      this.round.push({ x, y, r: Math.max(inner, ...around.map((d) => Math.hypot(d.x - x, d.y - y) + d.r)) });
    }
  }

  /** How sure it is that a robot at a pose touches it at look `i`. */
  level(i: number, pose: Pose, robot: Size): Level {
    const k = Math.min(i, this.last);
    const round = this.round[k]!;
    const reach = round.r + (robot.bumperLengthMeters + robot.bumperWidthMeters) / 2 + (robot.intakeOut?.meters ?? 0);
    const [dx, dy] = [pose.x - round.x, pose.y - round.y];
    if (dx * dx + dy * dy > reach * reach) return 0;
    const sure = this.sure[k]!;
    if (sure && gapTo(sure.x, sure.y, pose, robot) < sure.r) return 2;
    return this.window[k]!.some((d) => gapTo(d.x, d.y, pose, robot) < d.r) ? 1 : 0;
  }

  why(i: number, pose: Pose, robot: Size): Why {
    const k = Math.min(i, this.last);
    const d = this.could[k]!;
    return gapTo(d.x, d.y, pose, robot) >= d.r ? "timing" : this.sure[k] ? "place" : "unseen";
  }
}

/** Our robot over a whole route: where it is at a time, before, between and after its drives. */
export function routePose(route: Pick<Route, "stops" | "legs">): (t: number) => Pose {
  const starts: number[] = [];
  let t = 0;
  route.stops.forEach((s, i) => {
    t += s.seconds + (s.wait ?? 0);
    const leg = route.legs[i];
    if (!leg) return;
    starts.push(t);
    t += leg.run.arriveSeconds;
  });
  return (time) => {
    let i = starts.length - 1;
    while (i > 0 && starts[i]! > time) i--;
    return runPoseAt(route.legs[i]!.run, Math.max(0, time - starts[i]!));
  };
}

/** A break in touching shorter than this isn't one, seconds. */
const BREAK = 0.15;
const WORST: readonly Why[] = ["place", "unseen", "timing"];

function stretches(levels: readonly Level[], why: (i: number) => Why): Touch[] {
  const out: { from: number; to: number; sure: boolean; why: Why }[] = [];
  levels.forEach((level, i) => {
    if (level === 0) return;
    const [t, sure] = [i * LOOK, level === 2];
    const reason = sure ? "place" : why(i);
    const last = out.at(-1);
    if (last && last.sure === sure && t - last.to <= BREAK + 1e-9) {
      last.to = t;
      if (WORST.indexOf(reason) < WORST.indexOf(last.why)) last.why = reason;
    } else out.push({ from: t, to: t, sure, why: reason });
  });
  return out;
}

/** How long a route is watched for, seconds: until it and every partner are done, as ours is in the way where it stops. */
export const watchSeconds = (route: Pick<Route, "seconds">, partners: readonly Partner[]) => Math.max(route.seconds, partnersEnd(partners) + TIME_OFF);

type XY = { readonly x: number; readonly y: number };

function closestOf(count: number, both: (i: number) => readonly [XY, XY]): Meeting["closest"] {
  let closest = { meters: Infinity, t: 0 };
  for (let i = 0; i < count; i++) {
    const [a, b] = both(i);
    const meters = Math.hypot(a.x - b.x, a.y - b.y);
    if (meters < closest.meters - 1e-9) closest = { meters, t: i * LOOK };
  }
  return closest;
}

/** Where a route meets each partner. */
export function meetingsOf(route: Route, robot: Size, partners: readonly Partner[]): Meeting[] {
  const pose = routePose(route);
  const looks = Array.from({ length: Math.ceil(watchSeconds(route, partners) / LOOK) + 1 }, (_, i) => pose(i * LOOK));
  return partners.map((partner) => {
    const tracked = new Tracked(partner);
    return {
      with: partnerName(partner),
      closest: closestOf(looks.length, (i) => [looks[i]!, partnerAt(partner, i * LOOK)]),
      touches: stretches(looks.map((p, i) => tracked.level(i, p, robot)), (i) => tracked.why(i, looks[i]!, robot)),
    };
  });
}

/** Where two partners meet each other. Both may be early or late, so they could touch when one is and the other isn't. */
export function partnersMeet(a: Partner, b: Partner): Meeting {
  const count = Math.ceil((partnersEnd([a, b]) + TIME_OFF) / LOOK) + 1;
  const [inner, outer] = [a, b].reduce(([i, o], p) => [i! + Math.min(p.lengthMeters, p.widthMeters) / 2, o! + Math.hypot(p.lengthMeters, p.widthMeters) / 2], [0, 0]) as [number, number];
  const apart = (s: number, t: number) => {
    const [p, q] = [partnerAt(a, Math.max(0, s)), partnerAt(b, Math.max(0, t))];
    return { gap: Math.hypot(p.x - q.x, p.y - q.y), could: outer + p.off + q.off, seen: p.seen && q.seen };
  };
  const why: Why[] = [];
  const steps = Math.round(TIME_OFF / WINDOW_STEP);
  const levels = Array.from({ length: count }, (_, i): Level => {
    const t = i * LOOK;
    const now = apart(t, t);
    why.push(now.gap >= now.could ? "timing" : now.seen ? "place" : "unseen");
    if (now.seen && now.gap < inner) return 2;
    for (let k = -steps; k <= steps; k++) {
      const off = (k * WINDOW_STEP) / 2;
      const c = apart(t + off, t - off);
      if (c.gap < c.could) return 1;
    }
    return 0;
  });
  return { with: `${partnerName(a)} and ${partnerName(b)}`, closest: closestOf(count, (i) => [partnerAt(a, i * LOOK), partnerAt(b, i * LOOK)]), touches: stretches(levels, (i) => why[i]!) };
}

const BECAUSE: Record<Why, string> = { place: "if it is off by as much as it may be", unseen: "nobody saw where it was", timing: `only if the timing is up to ${TIME_OFF} s out` };

/** When two robots touch, or could, in words: "would touch from 2.1 to 2.6 s". */
export const touchWords = (t: Touch) => `${t.sure ? "would touch" : "could touch"} ${t.to - t.from < 0.1 ? `at ${t.from.toFixed(1)} s` : `from ${t.from.toFixed(1)} to ${t.to.toFixed(1)} s`}${t.sure ? "" : ` (${BECAUSE[t.why]})`}`;

/** A meeting in a line. */
export function meetingWords({ with: who, closest, touches }: Meeting): string {
  const near = `closest ${closest.meters.toFixed(2)} m between centres, at ${closest.t.toFixed(1)} s`;
  return `${who}: ${near}; ${touches.length === 0 ? "clear all the way" : touches.map(touchWords).join(", ")}.`;
}

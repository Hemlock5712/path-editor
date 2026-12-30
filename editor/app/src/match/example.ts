// A made-up match, written as a real log so that it goes through everything a robot's would: for seeing the page before there
// is a match to look at, and for the tests. The drives are the ones the planner finds, with known time lost on some of them.

import { FIELD_SPOTS } from "../model/fieldPoints.ts";
import type { Spot } from "../plan/spots.ts";
import type { Quickest } from "./lost.ts";
import { LogWriter } from "./wpilog.ts";

export const EXAMPLE_NAME = "Example (made up)";

const spot = (name: string): Spot => FIELD_SPOTS.find((s) => s.name === name)!;
const LOOP = 0.02;
const PICKUP_SECONDS = 1.2;
const SCORE_SECONDS = 1.8;
const STOPPING = 0.4;
const READY_RPM = 3600;
/** How fast the shooter speeds up and slows down, rpm a second. */
const UP = 1250;
const DOWN = 2600;
/** From standing to ready. */
const SPIN_SECONDS = (READY_RPM - 40) / UP;

/** What goes wrong in each teleop cycle, seconds; 0 is a good one. Cycles take turns, upper then lower. */
export const EXAMPLE_LOSSES: readonly { readonly wait: number; readonly slow: number; readonly longer: boolean }[] = [
  { wait: 0, slow: 0, longer: false },
  { wait: 0, slow: 0, longer: false },
  { wait: 1.6, slow: 0, longer: false },
  { wait: 0, slow: 0.7, longer: false },
  { wait: 2.1, slow: 0, longer: true },
  { wait: 0, slow: 0, longer: false },
  { wait: 2.6, slow: 0.6, longer: false },
  { wait: 0, slow: 1.1, longer: false },
  { wait: 0, slow: 0, longer: true },
  { wait: 0, slow: 1.4, longer: false },
  { wait: 2.9, slow: 0.8, longer: true },
  { wait: 0, slow: 1.5, longer: false },
];

type Drive = Pick<Quickest, "seconds" | "t" | "x" | "y" | "heading">;

/** A smooth drive through some points at a driver's pace. */
function byHand(points: readonly (readonly [number, number])[], from: number, to: number, top = 3.6, accel = 5): Drive {
  const p = [points[0]!, ...points, points.at(-1)!];
  const [x, y]: [number[], number[]] = [[], []];
  for (let i = 1; i < p.length - 2; i++) {
    for (let k = 0; k < 40; k++) {
      const f = k / 40;
      const at = (c: 0 | 1) => {
        const [a, b, d, e] = [p[i - 1]![c], p[i]![c], p[i + 1]![c], p[i + 2]![c]];
        return b + 0.5 * f * (d - a + f * (2 * a - 5 * b + 4 * d - e + f * (3 * (b - d) + e - a)));
      };
      x.push(at(0));
      y.push(at(1));
    }
  }
  const s = [0];
  for (let i = 1; i < x.length; i++) s.push(s[i - 1]! + Math.hypot(x[i]! - x[i - 1]!, y[i]! - y[i - 1]!));
  const length = s.at(-1)!;
  // the time to get this far, speeding up, holding and slowing down
  const t = s.map((d) => {
    const ramp = (top * top) / (2 * accel);
    const total = length / top + top / accel;
    if (d < ramp) return Math.sqrt((2 * d) / accel);
    return length - d < ramp ? total - Math.sqrt((2 * (length - d)) / accel) : top / accel + (d - ramp) / top;
  });
  const turn = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return { seconds: t.at(-1)!, t: Float64Array.from(t), x: Float64Array.from(x), y: Float64Array.from(y), heading: Float64Array.from(s, (d) => from + (turn * d) / length) };
}

/** `leg` finds the quickest drive between two spots, or null. */
export function exampleLog(leg: (from: Spot, to: Spot) => Quickest | null): Uint8Array<ArrayBuffer> {
  const log = new LogWriter();
  const kept = new Map<string, Drive>();
  const quick = (a: Spot, b: Spot): Drive => {
    const key = `${a.name} ${b.name}`;
    let d = kept.get(key);
    if (!d) kept.set(key, (d = leg(a, b) ?? byHand([[a.x, a.y], [b.x, b.y]], a.heading, b.heading)));
    return d;
  };
  /** Round by the trench, wide of it on the way in. */
  const round = (a: Spot, b: Spot): Drive => {
    const side = Math.sign(b.y);
    return byHand([[a.x, a.y], [-6.1, side * 2.9], [-5, side * 3.5], [-2.3, side * 3.45], [-0.9, side * 3.3], [b.x, b.y]], a.heading, b.heading);
  };

  let t = 0;
  let volts = 12.7;
  let rpm = 0;
  let last: { x: number; y: number } | null = null;
  let speed = 0;
  /** One loop of the robot. */
  const loop = (x: number, y: number, heading: number, aim: number) => {
    const v: number = last ? Math.hypot(x - last.x, y - last.y) / LOOP : 0;
    const amps = 12 + 26 * v + 34 * Math.max(0, (v - speed) / LOOP) + 4 * Math.sin(t * 9);
    speed = v;
    last = { x, y };
    rpm += Math.sign(aim - rpm) * Math.min(Math.abs(aim - rpm), (aim > rpm ? UP : DOWN) * LOOP);
    log.log(t, "/RealOutputs/Odometry/Robot", { x, y, heading });
    log.log(t, "/SystemStats/BatteryVoltage", volts - Math.min(3.2, amps * 0.0105));
    log.log(t, "/RealOutputs/Drive/CurrentAmps", amps);
    log.log(t, "/RealOutputs/Shooter/SpeedRpm", rpm);
    log.log(t, "/RealOutputs/Shooter/AtSpeed", rpm > READY_RPM - 40);
    t += LOOP;
    volts -= 0.0002;
  };
  const stand = (s: Spot, seconds: number, aim: number) => {
    for (let k = 0; k < seconds / LOOP; k++) loop(s.x, s.y, s.heading, aim);
  };
  /** Takes `seconds`, however long the drive does at its quickest. The shooter starts up this far into it. */
  const go = (d: Drive, seconds: number, spinAt = Infinity) => {
    let i = 0;
    for (let k = 0; k * LOOP <= seconds; k++) {
      // slower all the way but for the last of it, as a slow robot still stops like any other
      const now = k * LOOP;
      const at = now > seconds - STOPPING ? d.seconds - (seconds - now) : (now / (seconds - STOPPING)) * (d.seconds - STOPPING);
      while (i < d.t.length - 2 && d.t[i + 1]! < at) i++;
      const f = Math.min(1, Math.max(0, (at - d.t[i]!) / (d.t[i + 1]! - d.t[i]! || 1)));
      const mix = (v: Float64Array) => v[i]! + (v[i + 1]! - v[i]!) * f;
      const turn = d.heading[i + 1]! - d.heading[i]!;
      loop(mix(d.x), mix(d.y), d.heading[i]! + Math.atan2(Math.sin(turn), Math.cos(turn)) * f, k * LOOP >= spinAt ? READY_RPM : 0);
    }
  };
  const robot = (enabled: boolean, mode: string) => {
    log.log(t, "/DriverStation/RobotMode", mode);
    log.log(t, "/DriverStation/Enabled", enabled);
  };
  const doing = (what: string) => log.log(t, "/RealOutputs/Myelin/Step", what);
  const driving = (path: string) => log.log(t, "/RealOutputs/PathFollower/Active", path);

  log.log(t, "/DriverStation/AllianceStation", 2, "int64");
  log.log(t, "/DriverStation/MatchType", 2, "int64");
  log.log(t, "/DriverStation/MatchNumber", 12, "int64");
  robot(false, "AUTONOMOUS");
  driving("");
  doing("");
  const [upper, lower] = [
    { shot: spot("upper shot"), pickup: spot("upper middle") },
    { shot: spot("lower shot"), pickup: spot("lower middle") },
  ];
  rpm = READY_RPM;
  stand(upper.shot, 1, READY_RPM);

  /** From one shot, out to a pickup and back to the shot on that side. */
  const cycle = (from: Spot, side: typeof upper, { wait, slow, longer }: (typeof EXAMPLE_LOSSES)[number], by: { readonly out: boolean; readonly back: boolean }) => {
    const out = longer ? round(from, side.pickup) : quick(from, side.pickup);
    const back = quick(side.pickup, side.shot);
    doing("drive");
    driving(by.out ? "ToMiddle" : "");
    go(out, out.seconds);
    driving("");
    doing("pick up");
    stand(side.pickup, PICKUP_SECONDS, 0);
    doing("drive");
    driving(by.back ? "ToShot" : "");
    const seconds = back.seconds + slow;
    go(back, seconds, Math.max(0, seconds + wait - SPIN_SECONDS));
    driving("");
    doing("score");
    stand(side.shot, SCORE_SECONDS + wait, READY_RPM);
  };
  robot(true, "AUTONOMOUS");
  for (let i = 0; i < 2; i++) cycle(upper.shot, upper, EXAMPLE_LOSSES[0]!, { out: true, back: true });
  doing("");
  robot(false, "AUTONOMOUS");
  stand(upper.shot, 2, 0);
  robot(true, "TELEOPERATED");
  EXAMPLE_LOSSES.forEach((lost, i) => {
    const [side, other] = i % 2 === 0 ? [upper, lower] : [lower, upper];
    cycle(i === 0 ? side.shot : other.shot, side, lost, { out: false, back: i % 3 === 0 });
  });
  doing("climb");
  stand(lower.shot, 6, 0);
  robot(false, "TELEOPERATED");
  stand(lower.shot, 1, 0);
  return log.bytes();
}

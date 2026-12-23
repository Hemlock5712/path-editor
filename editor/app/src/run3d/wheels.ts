// How a swerve drive's wheels steer and roll to move the chassis the way the simulated run did. Worked out for the
// whole run at once, so dragging the timeline back turns them back. It is the chassis's motion, not the robot's
// module commands: no slip, no steering lag, and in the air the wheels go on as the chassis does.

import type { SimPreview } from "../sim/preview.ts";

type Track = Pick<SimPreview, "t" | "x" | "y" | "heading">;

/** Each module's place in the robot's frame, as signs: front left, front right, back left, back right. */
export const MODULES = [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

export interface WheelPose {
  /** Radians from the robot's front, counter-clockwise. */
  readonly steer: number;
  /** Radians rolled since the start. */
  readonly roll: number;
}

/** Per module, its pose at every loop. */
export type WheelTrack = readonly (readonly WheelPose[])[];

/** Below this a wheel keeps the way it points, m/s. */
const STILL = 0.05;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function wheelTrack(run: Track, halfMeters: number, wheelRadiusMeters: number): WheelTrack {
  const last = run.t.length - 1;
  const speeds = MODULES.map(([a, b]) =>
    run.t.map((_, i) => {
      const [p, q] = [Math.max(0, i - 1), Math.min(last, i + 1)];
      const dt = run.t[q]! - run.t[p]! || 1;
      const [vx, vy] = [(run.x[q]! - run.x[p]!) / dt, (run.y[q]! - run.y[p]!) / dt];
      const omega = wrap(run.heading[q]! - run.heading[p]!) / dt;
      const [cos, sin] = [Math.cos(run.heading[i]!), Math.sin(run.heading[i]!)];
      return [vx * cos + vy * sin - omega * b * halfMeters, vy * cos - vx * sin + omega * a * halfMeters] as const;
    }),
  );
  return speeds.map((v) => {
    // it starts already pointing the way it first goes
    const first = v.find(([x, y]) => Math.hypot(x, y) > STILL);
    let steer = first ? Math.atan2(first[1], first[0]) : 0;
    let roll = 0;
    return v.map(([x, y], i) => {
      if (Math.hypot(x, y) > STILL) {
        // the short way: a wheel turns at most a quarter-turn and rolls backwards instead
        let turn = wrap(Math.atan2(y, x) - steer);
        if (Math.abs(turn) > Math.PI / 2) turn -= Math.sign(turn) * Math.PI;
        steer += turn;
      }
      if (i > 0) {
        const [x0, y0] = v[i - 1]!;
        roll += (((x0 + x) * Math.cos(steer) + (y0 + y) * Math.sin(steer)) * 0.5 * (run.t[i]! - run.t[i - 1]!)) / wheelRadiusMeters;
      }
      return { steer, roll };
    });
  });
}

/** The four wheels at time t, between loops, held at either end. */
export function wheelsAt(track: WheelTrack, run: Pick<Track, "t">, t: number): WheelPose[] {
  const last = run.t.length - 1;
  const step = last > 0 ? run.t[1]! - run.t[0]! : 1;
  const f = Math.min(last, Math.max(0, (t - run.t[0]!) / step));
  const i = Math.floor(f);
  return track.map((w) => {
    const [a, b] = [w[i]!, w[Math.min(last, i + 1)]!];
    return { steer: a.steer + (f - i) * (b.steer - a.steer), roll: a.roll + (f - i) * (b.roll - a.roll) };
  });
}

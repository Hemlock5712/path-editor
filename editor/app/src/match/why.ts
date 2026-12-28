// Looks in the log for why the robot waited, without knowing the robot: a true-or-false that was false when it arrived at the
// slow stops, turned true while it stood there, and was already true at the quick ones ("Shooter/AtSpeed"). It says what
// happened together, which isn't proof of the reason.

import { indexAt, type Signal } from "./readMatch.ts";
import type { Log } from "./wpilog.ts";

export interface StopTimes {
  readonly from: number;
  readonly to: number;
  /** Seconds longer than it should have been; 0 for a quick one. */
  readonly lost: number;
}

export interface Why {
  readonly signal: Signal;
  /** Seconds after arriving that it turned true, at each of the slow stops; null where it didn't. */
  readonly after: readonly (number | null)[];
  /** The number beside it in the log that moved most meanwhile, to graph. */
  readonly graph: Signal | null;
}

/** Already true this soon after arriving is ready, seconds. */
const READY = 0.3;
/** How many of the slow stops it must explain. */
const MOST = 0.6;

const folder = (topic: string) => topic.slice(0, topic.lastIndexOf("/") + 1);

export function whyWaited(log: Log, signals: readonly Signal[], stops: readonly StopTimes[]): Why | null {
  const slow = stops.filter((s) => s.lost > 0);
  const quick = stops.filter((s) => s.lost === 0);
  if (slow.length === 0) return null;
  let best: { signal: Signal; after: (number | null)[]; score: number } | null = null;
  for (const signal of signals) {
    if (signal.kind !== "boolean" || /DriverStation|PathFollower|\/Path\/|Connected|Faults/.test(signal.topic)) continue;
    const { t } = log.topics.get(signal.topic)!;
    const v = log.numbers(signal.topic);
    const turned = (s: StopTimes): number | null => {
      let i = indexAt(t, s.from);
      if (t[i]! > s.from) return null; // not logged yet
      if (v[i]) return 0;
      while (++i < t.length && t[i]! <= s.to) if (v[i]) return t[i]! - s.from;
      return null;
    };
    const after = slow.map((s) => {
      const d = turned(s);
      return d !== null && d > READY ? d : null;
    });
    const hits = after.filter((d) => d !== null).length;
    if (hits === 0 || hits < slow.length * MOST) continue;
    // the longer the wait, the longer it took: how much of the lost time it covers
    const covers = slow.reduce((n, s, i) => n + Math.min(1, (after[i] ?? 0) / s.lost), 0) / slow.length;
    const ready = quick.length > 0 ? quick.filter((s) => (turned(s) ?? Infinity) <= READY).length / quick.length : 0;
    const score = hits / slow.length + covers + ready;
    if (!best || score > best.score) best = { signal, after, score };
  }
  if (!best) return null;
  const beside = folder(best.signal.topic);
  let graph: { signal: Signal; moved: number } | null = null;
  for (const signal of signals) {
    if (signal.kind !== "number" || folder(signal.topic) !== beside) continue;
    const { t } = log.topics.get(signal.topic)!;
    const v = log.numbers(signal.topic);
    let [lo, hi] = [Infinity, -Infinity];
    for (const n of v) if (Number.isFinite(n)) [lo, hi] = [Math.min(lo, n), Math.max(hi, n)];
    if (!(hi > lo)) continue;
    // what climbs steadily while it waits, against its whole range
    const moved = slow.reduce((n, s, i) => n + (best!.after[i] === null ? 0 : Math.abs(v[indexAt(t, s.from + best!.after[i]!)]! - v[indexAt(t, s.from)]!) / (hi - lo)), 0) / slow.length;
    if (moved > 0.1 && (!graph || moved > graph.moved)) graph = { signal, moved };
  }
  return { signal: best.signal, after: best.after, graph: graph?.signal ?? null };
}

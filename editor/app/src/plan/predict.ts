// What two alliances would score, from what each robot was tracked scoring. Each match's fuel is shared out among its robots by
// who was seen shooting, which says more than the alliance's score by itself (OPR, EPA). bench: mcp/README.md, "Predicted scores".

import type { Side } from "./lineup.ts";
import type { EventRuns } from "./visionScout.ts";

/** How far off the difference between two alliances usually is, as a share of what they score. Over 382 matches at 6 events. */
const SPREAD = 0.435;
/** It is never surer than this: when it was, 96% won. */
const SUREST = 0.95;

export interface Expected {
  /** What it scored a match, and in how many that is known. */
  readonly points: number;
  readonly matches: number;
}
export interface Prediction {
  /** Null for an alliance that isn't three robots with a match each. */
  readonly score: Readonly<Record<Side, number | null>>;
  /** How likely ours wins, 0 to 1. */
  readonly win: number | null;
}

const mean = (of: readonly number[]) => of.reduce((a, b) => a + b, 0) / of.length;
/** How much of a bell curve is below x. */
function below(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const tail = (Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI)) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - tail : tail;
}

export function predictor({ results }: Pick<EventRuns, "results">) {
  const by = new Map<string, number[]>();
  for (const r of results) r.teams.forEach((t, i) => r.fuel[i] !== null && by.set(t, [...(by.get(t) ?? []), r.fuel[i]!]));
  // climbing, people's throws, and fuel nobody could be given: the same for everyone, as it isn't known whose it is
  const more = results.flatMap((r) => (r.fuel.length > 0 && r.fuel.every((f) => f !== null) ? [r.score - r.fuel.reduce<number>((a, f) => a + f!, 0)] : []));
  const rest = more.length > 0 ? mean(more) : 0;
  const expected = (team: string): Expected | null => {
    const of = by.get(team);
    return of ? { points: mean(of), matches: of.length } : null;
  };
  const scoreOf = (teams: readonly string[]) => {
    const all = teams.map(expected);
    return teams.length === 3 && all.every((e) => e !== null) ? Math.max(0, all.reduce((n, e) => n + e!.points, rest)) : null;
  };
  return {
    expected,
    predict(ours: readonly string[], theirs: readonly string[]): Prediction {
      const score = { ours: scoreOf(ours), theirs: scoreOf(theirs) };
      if (score.ours === null || score.theirs === null) return { score, win: null };
      const win = below((score.ours - score.theirs) / (SPREAD * Math.max(1, (score.ours + score.theirs) / 2)));
      return { score, win: Math.min(SUREST, Math.max(1 - SUREST, win)) };
    },
  };
}
export type Predictor = ReturnType<typeof predictor>;

/** In a line; "" with nothing to predict. */
export function predictionWords({ score, win }: Prediction): string {
  if (win === null) return "";
  const said = (p: number) => `${p >= SUREST ? "over " : ""}${Math.round(100 * p)}%`;
  return `${Math.round(score.ours!)} to ${Math.round(score.theirs!)}, ${win >= 0.5 ? `our alliance wins ${said(win)}` : `opponents win ${said(1 - win)}`}`;
}

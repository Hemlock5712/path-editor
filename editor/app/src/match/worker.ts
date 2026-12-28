// Opens logs off the page's thread and keeps them, for the values the page asks for later.

import { readMatch, type Match, type Signal } from "./readMatch.ts";
import { whyWaited, type StopTimes, type Why } from "./why.ts";
import { openLog, type Log } from "./wpilog.ts";

export interface Series {
  readonly t: Float64Array;
  readonly v: Float64Array;
}

/** What the page can ask; each answer has the same id. */
export type Ask =
  | { readonly ask: "open"; readonly log: string; readonly file: Blob; readonly name: string; readonly poseTopic?: string | undefined }
  | { readonly ask: "pose"; readonly log: string; readonly name: string; readonly poseTopic: string }
  | { readonly ask: "series"; readonly log: string; readonly topic: string }
  | { readonly ask: "why"; readonly log: string; readonly signals: readonly Signal[]; readonly stops: readonly StopTimes[] }
  | { readonly ask: "close"; readonly log: string };

export interface Answers {
  readonly open: Match;
  readonly pose: Match;
  readonly series: Series;
  readonly why: Why | null;
  readonly close: null;
}

const logs = new Map<string, Log>();

async function answer(q: Ask): Promise<Answers[Ask["ask"]]> {
  if (q.ask === "open") {
    const log = await openLog(q.file);
    const match = readMatch(log, q.name, q.poseTopic);
    logs.set(q.log, log);
    return match;
  }
  const log = logs.get(q.log);
  if (!log) throw new Error("This log isn't open any more");
  switch (q.ask) {
    case "pose":
      return readMatch(log, q.name, q.poseTopic);
    case "series":
      return { t: log.topics.get(q.topic)?.t ?? new Float64Array(), v: log.numbers(q.topic) };
    case "why":
      return whyWaited(log, q.signals, q.stops);
    case "close":
      logs.delete(q.log);
      return null;
  }
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<{ readonly id: number; readonly input: Ask }>) => void) | null;
  postMessage(message: { readonly id: number; readonly result?: unknown; readonly error?: string }): void;
};

scope.onmessage = async ({ data: { id, input } }) => {
  try {
    scope.postMessage({ id, result: await answer(input) });
  } catch (e) {
    scope.postMessage({ id, error: e instanceof RangeError ? "This log is too big to open here" : (e as Error).message });
  }
};

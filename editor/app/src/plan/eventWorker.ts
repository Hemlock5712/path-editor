// Downloads an event from FRC Vision Scout and reads it, off the page's thread: 30 to 70 MB, and a few seconds' work.

import type { FieldDoc } from "../model/project.ts";
import { fetchEvent, type EventRuns } from "./visionScout.ts";

export interface EventAsk {
  readonly ask: "event";
  readonly code: string;
  readonly field: FieldDoc;
  readonly old: EventRuns | null;
}
export interface EventAnswers {
  readonly event: EventRuns;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<{ readonly id: number; readonly input: EventAsk }>) => void) | null;
  postMessage(message: { readonly id: number; readonly result?: EventRuns; readonly error?: string }): void;
};
scope.onmessage = ({ data: { id, input } }) =>
  void fetchEvent(input.code, input.field, input.old).then(
    (result) => scope.postMessage({ id, result }),
    (e: unknown) => scope.postMessage({ id, error: e instanceof Error ? e.message : String(e) }),
  );

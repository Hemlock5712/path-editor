// What Claude asks of the Plan page's Alliances view: who plays, what shows, and drawings. What is left out stays as the user has it.

import type { Lineup } from "./lineup.ts";
import type { Mark, Part } from "./marks.ts";
import type { Show } from "./matchMap.ts";
import type { When } from "./teamMap.ts";

export interface Setup {
  /** When it was asked, ms: the page does each once. */
  readonly at: number;
  readonly event: string;
  readonly lineup: Partial<Lineup>;
  readonly part: Part;
  readonly show?: Show;
  readonly when?: When;
  /** Teams whose maps aren't drawn. */
  readonly off?: readonly string[];
  /** Claude's own drawings on this part go first. */
  readonly clear: boolean;
  readonly marks: readonly Mark[];
}

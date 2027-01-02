// Events from FRC Vision Scout (app/src/plan/visionScout.ts), kept on this computer with only what is used of them.

import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { FieldDoc } from "../../app/src/model/project.ts";
import { eventCode, fetchEvent, readKept, type EventRuns } from "../../app/src/plan/visionScout.ts";

/** Matches are added and done again while an event is on. */
const FRESH_MS = 6 * 60 * 60 * 1000;
/** A tool call waits this long for a download, then says to ask again: some apps give a tool a minute. */
const WAIT_MS = 45_000;

export class VisionScout {
  private readonly fetching = new Map<string, Promise<EventRuns>>();
  constructor(
    readonly folder = join(process.env.MYELIN_HOME ?? join(homedir(), ".myelin"), "vision-scout"),
    private readonly get: typeof fetch = fetch,
    private readonly waitMs = WAIT_MS,
  ) {}

  async event(given: string, field: FieldDoc): Promise<EventRuns> {
    const event = eventCode(given);
    const file = join(this.folder, `${event}.json`);
    const old = await readFile(file, "utf8").then((t) => readKept(JSON.parse(t)), () => null);
    if (old && Date.now() - (await stat(file)).mtimeMs < FRESH_MS) return old;
    let made = this.fetching.get(event);
    if (!made) {
      made = this.fetch(event, file, old, field).finally(() => this.fetching.delete(event));
      // it goes on after the call that asked has stopped waiting
      made.catch(() => {});
      this.fetching.set(event, made);
    }
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(`${event} is still downloading: an event is about 40 MB. Ask again in a minute`)), this.waitMs)));
    try {
      return await Promise.race([made, late]);
    } catch (e) {
      if (old) return old;
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetch(event: string, file: string, old: EventRuns | null, field: FieldDoc): Promise<EventRuns> {
    const made = await fetchEvent(event, field, old, this.get);
    await mkdir(this.folder, { recursive: true });
    const part = `${file}.${process.pid}.part`;
    await writeFile(part, JSON.stringify(made));
    await rename(part, file);
    return made;
  }
}

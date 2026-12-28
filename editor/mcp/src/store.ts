// What a viewer needs after the call that planned it, kept in files. Memory isn't enough: the Claude app runs two copies of
// this server and sends the viewer's calls to the one that didn't plan, and a conversation can be opened again days later.

import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** What an id may be, as it becomes a file name. */
const ID = /^(view|cycle|route)-[0-9a-f-]{36}$/;
/** Plans from before paths were drawn for red end in .json alone. They are for blue, so they aren't found: Claude plans again. */
const END = ".red.json";
/** Files kept, the newest first: a view is about 0.1 to 0.5 MB. */
const MOST_KEPT = 200;

export class Store {
  constructor(readonly folder = join(process.env.MYELIN_HOME ?? join(homedir(), ".myelin"), "plans")) {}

  async put(id: string, json: string): Promise<string> {
    if (!ID.test(id)) throw new Error(`"${id}" can't be kept`);
    await mkdir(this.folder, { recursive: true });
    const file = join(this.folder, `${id}${END}`);
    await writeFile(`${file}.part`, json);
    await rename(`${file}.part`, file);
    return id;
  }

  /** What was put under `id` by any copy of the server, or null. */
  async get(id: string): Promise<string | null> {
    if (!ID.test(id)) return null;
    return readFile(join(this.folder, `${id}${END}`), "utf8").catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
  }

  /** Drops the oldest past MOST_KEPT. Another copy may be doing the same, so a file already gone is fine. */
  async tidy(): Promise<void> {
    const names = (await readdir(this.folder)).filter((n) => ID.test(n.replace(/(\.red)?\.json$/, "")));
    if (names.length <= MOST_KEPT) return;
    const aged = await Promise.all(names.map(async (n) => ({ n, at: await stat(join(this.folder, n)).then((s) => s.mtimeMs, () => 0) })));
    aged.sort((a, b) => b.at - a.at);
    await Promise.all(aged.slice(MOST_KEPT).map(({ n }) => rm(join(this.folder, n), { force: true })));
  }
}

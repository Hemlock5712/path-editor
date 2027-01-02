// The live link to Myelin's Plan page: a small server on this computer only (127.0.0.1) that the page listens to. The Claude
// app runs several copies of Myelin and one of them has the port, so everything goes through two files beside the plans:
// page.json is what the page has (its settings, robot and field), and showing.json is what Claude is showing it.
//
// Any website could try this address, so only Myelin's own pages are answered (Origin), and only by this address (Host).
// The page can't save or open anything through it.

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { version } from "../package.json";
import { DEFAULT_BOARD, PROTOCOL, readBoard, type Board, type PageState } from "../../app/src/plan/board.ts";
import { pack, unpack } from "../../app/src/plan/wire.ts";
import type { Setup } from "../../app/src/plan/setup.ts";
import type { Store } from "./store.ts";

const PAGES = [/^https:\/\/paths\.frc5712\.com$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/, /^(tauri|https?):\/\/(tauri\.)?localhost$/];
const MOST_BYTES = 4e6;
/** How often the copy with the port looks for what another copy wrote, and the others try for the port. */
const LOOK_MS = 250;
const RETRY_MS = 3000;
/** A plan older than this isn't shown to a page that connects. */
const FRESH_MS = 60 * 60_000;

interface Showing {
  readonly at: number;
  /** The plan on show, by its id in the store. */
  readonly view: string | null;
  /** What Claude is working out now. */
  readonly busy: string | null;
  /** What Claude has asked of its Alliances view, the last one last: a page does each once. */
  readonly setups?: readonly Setup[];
}
/** Setups kept for a page that was away for a moment. */
const MOST_SETUPS = 20;

export class Link {
  private readonly pages = new Set<ServerResponse>();
  private readonly home: string;
  private server: Server | null = null;
  private seen = { page: 0, showing: 0 };

  /** `port` 0 leaves the link off. */
  constructor(private readonly store: Store, private readonly port: number) {
    this.home = createHash("sha256").update(store.folder).digest("hex").slice(0, 16);
  }

  start(): void {
    if (this.port === 0) return;
    const server = createServer((q, a) => void this.answer(q, a).catch(() => a.destroy()));
    // nothing here keeps the process going once Claude has gone
    server.on("connection", (s) => s.unref());
    server.on("error", () => setTimeout(() => this.start(), RETRY_MS).unref()); // another copy has it: this one takes over if that ends
    server.listen(this.port, "127.0.0.1", () => {
      this.server = server;
      setInterval(() => void this.look().catch(() => {}), LOOK_MS).unref();
    });
    server.unref();
  }

  // ---------------------------------------------------------------- what the tools use

  /** What the page has, while one is connected to any copy; otherwise null. */
  async page(): Promise<PageState | null> {
    if (!(await this.connected())) return null;
    const s = await this.readPage();
    return s?.project ? s : null;
  }

  /** The settings and spots, whether or not a page is connected. */
  async board(): Promise<Board> {
    return (await this.readPage())?.board ?? DEFAULT_BOARD;
  }

  /** Changes the settings and spots the page and Claude share. A page that connects later gets them too. */
  async change(fn: (b: Board) => Partial<Board>): Promise<void> {
    const was = (await this.readPage()) ?? { protocol: PROTOCOL, board: DEFAULT_BOARD, project: null, looking: null, event: null };
    const part = fn(was.board);
    if (Object.keys(part).length === 0) return;
    await this.write("page", pack({ ...was, board: { ...was.board, ...part, rev: Math.max(Date.now(), was.board.rev + 1) } }));
    await this.look();
  }

  /** Puts a plan on the page. */
  show = (view: string) => this.put({ view, busy: null });
  /** Says Claude is working. Goes out before it returns, as planning then holds up this whole process. */
  busy = (what: string | null) => this.put({ busy: what });

  /** Sets up the page's Alliances view. */
  setUp = (setup: Omit<Setup, "at">) =>
    this.put((was) => {
      const before = (was?.setups ?? []).filter((s) => Date.now() - s.at < FRESH_MS).slice(1 - MOST_SETUPS);
      return { setups: [...before, { ...setup, at: Math.max(Date.now(), (before.at(-1)?.at ?? 0) + 1) }] };
    });

  private putting: Promise<unknown> = Promise.resolve();
  /** One at a time, as each keeps what the last left. */
  private put(change: Partial<Showing> | ((was: Showing | null) => Partial<Showing>)): Promise<void> {
    const done = this.putting.then(() => this.putNow(change));
    this.putting = done.catch(() => {});
    return done;
  }

  private async putNow(change: Partial<Showing> | ((was: Showing | null) => Partial<Showing>)): Promise<void> {
    if (this.port === 0) return;
    const was = await this.readShowing();
    const part = typeof change === "function" ? change(was) : change;
    await this.write("showing", JSON.stringify({ view: was?.view ?? null, ...(was?.setups && { setups: was.setups }), busy: null, ...part, at: Date.now() } satisfies Showing));
    await this.look();
    if (part.busy) await new Promise((done) => setTimeout(done, this.server ? 20 : 2 * LOOK_MS));
  }

  private async connected(): Promise<boolean> {
    if (this.server) return this.pages.size > 0;
    if (this.port === 0) return false;
    try {
      const a = await fetch(`http://127.0.0.1:${this.port}/status`, { signal: AbortSignal.timeout(1000) });
      const s = (await a.json()) as { myelin?: number; pages?: number; home?: string };
      return s.myelin === PROTOCOL && s.home === this.home && s.pages! > 0;
    } catch (e) {
      // it is there but planning: go by the page's file
      return (e as Error).name === "TimeoutError";
    }
  }

  // ---------------------------------------------------------------- the files

  private file = (name: "page" | "showing") => join(this.store.folder, `${name}.json`);

  private async read(name: "page" | "showing"): Promise<string | null> {
    return readFile(this.file(name), "utf8").catch(() => null);
  }

  private async write(name: "page" | "showing", json: string): Promise<void> {
    await mkdir(this.store.folder, { recursive: true });
    const part = join(this.store.folder, `${name}-${randomUUID()}.part`);
    await writeFile(part, json);
    // Windows won't replace a file another copy is reading just then
    for (let left = 20; ; left--) {
      try {
        return await rename(part, this.file(name));
      } catch (e) {
        if (left === 0) {
          await rm(part, { force: true });
          throw e;
        }
        await new Promise((done) => setTimeout(done, 10));
      }
    }
  }

  private async readPage(): Promise<PageState | null> {
    const json = await this.read("page");
    if (!json) return null;
    try {
      const s = unpack<PageState>(json);
      // from another version, only the settings and spots are sure to read right
      return { ...(s.protocol === PROTOCOL ? s : { protocol: PROTOCOL, project: null, looking: null, event: null }), board: readBoard(s.board) };
    } catch {
      return null;
    }
  }

  private async readShowing(): Promise<Showing | null> {
    const json = await this.read("showing");
    try {
      return json ? (JSON.parse(json) as Showing) : null;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- the pages

  private send(to: Iterable<ServerResponse>, event: string, json: string): void {
    for (const page of to) page.write(`event: ${event}\ndata: ${json}\n\n`);
  }

  /** Sends the pages whatever has changed in the files since the last look. */
  private async look(): Promise<void> {
    if (this.pages.size === 0) return;
    const was = this.seen;
    const { page, showing } = (this.seen = await this.written());
    if (page !== was.page) await this.sendBoard(this.pages);
    if (showing !== was.showing) await this.sendShowing(this.pages);
  }

  /** When the files were written. */
  private async written(): Promise<{ page: number; showing: number }> {
    const at = (name: "page" | "showing") => stat(this.file(name)).then((s) => s.mtimeMs, () => 0);
    const [page, showing] = await Promise.all([at("page"), at("showing")]);
    return { page, showing };
  }

  private async sendBoard(to: Iterable<ServerResponse>): Promise<void> {
    const s = await this.readPage();
    if (s) this.send(to, "board", JSON.stringify(s.board));
  }

  private async sendShowing(to: Iterable<ServerResponse>): Promise<void> {
    const s = await this.readShowing();
    if (!s || Date.now() - s.at > FRESH_MS) return;
    this.send(to, "busy", JSON.stringify(s.busy));
    const plan = s.view && !s.busy ? await this.store.get(s.view) : null;
    if (plan) this.send(to, "view", `{"id":${JSON.stringify(s.view)},"data":${plan}}`);
    const setups = (s.setups ?? []).filter((x) => Date.now() - x.at < FRESH_MS);
    if (setups.length > 0) this.send(to, "alliances", JSON.stringify(setups));
  }

  private async answer(q: IncomingMessage, a: ServerResponse): Promise<void> {
    const origin = q.headers.origin;
    const mine = q.headers.host === `127.0.0.1:${this.port}` || q.headers.host === `localhost:${this.port}`;
    if (!mine || (origin !== undefined && !PAGES.some((p) => p.test(origin)))) return void a.writeHead(403).end();
    const what = `${q.method} ${q.url}`;
    if (what === "GET /status") return void a.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ myelin: PROTOCOL, home: this.home, pages: this.pages.size }));
    if (origin === undefined) return void a.writeHead(403).end();
    a.setHeader("access-control-allow-origin", origin);
    a.setHeader("vary", "origin");
    if (q.method === "OPTIONS") {
      return void a.writeHead(204, { "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type", "access-control-allow-private-network": "true" }).end();
    }
    if (what === "GET /events") {
      a.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      this.send([a], "version", JSON.stringify(version)); // first: the page looks at it on hello
      // from launcher.ts, in this process; a copy started without it says nothing
      if (process.env.MYELIN_UPDATE_STATE) this.send([a], "update", JSON.stringify(process.env.MYELIN_UPDATE_STATE));
      this.send([a], "hello", JSON.stringify(PROTOCOL));
      // the first page gets everything here, so the next look has nothing to send again
      if (this.pages.size === 0) this.seen = await this.written();
      await this.sendBoard([a]);
      await this.sendShowing([a]);
      q.on("close", () => this.pages.delete(a));
      if (!q.destroyed) this.pages.add(a);
      return;
    }
    if (what === "POST /page") {
      const parts: Buffer[] = [];
      let bytes = 0;
      for await (const part of q as AsyncIterable<Buffer>) {
        bytes += part.length;
        if (bytes > MOST_BYTES) return void a.writeHead(413).end();
        parts.push(part);
      }
      let s: PageState;
      try {
        s = unpack<PageState>(Buffer.concat(parts).toString("utf8"));
      } catch {
        return void a.writeHead(400).end();
      }
      if (s?.protocol !== PROTOCOL || !s.project?.robot || !s.project.field || !s.project.settings) return void a.writeHead(400).end();
      // Claude's change may have crossed this on the way: the newer settings stay
      const board = readBoard(s.board);
      const was = await this.readPage();
      await this.write("page", pack({ ...s, board: was && was.board.rev > board.rev ? was.board : board }));
      return void a.writeHead(204).end();
    }
    a.writeHead(404).end();
  }
}

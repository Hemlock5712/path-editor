// What the Claude app starts: it runs the newest Myelin on this computer, and fetches newer ones for the next start. An
// installed .mcpb never changes, so this file can't be updated without installing again: keep it small.
//
// A release is signed (release/sign.mjs), and only what the key below signed is ever run. Each is a folder in
// ~/.myelin/versions: the server, its release.json, and what happened when it was started (TRIED, GOOD, BAD).

import { createHash, createPublicKey, verify } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// filled in by build.mjs
declare const PUBLIC_KEY: string;
declare const FEED: string;
declare const BUNDLED: string;

/** Raised when a server needs something this file doesn't do: such a release is left for a new install. */
const LAUNCHER = 1;
const LOOK_AGAIN_MS = 6 * 60 * 60_000;
/** Starts with no answer and no crash, such as a server that hangs, before a version is given up on. */
const MOST_TRIES = 3;
/** Still running this long after it loaded, a version is taken as good. */
const GOOD_MS = 20_000;
const MOST_BYTES = 64e6;
const SERVER = "myelin-mcp.mjs";

interface Release {
  readonly version: string;
  readonly launcher: number;
  readonly url: string;
  readonly sha256: string;
}

const versions = join(process.env.MYELIN_HOME ?? join(homedir(), ".myelin"), "versions");
const at = (version: string, file = "") => join(versions, version, file);
const has = (version: string, file: string) => existsSync(at(version, file));
const say = (what: string, e?: unknown) => console.error(`Myelin: ${what}${e === undefined ? "" : `: ${e instanceof Error ? e.message : String(e)}`}`);
const quietly = (fn: () => void) => {
  try {
    fn();
  } catch (e) {
    say("couldn't write in " + versions, e);
  }
};

/** Above 0 when `a` is the newer. */
function compare(a: string, b: string): number {
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

/** What a release.json says, once its signature is checked. */
function readRelease(json: string): Release {
  const { release, signature } = JSON.parse(json) as { release: string; signature: string };
  const key = createPublicKey({ key: Buffer.from(PUBLIC_KEY, "base64"), format: "der", type: "spki" });
  if (!verify(null, Buffer.from(release), key, Buffer.from(signature, "base64"))) throw new Error("the signature is wrong");
  const r = JSON.parse(release) as Release;
  // it names a folder
  if (!/^\d+\.\d+\.\d+$/.test(r.version)) throw new Error("the version doesn't read");
  return r;
}

function check(server: Buffer, r: Release): void {
  if (createHash("sha256").update(server).digest("hex") !== r.sha256) throw new Error("the file isn't the one that was signed");
}

/** Whether it was started too often with no answer. Starts only just made may yet answer: the app makes two at once. */
function hangs(version: string): boolean {
  if (!has(version, "TRIED")) return false;
  const { size, mtimeMs } = statSync(at(version, "TRIED"));
  return size >= MOST_TRIES && Date.now() - mtimeMs > GOOD_MS;
}
const givenUp = (version: string) => has(version, "BAD") || (!has(version, "GOOD") && hangs(version));

/** The versions fetched that are newer than the one installed, newest first. */
function fetched(): string[] {
  if (!PUBLIC_KEY || !existsSync(versions)) return [];
  return readdirSync(versions)
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v) && compare(v, BUNDLED) > 0)
    .sort((a, b) => compare(b, a));
}

// -------------------------------------------------------------------------------- starting

/** Runs a fetched version in this process. Throws when it can't be loaded. */
async function run(version: string): Promise<void> {
  const r = readRelease(readFileSync(at(version, "release.json"), "utf8"));
  if (r.version !== version) throw new Error("it is another version");
  check(readFileSync(at(version, SERVER)), r);
  const good = has(version, "GOOD");
  let proven = good;
  const prove = () => {
    if (proven) return;
    proven = true;
    quietly(() => writeFileSync(at(version, "GOOD"), ""));
  };
  const write = process.stdout.write;
  if (!good) {
    quietly(() => appendFileSync(at(version, "TRIED"), "."));
    // nothing goes to stdout but answers to Claude: the first says it works
    process.stdout.write = function (this: typeof process.stdout, ...args: Parameters<typeof write>) {
      process.stdout.write = write;
      prove();
      return write.apply(process.stdout, args);
    } as typeof write;
    process.on("exit", (code) => {
      if (!proven && code !== 0) quietly(() => writeFileSync(at(version, "BAD"), ""));
    });
  }
  try {
    await import(pathToFileURL(at(version, SERVER)).href);
  } catch (e) {
    process.stdout.write = write;
    if (!proven) quietly(() => writeFileSync(at(version, "BAD"), ""));
    proven = true;
    throw e;
  }
  setTimeout(prove, GOOD_MS).unref();
}

async function start(): Promise<string> {
  for (const version of fetched()) {
    if (givenUp(version)) continue;
    try {
      await run(version);
      return version;
    } catch (e) {
      say(`${version} didn't start, so an older one is used`, e);
    }
  }
  await import(pathToFileURL(fileURLToPath(new URL(SERVER, import.meta.url))).href);
  return BUNDLED;
}

// -------------------------------------------------------------------------------- updating

async function get(url: string, ms: number): Promise<Buffer> {
  const a = await fetch(url, { signal: AbortSignal.timeout(ms), cache: "no-store" });
  if (!a.ok) throw new Error(`${url} answered ${a.status}`);
  const parts: Uint8Array[] = [];
  let bytes = 0;
  for await (const part of a.body!) {
    bytes += part.length;
    if (bytes > MOST_BYTES) throw new Error(`${url} is too big`);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** What the server tells the Plan page (link.ts): a newer one is here, couldn't be fetched, or needs a new install. */
const tell = (state: "ready" | "failed" | "reinstall" | "auto") => (process.env.MYELIN_UPDATE_STATE = state);

/** Fetches the newest release, if it isn't here. The app runs two copies of this at once, and either may do it first. */
async function update(started: Promise<string>): Promise<void> {
  const json = (await get(FEED, 15_000)).toString("utf8");
  const r = readRelease(json);
  const newest = [BUNDLED, ...fetched()].sort((a, b) => compare(b, a))[0]!;
  if (compare(r.version, newest) > 0) {
    if (r.launcher > LAUNCHER) return void tell("reinstall");
    const server = await get(r.url, 5 * 60_000);
    check(server, r);
    mkdirSync(versions, { recursive: true });
    const part = mkdtempSync(join(versions, "part-"));
    try {
      writeFileSync(join(part, SERVER), server);
      writeFileSync(join(part, "release.json"), json);
      renameSync(part, at(r.version));
    } catch (e) {
      rmSync(part, { recursive: true, force: true });
      if (!has(r.version, SERVER)) throw e;
    }
    say(`${r.version} is here, for the next start`);
  }
  const running = await started;
  const next = fetched().find((v) => !givenUp(v));
  tell(next && compare(next, running) > 0 ? "ready" : "auto");
}

/** Keeps the one running, the newest, and the newest that is known to work. */
function tidy(running: string): void {
  if (!existsSync(versions)) return;
  const all = fetched();
  const keep = new Set([running, all[0], all.find((v) => has(v, "GOOD") && !has(v, "BAD"))]);
  const old = Date.now() - 60 * 60_000;
  for (const name of readdirSync(versions)) {
    const ours = /^\d+\.\d+\.\d+$/.test(name) ? !keep.has(name) : name.startsWith("part-") && statSync(at(name)).mtimeMs < old;
    if (ours) rmSync(at(name), { recursive: true, force: true });
  }
}

const started = start();
if (PUBLIC_KEY && process.env.MYELIN_UPDATES !== "off") {
  tell("auto");
  const look = () =>
    update(started).catch((e: unknown) => {
      tell("failed");
      say("couldn't look for a newer version", e);
    });
  void look();
  setInterval(() => void look(), LOOK_AGAIN_MS).unref();
}
const running = await started;
quietly(() => tidy(running));

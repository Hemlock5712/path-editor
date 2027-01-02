// Updating itself (src/launcher.ts): the launcher, with a key and a site of this test's, started as the Claude app does it. The
// servers it runs are stand-ins that only say their version, but for the last test, which is the real one.
import { build } from "esbuild";
import { execFile, spawn } from "node:child_process";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, cp, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { version as REAL } from "../package.json";
import { SERVER, startClaude } from "./claude.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const run = promisify(execFile);
const soon = <T>(fn: () => T | Promise<T>) => vi.waitFor(fn, { timeout: 15_000, interval: 50 });

const key = generateKeyPairSync("ed25519");
const publicKey = (k: KeyObject) => k.export({ format: "der", type: "spki" }).toString("base64");

let root = "";
let installed = "";
let site: Server;
let url = "";
/** What the site serves, by path, and what was asked of it. */
const files = new Map<string, Buffer | string>();
let asked: string[] = [];
let home = "";

const standIn = (version: string, first = "") => `${first}
import { createInterface } from "node:readline";
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize") console.log(JSON.stringify({ jsonrpc: "2.0", id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "myelin", version: ${JSON.stringify(version)} } } }));
  if (method === "tools/call") console.log(JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: String(process.env.MYELIN_UPDATE_STATE) }] } }));
});`;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "myelin-launcher-"));
  installed = join(root, "installed");
  site = createServer((q, a) => {
    asked.push(q.url!);
    const file = files.get(q.url!);
    a.writeHead(file === undefined ? 404 : 200).end(file);
  });
  await new Promise<void>((up) => site.listen(0, "127.0.0.1", up));
  url = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  await build({
    entryPoints: [here("../src/launcher.ts")],
    outfile: join(installed, "launcher.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    define: { PUBLIC_KEY: JSON.stringify(publicKey(key.publicKey)), FEED: JSON.stringify(`${url}/newest.json`), BUNDLED: '"1.0.0"' },
  });
  await writeFile(join(installed, "myelin-mcp.mjs"), standIn("1.0.0"));
});
afterAll(async () => {
  site.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
beforeEach(async () => {
  files.clear();
  asked = [];
  home = await mkdtemp(join(root, "home-"));
});

/** Signs a server as the release workflow does, and puts it on the site. */
async function release(version: string, server: string, by = key) {
  const [file, out] = [join(home, "built.mjs"), join(home, "newest.json")];
  await writeFile(file, server);
  const env = { ...process.env, MYELIN_SIGNING_KEY: by.privateKey.export({ format: "pem", type: "pkcs8" }) as string, MYELIN_PUBLIC_KEY: publicKey(by.publicKey) };
  await run(process.execPath, [here("../release/sign.mjs"), file, version, `${url}/${version}.mjs`, out], { env });
  files.set(`/${version}.mjs`, server);
  files.set("/newest.json", await readFile(out));
}

const open = (env: Record<string, string> = {}) => startClaude({ cwd: root, home, args: [join(installed, "launcher.mjs")], env: { MYELIN_UPDATES: "on", ...env } });
/** Starts it, says which version answered, and waits for its look at the site to end. */
async function start(env: Record<string, string> = {}) {
  const claude = await open(env);
  try {
    const version = claude.client.getServerVersion()!.version;
    const state = async () => (await claude.call("state")).text;
    return { version, state: env.MYELIN_UPDATES === "off" ? await state() : await settled(state) };
  } finally {
    await claude.close();
  }
}
/** "auto" is also how it begins, so that one is waited out. */
async function settled(state: () => Promise<string>): Promise<string> {
  await soon(() => expect(asked).toContain("/newest.json"));
  for (let i = 0; i < 20; i++) {
    const now = await state();
    if (now !== "auto") return now;
    await new Promise((done) => setTimeout(done, 50));
  }
  return "auto";
}
const onDisk = (version: string, file = "") => existsSync(join(home, "versions", version, file));

describe("updating itself", () => {
  it("runs what was installed, fetches the newer one, and runs that from the next start", async () => {
    await release("1.0.1", standIn("1.0.1"));
    expect(await start()).toEqual({ version: "1.0.0", state: "ready" });
    expect(await start()).toEqual({ version: "1.0.1", state: "auto" });
    expect(onDisk("1.0.1", "GOOD")).toBe(true);
    expect(asked.filter((p) => p === "/1.0.1.mjs")).toHaveLength(1);
    // 1.0.10 is newer than 1.0.9
    await release("1.0.9", standIn("1.0.9"));
    await start();
    await release("1.0.10", standIn("1.0.10"));
    expect((await start()).version).toBe("1.0.9");
    expect((await start()).version).toBe("1.0.10");
  });

  it("runs the newest it has with no internet", async () => {
    await release("1.0.1", standIn("1.0.1"));
    await start();
    files.clear();
    expect(await start()).toEqual({ version: "1.0.1", state: "failed" });
  });

  it("two copies started at once both work, and leave one whole version", async () => {
    await release("1.0.1", standIn("1.0.1"));
    expect((await Promise.all([start(), start()])).map((s) => s.version)).toEqual(["1.0.0", "1.0.0"]);
    expect(await readdir(join(home, "versions"))).toEqual(["1.0.1"]);
    expect((await Promise.all([start(), start(), start(), start()])).map((s) => s.version)).toEqual(Array(4).fill("1.0.1"));
  });

  it("looks for nothing when told not to", async () => {
    await release("1.0.1", standIn("1.0.1"));
    expect(await start({ MYELIN_UPDATES: "off" })).toEqual({ version: "1.0.0", state: "undefined" });
    expect(asked).toEqual([]);
  });

  it("leaves one that needs a newer launcher for a new install", async () => {
    // signed by hand: sign.mjs only makes ones this launcher runs
    const { sign } = await import("node:crypto");
    const json = JSON.stringify({ version: "2.0.0", launcher: 2, url: `${url}/2.0.0.mjs`, sha256: "" });
    files.set("/newest.json", JSON.stringify({ release: json, signature: sign(null, Buffer.from(json), key.privateKey).toString("base64") }));
    expect(await start()).toEqual({ version: "1.0.0", state: "reinstall" });
    expect(onDisk("2.0.0")).toBe(false);
  });
});

describe("what it refuses", () => {
  it("one signed by another key", async () => {
    await release("1.0.1", standIn("1.0.1"), generateKeyPairSync("ed25519"));
    expect((await start()).state).toBe("failed");
    expect(asked).not.toContain("/1.0.1.mjs");
    expect((await start()).version).toBe("1.0.0");
  });

  it("a file that isn't the one signed", async () => {
    await release("1.0.1", standIn("1.0.1"));
    files.set("/1.0.1.mjs", standIn("evil"));
    expect((await start()).state).toBe("failed");
    expect(onDisk("1.0.1")).toBe(false);
  });

  it("a signed version number changed by hand", async () => {
    await release("1.0.1", standIn("1.0.1"));
    files.set("/newest.json", String(files.get("/newest.json")).replaceAll("1.0.1", "1.0.2"));
    expect((await start()).state).toBe("failed");
  });

  it("an older one, signed or not", async () => {
    await release("0.9.9", standIn("0.9.9"));
    expect(await start()).toEqual({ version: "1.0.0", state: "auto" });
    expect(asked).toEqual(["/newest.json"]);
  });

  it("one changed on this computer since", async () => {
    await release("1.0.1", standIn("1.0.1"));
    await start();
    await appendFile(join(home, "versions", "1.0.1", "myelin-mcp.mjs"), "\n// changed");
    expect((await start()).version).toBe("1.0.0");
  });
});

describe("a version that doesn't work", () => {
  it("that can't be loaded: the one before answers in the same start", async () => {
    await release("1.0.1", standIn("1.0.1"));
    await start();
    expect((await start()).version).toBe("1.0.1");
    await release("1.0.2", `throw new Error("broken");`);
    expect((await start()).state).toBe("ready");
    expect(await start()).toEqual({ version: "1.0.1", state: "auto" });
    expect(onDisk("1.0.2", "BAD")).toBe(true);
    // the fix is fetched as any other
    await release("1.0.3", standIn("1.0.3"));
    await start();
    expect((await start()).version).toBe("1.0.3");
  });

  it("that crashes before it answers: not started again", async () => {
    await release("1.0.1", standIn("1.0.1", `setTimeout(() => { throw new Error("broken"); });`));
    await start();
    await expect(open()).rejects.toThrow();
    expect((await start()).version).toBe("1.0.0");
  });

  it("that hangs: given up on after 3 starts", async () => {
    await release("1.0.1", `setInterval(() => {}, 1000); await new Promise(() => {});`);
    await start();
    for (let i = 0; i < 3; i++) {
      const hung = spawn(process.execPath, [join(installed, "launcher.mjs")], { env: { ...process.env, MYELIN_HOME: home }, stdio: ["pipe", "ignore", "ignore"] });
      const ended = new Promise((done) => hung.on("exit", done));
      await soon(async () => expect((await readFile(join(home, "versions", "1.0.1", "TRIED"), "utf8")).length).toBe(i + 1));
      hung.kill();
      await ended;
    }
    const before = new Date(Date.now() - 60_000);
    await utimes(join(home, "versions", "1.0.1", "TRIED"), before, before);
    expect((await start()).version).toBe("1.0.0");
  });
});

describe("releasing", () => {
  it("sign.mjs refuses a key that installed copies don't trust", async () => {
    await writeFile(join(home, "s.mjs"), "");
    const other = generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }) as string;
    const env = { ...process.env, MYELIN_SIGNING_KEY: other, MYELIN_PUBLIC_KEY: publicKey(key.publicKey) };
    await expect(run(process.execPath, [here("../release/sign.mjs"), join(home, "s.mjs"), "1.0.1", url, join(home, "r.json")], { env })).rejects.toThrow(/isn't the one installed copies trust/);
    expect(existsSync(join(home, "r.json"))).toBe(false);
  });

  it("make-key.mjs makes a key that signs, once, and never inside the repository", async () => {
    const repo = join(home, "repo");
    await mkdir(join(repo, "editor", "mcp"), { recursive: true });
    await cp(here("../release"), join(repo, "editor", "mcp", "release"), { recursive: true });
    await writeFile(join(repo, "editor", "mcp", "release", "public-key.txt"), "");
    const make = (to: string) => run(process.execPath, [join(repo, "editor", "mcp", "release", "make-key.mjs"), to]);
    await expect(make(join(repo, "key.pem"))).rejects.toThrow(/outside this repository/);
    await make(join(home, "key.pem"));
    await writeFile(join(home, "s.mjs"), "");
    const env = { ...process.env, MYELIN_SIGNING_KEY: await readFile(join(home, "key.pem"), "utf8") };
    await run(process.execPath, [join(repo, "editor", "mcp", "release", "sign.mjs"), join(home, "s.mjs"), "1.0.1", url, join(home, "r.json")], { env });
    await expect(make(join(home, "key2.pem"))).rejects.toThrow(/There is a key already/);
  });

  // one installed without it never updates, and would have to be installed by hand once more
  it("has the key that installed copies will trust", async () => {
    expect((await readFile(here("../release/public-key.txt"), "utf8")).trim(), "run release/make-key.mjs: see README.md, Releasing").not.toBe("");
  });

  it("the real server runs from a release", async () => {
    await release("1.0.1", await readFile(SERVER, "utf8"));
    await start();
    const claude = await open();
    try {
      expect(claude.client.getServerVersion()!.version).toBe(REAL);
      expect((await claude.client.listTools()).tools.length).toBeGreaterThan(10);
      expect(onDisk("1.0.1", "GOOD")).toBe(true);
      expect((await claude.call("myelin_version")).text).toBe(`Myelin ${REAL}. It updates itself, and no newer version is waiting.`);
    } finally {
      await claude.close();
    }
    await release("1.0.2", standIn("1.0.2"));
    const next = await open();
    try {
      await soon(async () => expect((await next.call("myelin_version")).text).toMatch(/A newer version is here/));
    } finally {
      await next.close();
    }
  });
});

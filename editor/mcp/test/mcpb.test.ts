// The file teams install (dist/myelin.mcpb), unpacked and started as the Claude app does it: with the app's own code, which
// Anthropic publishes with the packer.
import { getMcpConfigForManifest, unpackExtension, type McpbManifestAny } from "@anthropic-ai/mcpb";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROTOCOL } from "../../app/src/plan/board.ts";
import { startClaude } from "./claude.ts";

const FILE = fileURLToPath(new URL("../dist/myelin.mcpb", import.meta.url));
let root = "";
let unpacked = "";
let manifest: McpbManifestAny;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "myelin-mcpb-"));
  unpacked = join(root, "Claude Extensions", "myelin");
  expect(await unpackExtension({ mcpbPath: FILE, outputDir: unpacked, silent: true })).toBe(true);
  manifest = JSON.parse(await readFile(join(unpacked, "manifest.json"), "utf8")) as McpbManifestAny;
});
afterAll(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

async function install(userConfig: Record<string, string>) {
  const config = await getMcpConfigForManifest({ manifest, extensionPath: unpacked, systemDirs: { HOME: homedir() }, userConfig, pathSeparator: sep });
  expect(config!.command).toBe("node");
  return startClaude({ cwd: root, home: join(root, "home"), viewers: true, args: config!.args!, env: config!.env! });
}

describe("the file for the Claude app", () => {
  it("starts with no project, lists the tools it says it has, and finds a cycle", async () => {
    const claude = await install({});
    try {
      const { tools } = await claude.client.listTools();
      const claudes = tools.filter((t) => (t._meta?.ui as { visibility?: string[] } | undefined)?.visibility?.includes("model") !== false);
      expect(claudes.map((t) => t.name).sort()).toEqual(manifest.tools!.map((t) => t.name).sort());
      expect(claude.client.getServerVersion()?.version).toBe(manifest.version);
      const r = await claude.call("find_cycles", { pickup: ["upper middle"], score: ["upper shot"] });
      expect(r.isError).toBe(false);
      expect(r.text).toMatch(/the editor's default robot/);
      expect(r.text).toMatch(/^1\. .*[\d.]+ s/m);
    } finally {
      await claude.close();
    }
  });

  it("uses the robot project picked in its settings", async () => {
    const project = join(root, "Our Robot 2027");
    await mkdir(project);
    await writeFile(join(project, "build.gradle"), "");
    const claude = await install({ project });
    try {
      // only an open project knows its paths
      expect((await claude.call("show_path", { names: ["Nope"] })).text).toMatch(/There is no path called "Nope". There are: none/);
    } finally {
      await claude.close();
    }
  });

  // a page and a server with different PROTOCOLs say to install it again, so there has to be a newer one to install
  it("has a new version whenever PROTOCOL is raised", () => {
    expect(Number(manifest.version.split(".")[1])).toBe(PROTOCOL);
  });
});

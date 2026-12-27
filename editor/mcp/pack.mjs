// Packs dist/myelin-mcp.mjs into dist/myelin.mcpb, the file that installs Myelin in the Claude app: a zip of manifest.json,
// the icon and the server. The packer is Anthropic's own, and checks the manifest. The version is package.json's.
// dist/plugin is the same server as a Claude Code plugin, which is what Anthropic's directory takes (README.md).
import { packExtension } from "@anthropic-ai/mcpb";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const file = (path) => join(here, path);
const { version } = JSON.parse(readFileSync(file("package.json"), "utf8"));
/** Copies a manifest with the version filled in. */
const versioned = (from, to) => writeFileSync(file(to), JSON.stringify({ ...JSON.parse(readFileSync(file(from), "utf8")), version }, null, 2) + "\n");

rmSync(file("dist/mcpb"), { recursive: true, force: true });
mkdirSync(file("dist/mcpb/server"), { recursive: true });
cpSync(file("dist/myelin-mcp.mjs"), file("dist/mcpb/server/myelin-mcp.mjs"));
cpSync(file("../app/public/icons/icon-512.png"), file("dist/mcpb/icon.png"));
versioned("manifest.json", "dist/mcpb/manifest.json");
if (!(await packExtension({ extensionPath: file("dist/mcpb"), outputPath: file("dist/myelin.mcpb") }))) process.exit(1);

rmSync(file("dist/plugin"), { recursive: true, force: true });
cpSync(file("plugin"), file("dist/plugin"), { recursive: true });
versioned("plugin/.claude-plugin/plugin.json", "dist/plugin/.claude-plugin/plugin.json");
cpSync(file("../app/public/icons/icon-512.png"), file("dist/plugin/.claude-plugin/icon.png"));
cpSync(file("dist/myelin-mcp.mjs"), file("dist/plugin/server/myelin-mcp.mjs"));

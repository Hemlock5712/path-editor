// Packs dist/myelin-mcp.mjs into dist/myelin.mcpb, the file that installs Myelin in the Claude app: a zip of manifest.json,
// the icon, the server and its launcher. The packer is Anthropic's own, and checks the manifest. The version is package.json's.
import { packExtension } from "@anthropic-ai/mcpb";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const file = (path) => join(here, path);
const json = (path) => JSON.parse(readFileSync(file(path), "utf8"));

rmSync(file("dist/mcpb"), { recursive: true, force: true });
mkdirSync(file("dist/mcpb/server"), { recursive: true });
cpSync(file("dist/myelin-mcp.mjs"), file("dist/mcpb/server/myelin-mcp.mjs"));
cpSync(file("dist/launcher.mjs"), file("dist/mcpb/server/launcher.mjs"));
cpSync(file("../app/public/icons/icon-512.png"), file("dist/mcpb/icon.png"));
writeFileSync(file("dist/mcpb/manifest.json"), JSON.stringify({ ...json("manifest.json"), version: json("package.json").version }, null, 2));
if (!(await packExtension({ extensionPath: file("dist/mcpb"), outputPath: file("dist/myelin.mcpb") }))) process.exit(1);

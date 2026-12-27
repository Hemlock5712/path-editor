#!/usr/bin/env node
// Myelin's MCP server over stdin and stdout: `node myelin-mcp.mjs [--project <folder>]`. Everything it needs is in the one
// file (the path maths too). Nothing may be printed to stdout but the protocol.

import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import wasm from "../../core/wasm/myelin_core.wasm";
import { useRust } from "../../core/src/index.ts";
import robotModel from "../../app/src/run3d/robots/2026.robot";
import viewer from "../dist/viewer.html";
import { CLAUDE_PORT } from "../../app/src/plan/board.ts";
import { createServer } from "./server.ts";

console.log = console.error;
useRust(new WebAssembly.Module(wasm as BufferSource));

const at = process.argv.indexOf("--project");
const folder = (at > 0 ? process.argv[at + 1] : process.env.MYELIN_PROJECT) ?? process.cwd();
await createServer({ viewer, robotModel, folder, port: Number(process.env.MYELIN_PORT ?? CLAUDE_PORT) }).connect(new StdioServerTransport());

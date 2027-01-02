// A stand-in for Claude: starts the built server over stdio as an app would, with or without viewers and questions.

import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { fileURLToPath } from "node:url";

export const SERVER = fileURLToPath(new URL("../dist/myelin-mcp.mjs", import.meta.url));

export interface Reply {
  readonly text: string;
  readonly isError: boolean;
  readonly raw: { content?: unknown; structuredContent?: { view?: string }; isError?: boolean };
}

export async function startClaude(options: { cwd: string; home: string; viewers?: boolean; port?: number; args?: readonly string[]; env?: Record<string, string>; answer?: (question: string) => { replace: boolean } | null }) {
  const client = new Client(
    { name: "test", version: "1" },
    {
      capabilities: {
        ...(options.viewers ? { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } } : {}),
        ...(options.answer ? { elicitation: { form: {} } } : {}),
      },
    },
  );
  const questions: string[] = [];
  if (options.answer) {
    client.setRequestHandler("elicitation/create", async (r) => {
      questions.push(r.params.message);
      const content = options.answer!(r.params.message);
      return content ? { action: "accept", content } : { action: "decline" };
    });
  }
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [...(options.args ?? [SERVER])], cwd: options.cwd, env: { ...getDefaultEnvironment(), MYELIN_UPDATES: "off", ...options.env, MYELIN_HOME: options.home, MYELIN_PORT: String(options.port ?? 0) }, stderr: "inherit" }));
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Reply> => {
    const raw = (await client.callTool({ name, arguments: args })) as Reply["raw"] & { content: { text: string }[] };
    return { text: raw.content.map((c) => c.text).join("\n"), isError: raw.isError === true, raw };
  };
  return { client, call, questions, close: () => client.close() };
}

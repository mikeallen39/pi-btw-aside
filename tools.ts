import { requireSafe, component, projectPath } from "./paths.ts";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { createReadTool } from "@earendil-works/pi-coding-agent";
import type { Tool, ToolCall, Message } from "@earendil-works/pi-ai";

import { changes, change, type Review } from "./changes.ts";
const readTools: Tool[] = ["read", "ls", "find", "grep"].map((name) => ({
  name,
  description: (
    {
      read: "Read UTF8 text, optional 1-based offset and line limit",
      ls: "List directory",
      find: "Recursive literal filename substring",
      grep: "Recursive literal text search",
    } as Record<string, string>
  )[name],
  parameters: {
    type: "object",
    properties: {
      path: { type: "string" },
      ...(["find", "grep"].includes(name)
        ? { pattern: { type: "string" } }
        : {}),
      ...(name === "read"
        ? { offset: { type: "integer" }, limit: { type: "integer" } }
        : {}),
    },
    required: name === "read" ? ["path"] : name === "ls" ? [] : ["pattern"],
    additionalProperties: false,
  },
}));
export const tools = [...readTools, ...changes];
export async function execute(
  cwd: string,
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
  review?: Review,
) {
  if (changes.some((t) => t.name === name)) {
    requireSafe(typeof review === "function");
    return change(cwd, name, args, signal, review);
  }
  requireSafe(readTools.some((t) => t.name === name));
  const { root, target, inspect, readFile, overBudget } = await projectPath(
    cwd,
    args.path ?? ".",
    signal,
  );
  if (name === "read") {
    const offset = Number(args.offset ?? 1),
      limit = Number(args.limit ?? 300);
    requireSafe(
      Number.isSafeInteger(offset) &&
        offset > 0 &&
        Number.isSafeInteger(limit) &&
        limit > 0 &&
        limit <= 1000,
    );
    requireSafe((await inspect(target)).isFile());
    const reader = createReadTool(root, {
      operations: {
        readFile,
        access: async (f) => {
          requireSafe(f === target);
          await inspect(f);
        },
        detectImageMimeType: async () => null,
      },
    });
    const r = await reader.execute(
      "read",
      { path: target, offset, limit },
      signal,
    );
    return r.content.map((x) => (x.type === "text" ? x.text : "")).join("");
  }
  const p = args.pattern;
  requireSafe(
    name === "ls" || (typeof p === "string" && p.length && p.length <= 256),
  );
  const out: string[] = [];
  let count = 0;
  async function visit(file: string, depth: number): Promise<void> {
    const st = await inspect(file);
    const rel = path.relative(root, file);
    if (name === "find" && path.basename(file).includes(String(p)))
      out.push(rel);
    if (st.isDirectory()) {
      if (depth >= 16) {
        out.push("[depth limit]");
        return;
      }
      for await (const entry of await fs.opendir(file)) {
        signal.throwIfAborted();
        if (++count > 1500 || out.length >= 100) return;
        try {
          component(entry.name);
          const next = path.join(file, entry.name);
          if (name === "ls") {
            await inspect(next);
            out.push(entry.name);
          } else await visit(next, depth + 1);
        } catch {
          signal.throwIfAborted();
        }
      }
    } else if (name === "grep") {
      const lines = (await readFile(file)).toString().split("\n");
      for (let i = 0; i < lines.length && out.length < 100; i++)
        if (lines[i].includes(String(p)))
          out.push(rel + ":" + (i + 1) + " " + lines[i].slice(0, 500));
    }
  }
  await visit(target, 0);
  if (count > 1500 || out.length >= 100 || overBudget()) out.push("[limit]");
  return out.join("\n") || "[no visible matches]";
}
export async function dispatch(
  cwd: string,
  t: ToolCall,
  signal: AbortSignal,
  review?: Review,
): Promise<Message> {
  let text = "Denied or unavailable",
    isError = true;
  try {
    text = await execute(cwd, t.name, t.arguments, signal, review);
    isError = false;
  } catch {
    signal.throwIfAborted();
  }
  return {
    role: "toolResult",
    toolCallId: t.id,
    toolName: t.name,
    content: [{ type: "text", text }],
    isError,
    timestamp: Date.now(),
  };
}

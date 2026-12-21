import * as fs from "node:fs/promises";
import * as path from "node:path";
import { createReadTool } from "@earendil-works/pi-coding-agent";
import type { Tool, ToolCall, Message } from "@earendil-works/pi-ai";

export const tools: Tool[] = ["read", "ls", "find", "grep"].map((name) => ({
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
function requireSafe(ok: unknown): asserts ok {
  if (!ok) throw Error("denied");
}
function component(name: string) {
  requireSafe(name.toLowerCase() !== "btw-aside");
  requireSafe(
    !/[<>:"|?*\x00-\x1f]|[ .]$/.test(name) &&
      !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name),
  );
  requireSafe(
    !/^(\.|node_modules$|appdata$|user data$|firefox$|chromium$|chrome$|edge$|profiles$|key4\.db|web data|history$|local storage|session storage|windows$|system32$|keychains?$|credentials?|secrets?|auth\.json|id_(rsa|ed25519|ecdsa|dsa)|login data|cookies|local state|places\.sqlite|logins\.json|known_hosts)|\.(pem|pfx|key|kdbx|p12|ppk|jks|sqlite|db)$/i.test(
      name,
    ),
  );
}
export async function execute(
  cwd: string,
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
) {
  requireSafe(tools.some((t) => t.name === name));
  // Reject redirected working directories, including replaced project roots.
  requireSafe(!path.resolve(cwd).startsWith("\\\\"));
  const root = await fs.realpath(cwd);
  requireSafe(
    !root.split(path.sep).some((part) => part.toLowerCase() === "btw-aside"),
  );
  requireSafe(path.relative(root, path.resolve(cwd)) === "");
  requireSafe(root !== path.parse(root).root && !root.startsWith("\\\\"));
  requireSafe(
    !/(?:^|[\\/])(?:\.ssh|\.pi|\.aws|\.gnupg|AppData|Keychains|User Data|\.mozilla|\.config[\\/](?:chromium|google-chrome))(?:[\\/]|$)/i.test(
      root,
    ),
  );
  const raw = args.path ?? ".";
  requireSafe(
    typeof raw === "string" &&
      !path.isAbsolute(raw) &&
      !raw.startsWith("\\") &&
      !raw.includes(":"),
  );
  const pieces = raw.split(/[\\/]/).filter((x) => x && x !== ".");
  requireSafe(pieces.length < 64);
  async function inspect(file: string) {
    signal.throwIfAborted();
    const rel = path.relative(root, file);
    requireSafe(!path.isAbsolute(rel) && !rel.startsWith(".."));
    const stat = await fs.lstat(file);
    requireSafe(
      !stat.isSymbolicLink() &&
        (stat.isDirectory() || (stat.isFile() && stat.nlink === 1)),
    );
    requireSafe((await fs.realpath(file)) === file);
    return stat;
  }
  let target = root;
  for (const part of pieces) {
    component(part);
    target = path.join(target, part);
    await inspect(target);
  }
  let bytes = 0;
  async function readFile(file: string) {
    const st = await inspect(file);
    requireSafe(
      st.isFile() &&
        st.size <= 1024 * 1024 &&
        (bytes += st.size) <= 8 * 1024 * 1024,
    );
    const fd = await fs.open(file, "r");
    try {
      const opened = await fd.stat();
      requireSafe(
        opened.isFile() &&
          opened.dev === st.dev &&
          opened.ino === st.ino &&
          opened.nlink === 1,
      );
      await inspect(file);
      const buf = Buffer.alloc(st.size);
      let pos = 0;
      while (pos < buf.length) {
        signal.throwIfAborted();
        const { bytesRead } = await fd.read(buf, pos, buf.length - pos, pos);
        if (!bytesRead) break;
        pos += bytesRead;
      }
      const b = buf.subarray(0, pos);
      requireSafe(!b.includes(0));
      return b;
    } finally {
      await fd.close();
    }
  }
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
  if (count > 1500 || out.length >= 100 || bytes > 8388608) out.push("[limit]");
  return out.join("\n") || "[no visible matches]";
}
export async function dispatch(
  cwd: string,
  t: ToolCall,
  signal: AbortSignal,
): Promise<Message> {
  let text = "Denied or unavailable",
    isError = true;
  try {
    text = await execute(cwd, t.name, t.arguments, signal);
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

import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import {
  generateDiffString,
  getAgentDir,
} from "@earendil-works/pi-coding-agent";
import type { Tool } from "@earendil-works/pi-ai";
import { projectPath, requireSafe } from "./paths.ts";

export const changes: Tool[] = ["edit", "write"].map((name) => {
  const required =
    name === "edit" ? ["path", "oldText", "newText"] : ["path", "content"];
  return {
    name,
    description:
      (name === "edit"
        ? "Replace one unique exact oldText with newText in a UTF-8 file."
        : "Create or replace one UTF-8 file with content in an existing directory.") +
      " Project-relative path. Requires separate user approval for every change.",
    parameters: {
      type: "object",
      properties: Object.fromEntries(
        required.map((k) => [k, { type: "string" }]),
      ),
      required,
      additionalProperties: false,
    },
  };
});
export type Review = (preview: string, signal: AbortSignal) => Promise<boolean>;
const limit = 128 * 1024;
function text(value: unknown): asserts value is string {
  requireSafe(
    typeof value === "string" &&
      Buffer.byteLength(value) <= limit &&
      Buffer.from(value).toString("utf8") === value &&
      !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(value),
  );
}
function display(value: string) {
  return value
    .replace(/[\\\p{Cf}\r\t\u2028\u2029]/gu, (c) =>
      c === "\\" ? "\\\\" : "\\u{" + c.codePointAt(0)!.toString(16) + "}",
    )
    .replace(/ +$/gm, (spaces) => "\\s{" + spaces.length + "}");
}
async function capture(cwd: string, file: string, signal: AbortSignal) {
  const { root, target, exists, inspect, readFile } = await projectPath(
    cwd,
    file,
    signal,
    true,
  );
  requireSafe(target !== root);
  const relative = path.relative(path.resolve(getAgentDir()), target);
  requireSafe(
    relative.startsWith(".." + path.sep) || path.isAbsolute(relative),
  );
  const parent = await inspect(path.dirname(target));
  requireSafe(parent.isDirectory());
  const stat = exists ? await inspect(target) : undefined;
  if (stat) {
    requireSafe(
      stat.isFile() &&
        stat.size <= limit &&
        (stat.mode & 0o222) !== 0 &&
        !(stat.mode & 0o7000),
    );
    if (process.platform !== "win32")
      requireSafe(stat.uid === process.getuid?.());
  }
  const bytes = exists ? await readFile(target) : Buffer.alloc(0);
  const content = bytes.toString("utf8");
  text(content);
  requireSafe(
    bytes.equals(Buffer.from(content)) && (!stat || stat.size === bytes.length),
  );
  return {
    target,
    relative: path.relative(root, target),
    content,
    exists,
    mode: stat?.mode,
    identity: [
      parent.dev,
      parent.ino,
      stat?.dev,
      stat?.ino,
      stat?.mtimeMs,
      stat?.ctimeMs,
      stat?.mode,
    ].join(":"),
  };
}
export async function change(
  cwd: string,
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
  review: Review,
) {
  const file = args.path;
  requireSafe(
    (name === "edit" || name === "write") &&
      typeof file === "string" &&
      file.length > 0 &&
      file.length <= 512 &&
      !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(file) &&
      !/[\\/]$/.test(file),
  );
  const before = await capture(cwd, file, signal);
  let after: string;
  if (name === "edit") {
    const { oldText, newText } = args;
    text(oldText);
    text(newText);
    const at = before.content.indexOf(oldText);
    requireSafe(
      before.exists &&
        oldText.length > 0 &&
        at >= 0 &&
        before.content.indexOf(oldText, at + 1) < 0,
    );
    after =
      before.content.slice(0, at) +
      newText +
      before.content.slice(at + oldText.length);
  } else {
    text(args.content);
    after = args.content;
  }
  text(after);
  if (before.exists && before.content === after) return "No change.";
  const a = display(before.content),
    b = display(after);
  requireSafe(a.split("\n").length + b.split("\n").length <= 4000);
  const { diff } = generateDiffString(a, b);
  const label = before.exists
    ? name === "edit"
      ? "EDIT"
      : "REPLACE"
    : "CREATE";
  const preview =
    label +
    "  " +
    JSON.stringify(before.relative) +
    "\n" +
    Buffer.byteLength(before.content) +
    " → " +
    Buffer.byteLength(after) +
    " bytes\nFinal LF: " +
    before.content.endsWith("\n") +
    " → " +
    after.endsWith("\n") +
    "\n\n" +
    (diff || "(empty file)");
  signal.throwIfAborted();
  if ((await review(preview, signal)) !== true) throw Error("Denied");
  signal.throwIfAborted();
  const verify = async () => {
    const now = await capture(cwd, file, signal);
    requireSafe(
      now.target === before.target &&
        now.identity === before.identity &&
        now.exists === before.exists &&
        now.content === before.content,
    );
    signal.throwIfAborted();
  };
  await verify();
  // Stage only after approval. Never truncate a path supplied by the model.
  const tmp = path.join(
    path.dirname(before.target),
    ".btw-" + randomUUID() + ".tmp",
  );
  const fd = await fs.open(tmp, "wx", 0o600);
  let moved = false;
  try {
    let saved;
    try {
      await fd.writeFile(after, "utf8");
      if (before.mode !== undefined && process.platform !== "win32")
        await fd.chmod(before.mode & 0o777);
      await fd.sync();
      saved = await fd.stat();
    } finally {
      await fd.close();
    }
    await verify();
    const staged = await fs.lstat(tmp);
    requireSafe(
      staged.isFile() &&
        staged.nlink === 1 &&
        saved.dev === staged.dev &&
        saved.ino === staged.ino &&
        saved.size === staged.size,
    );
    signal.throwIfAborted();
    if (before.exists) {
      await fs.rename(tmp, before.target);
      moved = true;
    } else await fs.link(tmp, before.target);
  } finally {
    if (!moved) await fs.unlink(tmp);
  }
  return "Approved and saved.";
}

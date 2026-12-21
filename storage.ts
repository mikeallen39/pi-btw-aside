import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import {
  getAgentDir,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Exchange } from "./session.ts";

export interface Thread {
  id: string;
  updated: number;
  transcript: Exchange[];
  memory: string;
  boundary: number;
}
export interface Library {
  version: 1;
  key: string;
  active: string;
  threads: Thread[];
}
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const maxBytes = 16 * 1024 * 1024;
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Invalid or unsafe BTW storage");
}
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";

export function sessionKey(c: ExtensionContext) {
  const file = c.sessionManager.getSessionFile?.();
  if (!file) return "";
  const full = path.resolve(file);
  return hash(
    JSON.stringify([
      c.sessionManager.getSessionId(),
      process.platform === "win32" ? full.toLowerCase() : full,
    ]),
  );
}
function validate(data: Library, key: string) {
  check(data.version === 1 && data.key === key && Array.isArray(data.threads));
  const ids = new Set<string>();
  for (const item of data.threads) {
    check(
      typeof item.id === "string" &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
          item.id,
        ) &&
        !ids.has(item.id),
    );
    ids.add(item.id);
    check(
      Number.isSafeInteger(item.updated) &&
        item.updated >= 0 &&
        item.updated < 8.64e15,
    );
    check(
      Array.isArray(item.transcript) &&
        typeof item.memory === "string" &&
        Number.isSafeInteger(item.boundary) &&
        item.boundary >= 0 &&
        item.boundary <= item.transcript.length,
    );
    for (const pair of item.transcript)
      check(
        typeof pair.question === "string" && typeof pair.response === "string",
      );
  }
  check(ids.size ? ids.has(data.active) : data.active === "");
  return data;
}

// One document per Pi session. A stale second process must never overwrite a newer revision.
export class HistoryFile {
  readonly dir: string;
  readonly file: string;
  readonly key: string;
  private revision = "";
  constructor(key: string, root = getAgentDir()) {
    check(/^[a-f0-9]{64}$/.test(key));
    this.key = key;
    this.dir = path.resolve(root, "btw-aside");
    this.file = path.join(this.dir, key + ".json");
  }
  private async directory(create: boolean) {
    if (create)
      await fs.mkdir(this.dir, { mode: 0o700 }).catch((e) => {
        if (e.code !== "EEXIST") throw e;
      });
    const info = await fs.lstat(this.dir);
    check(info.isDirectory() && !info.isSymbolicLink());
    if (process.platform !== "win32")
      check(info.uid === process.getuid?.() && (info.mode & 0o077) === 0);
  }
  private async read() {
    const st = await fs.lstat(this.file).catch((e) => {
      if (!missing(e)) throw e;
    });
    if (!st) return;
    check(
      st.isFile() &&
        !st.isSymbolicLink() &&
        st.nlink === 1 &&
        st.size <= maxBytes,
    );
    if (process.platform !== "win32")
      check(st.uid === process.getuid?.() && (st.mode & 0o077) === 0);
    const f = await fs.open(this.file, "r");
    try {
      const opened = await f.stat();
      check(
        st.ino === opened.ino &&
          st.dev === opened.dev &&
          opened.size <= maxBytes,
      );
      return await f.readFile("utf8");
    } finally {
      await f.close();
    }
  }
  async load(): Promise<Library | undefined> {
    try {
      await this.directory(false);
    } catch (e) {
      if (missing(e)) return;
      throw e;
    }
    const raw = await this.read();
    if (raw === undefined) return;
    const data = validate(JSON.parse(raw), this.key);
    this.revision = hash(raw);
    return data;
  }
  async write(raw: string | undefined) {
    if (raw !== undefined) check(Buffer.byteLength(raw) <= maxBytes);
    await this.directory(true);
    const lock = this.file + ".lock";
    await fs.mkdir(lock, { mode: 0o700 });
    try {
      const previous = await this.read();
      check((previous === undefined ? "" : hash(previous)) === this.revision);
      if (raw === undefined) {
        if (previous !== undefined) await fs.unlink(this.file);
        this.revision = "";
        return;
      }
      const tmp = this.file + "." + randomUUID() + ".tmp";
      const f = await fs.open(tmp, "wx", 0o600);
      try {
        try {
          await f.writeFile(raw);
          await f.sync();
        } finally {
          await f.close();
        }
        await fs.rename(tmp, this.file);
        this.revision = hash(raw);
      } catch (e) {
        await fs.unlink(tmp).catch(() => {});
        throw e;
      }
    } finally {
      await fs.rmdir(lock);
    }
  }
}

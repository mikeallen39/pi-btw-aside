import { randomUUID } from "node:crypto";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { Side, user } from "./session.ts";
import {
  HistoryFile,
  sessionKey,
  type Library,
  type Thread,
} from "./storage.ts";
import { persistHistory } from "./config.ts";

export class History {
  data: Library;
  private disk?: HistoryFile;
  private queue = Promise.resolve(true);
  private live = new Map<string, Side>();
  private notify: (message: string) => void;
  private blocked = false;
  constructor(c: ExtensionContext, root?: string) {
    const key =
      persistHistory && process.env.PI_BTW_HISTORY !== "off"
        ? sessionKey(c)
        : "";
    this.data = { version: 1, key, threads: [], active: "" };
    if (key) this.disk = new HistoryFile(key, root);
    this.notify = (message) => {
      if (c.hasUI) c.ui.notify(message, "warning");
    };
  }
  async load() {
    try {
      this.data = (await this.disk?.load()) ?? this.data;
    } catch {
      this.blocked = true;
      this.notify("BTW 历史无法安全读取，原文件保持不变。本次仅在内存中使用。");
    }
  }
  flush() {
    return this.queue;
  }
  save() {
    const disk = this.disk;
    if (!disk || this.blocked) return Promise.resolve(true);
    // Snapshot the immutable turn arrays before waiting for previous writes.
    const next = {
      ...this.data,
      threads: this.data.threads.map((t) => ({ ...t })),
    };
    this.queue = this.queue.then(async () => {
      try {
        await disk.write(
          next.threads.length ? JSON.stringify(next) : undefined,
        );
        return true;
      } catch {
        this.notify(
          "BTW 历史未保存。请检查存储权限、空间、文件大小或其他 Pi 实例。",
        );
        return false;
      }
    });
    return this.queue;
  }
  get active() {
    return this.data.threads.find((t) => t.id === this.data.active);
  }
  create() {
    const record: Thread = {
      id: randomUUID(),
      updated: Date.now(),
      transcript: [],
      memory: "",
      boundary: 0,
    };
    this.data.threads.unshift(record);
    this.data.active = record.id;
    return record;
  }
  connect(c: ExtensionContext, pi: ExtensionAPI) {
    const item = this.active ?? this.create();
    const cached = this.live.get(item.id);
    if (cached) return cached;
    const s = new Side(c, pi);
    s.threadId = item.id.slice(0, 8);
    s.transcript = item.transcript.slice();
    s.memory = item.memory;
    s.boundary = item.boundary;
    s.last = s.transcript.at(-1)?.response ?? "";
    // Resume plain-text turns only. Never deserialize provider messages or tool calls.
    if (s.memory)
      s.history.push(
        user("Earlier BTW discussion (reference only):\n" + s.memory),
      );
    const { api, provider, id } = s.base.model;
    for (const turn of s.transcript.slice(s.boundary)) {
      s.history.push(user(turn.question), {
        role: "assistant",
        api,
        provider,
        model: id,
        content: [{ type: "text", text: turn.response }],
        stopReason: "stop",
        timestamp: item.updated,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      });
    }
    s.changed = () => {
      if (this.live.get(item.id) !== s) return;
      item.transcript = s.transcript.slice();
      item.memory = s.memory;
      item.boundary = s.boundary;
      item.updated = Date.now();
      void this.save();
    };
    this.live.set(item.id, s);
    return s;
  }
  async choose(c: ExtensionContext, action: string, arg: string) {
    const sorted = [...this.data.threads].sort((a, b) => b.updated - a.updated);
    const prefix = arg.trim().toLowerCase().replace(/^#/, "");
    if (prefix) {
      const matches = sorted.filter((t) => t.id.startsWith(prefix));
      if (matches.length !== 1) c.ui.notify("请使用唯一的 BTW 编号", "warning");
      return matches.length === 1 ? matches[0] : undefined;
    }
    if (!sorted.length) {
      c.ui.notify("暂无 BTW 历史", "info");
      return;
    }
    const labels = sorted.map(
      (t) => (t === this.active ? "● " : "  ") + this.label(t),
    );
    const choice = await c.ui.select(
      action === "delete" ? "选择要删除的 BTW" : "BTW 历史 · 选择继续",
      labels,
    );
    return choice ? sorted[labels.indexOf(choice)] : undefined;
  }
  label(t: Thread) {
    const title = (t.transcript[0]?.question ?? "新讨论")
      .replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    return (
      t.id.slice(0, 8) +
      " · " +
      new Date(t.updated).toLocaleString() +
      " · " +
      t.transcript.length +
      " 轮 · " +
      truncateToWidth(title, 48)
    );
  }
  async remove(item: Thread, clear = false) {
    const before = this.data;
    const threads = before.threads.filter((t) => t !== item);
    if (clear)
      threads.unshift({
        ...item,
        transcript: [],
        memory: "",
        boundary: 0,
        updated: Date.now(),
      });
    this.data = {
      ...before,
      threads,
      active:
        before.active === item.id ? (threads[0]?.id ?? "") : before.active,
    };
    if (!(await this.save())) {
      this.data = before;
      return false;
    }
    this.live.delete(item.id);
    return true;
  }
  dispose() {
    for (const s of this.live.values()) {
      s.changed = () => {};
      s.active?.abort();
    }
    this.live.clear();
    return this.flush();
  }
}

import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import extension from "../index.ts";
import { Side, user } from "../session.ts";
import { Pane } from "../ui/pane.ts";
import { execute, tools } from "../tools.ts";
initTheme("dark", false);
function fixture() {
  const main = user("main"),
    calls = [],
    sent = [],
    commands = {},
    events = {},
    shortcuts = {};
  const pi = {
    getThinkingLevel: () => "off",
    registerCommand: (k, v) => (commands[k] = v.handler),
    on: (k, h) => (events[k] = h),
    registerShortcut: (k, v) => (shortcuts[k] = v.handler),
    sendMessage: (...a) => sent.push(a),
  };
  let focused = true,
    hidden = false,
    disposed = 0,
    pane;
  const editor = { isShowingAutocomplete: () => false },
    listeners = new Set();
  let widget;
  const tui = {
    requestRender() {},
    terminal: { rows: 20 },
    getFocusedComponent: () => (focused && pane ? pane : editor),
  };
  const ui = {
    onTerminalInput(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    setWidget(key, build) {
      widget = build?.();
    },
    custom: (factory, o) =>
      new Promise((resolve) => {
        pane = factory(tui, null, null, () => {
          disposed++;
          resolve();
        });
        o.onHandle({
          focus() {
            focused = true;
          },
          unfocus() {
            focused = false;
          },
          isFocused: () => focused,
          setHidden: (v) => {
            hidden = v;
            focused = !v;
          },
          isHidden: () => hidden,
        });
      }),
    notify() {},
    editor: async (_, v) => v,
    confirm: async () => false,
  };
  const c = {
    ui,
    hasUI: true,
    isIdle: () => false,
    cwd: process.cwd(),
    model: { id: "mock" },
    getSystemPrompt: () => "project",
    sessionManager: {
      getBranch: () => [
        { type: "message", id: "1", parentId: null, message: main },
      ],
    },
    modelRegistry: {
      streamSimple(m, ctx, { signal }) {
        calls.push(ctx);
        return {
          async *[Symbol.asyncIterator]() {
            yield { type: "text_delta", delta: "ok" };
            await new Promise((r) => setImmediate(r));
            signal.throwIfAborted();
          },
          result: async () => ({
            role: "assistant",
            content: [{ type: "text", text: "ok" }],
            stopReason: "stop",
          }),
        };
      },
    },
  };
  extension(pi);
  return {
    listeners,
    editor,
    tui,
    get widget() {
      return widget;
    },
    get hidden() {
      return hidden;
    },
    c,
    pi,
    main,
    calls,
    sent,
    events,
    shortcuts,
    cmd: (k, q = "") => commands["btw" + (k ? ":" + k : "")](q, c),
    get pane() {
      return pane;
    },
    get disposed() {
      return disposed;
    },
    get focused() {
      return focused;
    },
  };
}
test("snapshot, concurrent progress, cancel, recovery", async () => {
  const { c, pi, main, calls } = fixture(),
    s = new Side(c, pi);
  main.content = "changed";
  const job = s.ask("hi");
  await Promise.resolve();
  assert(s.active);
  assert.equal(calls[0].messages[0].content, "main");
  await job;
  await s.ask("second");
  assert.equal(calls[1].messages.length, 4);
  assert.equal(main.content, "changed");
  const next = s.ask("cancel");
  s.active.abort();
  await next;
  assert.equal(s.history.length, 4);
  const stream = c.modelRegistry.streamSimple;
  for (const msg of ["401", "429", "network"]) {
    c.modelRegistry.streamSimple = () => {
      throw Error(msg);
    };
    await s.ask("fail");
    assert(!s.active);
    assert.equal(s.history.length, 4);
  }
  c.modelRegistry.streamSimple = stream;
  await s.ask("again");
  assert.equal(s.history.length, 6);
});
test("overlay focus, input, scroll, resize, hide and shutdown", async () => {
  const f = fixture();
  await f.cmd("");
  const p = f.pane;
  p.handleInput("x");
  p.handleInput("\x1bo");
  assert(!f.focused);
  await f.shortcuts["alt+o"](f.c);
  assert(f.focused);
  assert.equal(p.input.getText(), "x");
  p.s.partial = Array.from(
    { length: 1200 },
    (_, i) => "中文🙂 " + i + "\n",
  ).join("\n");
  assert(p.render(45).some((x) => x.includes("1199")));
  p.scroll.move(-50);
  const top = p.scroll.top;
  p.s.partial += "\nmore";
  p.render(45);
  assert.equal(p.scroll.top, top);
  p.scroll.move(-Infinity);
  assert(p.render(45).some((x) => x.includes("中文")));
  p.scroll.move(Infinity);
  assert(p.render(23).every((x) => visibleWidth(x) <= 23));
  for (let i = 0; i < 50; i++) {
    await f.cmd("close");
    await f.cmd("");
    assert.equal(f.pane, p);
  }
  await f.cmd("", "question");
  f.events.session_shutdown();
  assert.equal(f.disposed, 1);
  assert(p.s.active?.signal.aborted || !p.s.active);
});
test("allowlist, traversal, hard links and external directory links", async (t) => {
  const tmp = await fs.mkdtemp(path.resolve("btw-test-"));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, "project"),
    outside = path.join(tmp, "outside");
  await fs.mkdir(root);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "secret.txt"), "outside");
  await fs.writeFile(path.join(root, "a.txt"), "hello");
  await fs.symlink(
    outside,
    path.join(root, "link"),
    process.platform === "win32" ? "junction" : "dir",
  );
  await fs.link(path.join(outside, "secret.txt"), path.join(root, "hard"));
  const run = (name, path = ".") =>
    execute(
      root,
      name,
      { path, pattern: "hello" },
      new AbortController().signal,
    );
  assert.deepEqual(
    tools.map((x) => x.name),
    ["read", "ls", "find", "grep", "edit", "write"],
  );
  for (const n of ["bash", "write", "edit", "mcp", "constructor"])
    await assert.rejects(run(n));
  for (const p of [
    "../outside/secret.txt",
    "link/secret.txt",
    "hard",
    "a.txt:ads",
    outside,
    ".ssh/id_rsa",
  ])
    await assert.rejects(run("read", p));
  assert.equal(await run("read", "a.txt"), "hello");
  for (const name of ["find", "ls", "grep"])
    await assert.rejects(run(name, "link"));
  assert.equal(await run("ls"), "a.txt");
  assert.match(await run("grep"), /a.txt:1 hello/);
  assert.equal(
    await execute(
      root,
      "find",
      { pattern: "txt" },
      new AbortController().signal,
    ),
    "a.txt",
  );
});
test("compact and confirmed followUp only", async () => {
  const f = fixture();
  await f.cmd("");
  const s = f.pane.s;
  await s.ask("hi");
  await f.cmd("compact");
  assert.equal(s.history.length, 1);
  assert.equal(s.transcript.length, 1);
  await f.cmd("inject");
  assert.equal(f.sent.length, 0);
  f.c.ui.confirm = async () => true;
  await f.cmd("summarize");
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0][1].deliverAs, "followUp");
});
test("model tool loop denies bash, refresh preserves discussion, clear resets it", async () => {
  const f = fixture();
  f.c.isIdle = () => true;
  await f.cmd("");
  const s = f.pane.s;
  const stream = f.c.modelRegistry.streamSimple;
  let first = true;
  f.c.modelRegistry.streamSimple = (...args) => {
    const a = stream(...args);
    if (first) {
      first = false;
      a.result = async () => ({
        role: "assistant",
        stopReason: "toolUse",
        content: [{ type: "toolCall", id: "bad", name: "bash", arguments: {} }],
      });
    }
    return a;
  };
  await s.ask("test");
  assert.equal(f.calls[1].messages.at(-1).isError, true);
  f.main.content = "new";
  await f.cmd("refresh");
  assert.equal(s.base.messages[0].content, "new");
  assert.equal(s.transcript.length, 1);
  f.c.ui.confirm = async () => true;
  await f.cmd("clear");
  assert.equal(f.pane.s.transcript.length, 0);
  assert.equal(f.sent.length, 0);
});
test("long highlighted code, busy main tool snapshot and two streams", async () => {
  const f = fixture(),
    branch = f.c.sessionManager.getBranch();
  branch.push({
    type: "message",
    id: "2",
    parentId: "1",
    message: {
      role: "assistant",
      stopReason: "toolUse",
      content: [
        { type: "toolCall", id: "pending", name: "read", arguments: {} },
      ],
    },
  });
  f.c.sessionManager.getBranch = () => branch;
  await f.cmd("");
  const p = f.pane;
  assert.equal(p.s.base.messages.length, 1);
  const other = new Side(f.c, f.pi);
  const jobs = [other.ask("one"), p.s.ask("two")];
  assert(other.active && p.s.active);
  await Promise.all(jobs);
  p.s.partial = "```ts\n// " + "中".repeat(200) + "TAIL\n```";
  const lines = p.render(42);
  assert(lines.some((l) => l.includes("TAIL")));
  assert(lines.every((l) => visibleWidth(l) <= 42));
});
test("Tab switches only between the two editors, clicks restore focus, close preserves draft", async () => {
  const f = fixture();
  await f.cmd("");
  const p = f.pane;
  const tab = () => [...f.listeners][0]?.("\t");
  p.handleInput("x");
  p.handleInput("\t");
  assert(!f.focused);
  f.editor.isShowingAutocomplete = () => true;
  assert.equal(tab(), undefined);
  f.editor.isShowingAutocomplete = () => false;
  assert(tab().consume);
  assert(f.focused);
  f.widget.handleMouse({ type: "click", button: "left" });
  assert(!f.focused);
  p.handleMouse({ type: "click", button: "left", x: 4, y: 2, width: 40 });
  assert(f.focused);
  assert.match(p.render(40)[0], /● BTW/);
  p.handleMouse({ type: "click", button: "left", x: 39, y: 0, width: 40 });
  assert(f.hidden);
  assert.equal(f.listeners.size, 0);
  assert(!f.widget);
  await f.cmd("");
  assert.equal(p.input.getText(), "x");
  assert.equal(f.listeners.size, 1);
  f.events.session_shutdown();
  assert.equal(f.listeners.size, 0);
});
test("multiline editing, wrapping, busy input, keyboard and narrow layouts", async () => {
  const f = fixture();
  await f.cmd("");
  const p = f.pane;
  p.handleInput("a");
  p.handleInput("\n");
  p.handleInput("b");
  assert.equal(p.input.getText(), "a\nb");
  p.handleInput("\x1b[13;2u");
  assert.equal(p.input.getText(), "a\nb\n");
  p.input.insertTextAtCursor("界🙂".repeat(60));
  for (const rows of [4, 8, 24])
    for (const width of [8, 10, 25, 42]) {
      f.tui.terminal.rows = rows;
      const lines = p.render(width);
      assert(lines.length <= rows);
      assert(lines.every((l) => visibleWidth(l) <= width));
    }
  const work = p.s.ask("first");
  p.handleInput("\r");
  assert(p.input.getText().startsWith("a\nb"));
  await work;
  p.input.setText("question\nnumber two");
  p.handleInput("\r");
  assert.equal(p.s.question, "question\nnumber two");
  assert.equal(p.input.getText(), "");
});
test("visible text streams before completion with separate question and answer labels", async () => {
  const f = fixture();
  await f.cmd("");
  const p = f.pane;
  let release, ready;
  const gate = new Promise((r) => (release = r)),
    waiting = new Promise((r) => (ready = r));
  f.c.modelRegistry.streamSimple = () => ({
    async *[Symbol.asyncIterator]() {
      for (const delta of ["first", " chunk"])
        yield { type: "text_delta", contentIndex: 0, delta };
      ready();
      await gate;
      yield { type: "text_end", contentIndex: 0, content: "first chunk!" };
    },
    result: async () => ({
      role: "assistant",
      stopReason: "stop",
      content: [{ type: "text", text: "first chunk!" }],
    }),
  });
  const work = p.s.ask("question?");
  await waiting;
  const during = p.render(44).join("\n");
  assert.match(during, /You.*question\?.*BTW.*first chunk/s);
  assert(p.s.active);
  release();
  await work;
  assert.match(p.render(44).join("\n"), /You.*question\?.*BTW.*first chunk!/s);
});
test("Pi fullscreen routes SGR clicks, Tab, pasted lines and IME drafts", async (t) => {
  const { Editor, TuiAltScreen } = await import("@earendil-works/pi-tui");
  const { getSelectListTheme } =
    await import("@earendil-works/pi-coding-agent");
  let send, pane, bar;
  const terminal = {
    columns: 100,
    rows: 24,
    start(fn) {
      send = fn;
    },
    stop() {},
    write() {},
    showCursor() {},
    hideCursor() {},
    restoreOnExit() {},
  };
  const tui = new TuiAltScreen(terminal);
  const main = new Editor(tui, {
    borderColor: (s) => s,
    selectList: getSelectListTheme(),
  });
  tui.addChild(main);
  tui.setFocus(main);
  const f = fixture();
  const ui = f.c.ui;
  ui.onTerminalInput = (fn) => tui.addInputListener(fn);
  ui.setWidget = (_, build) => {
    if (bar) tui.removeChild(bar);
    bar = build?.();
    if (bar) tui.addChild(bar);
  };
  ui.custom = (factory, opts) =>
    new Promise((resolve) => {
      pane = factory(tui, null, null, () => {
        h.hide();
        pane.dispose();
        resolve();
      });
      const h = tui.showOverlay(pane, opts.overlayOptions());
      opts.onHandle(h);
    });
  tui.start();
  t.after(() => {
    f.events.session_shutdown();
    tui.stop();
  });
  await f.cmd("");
  const draw = () => tui.renderNow(true);
  const click = (x, y) => {
    send("\x1b[<0;" + x + ";" + y + "M");
    send("\x1b[<0;" + x + ";" + y + "m");
    draw();
  };
  draw();
  send("\x1b[200~第一行\n第二行🙂\x1b[201~");
  draw();
  assert.equal(pane.input.getExpandedText(), "第一行\n第二行🙂");
  send("\t");
  send("m");
  draw();
  assert.equal(main.getText(), "m");
  send("\t");
  draw();
  assert.equal(tui.getFocusedComponent(), pane);
  click(5, 2);
  assert.equal(tui.getFocusedComponent(), main);
  click(72, 10);
  assert.equal(tui.getFocusedComponent(), pane);
  terminal.columns = 84;
  draw();
  click(83, 1);
  assert.equal(tui.getFocusedComponent(), main);
  assert.equal(main.getText(), "m");
  assert.equal(pane.input.getExpandedText(), "第一行\n第二行🙂");
});
import { HistoryFile, sessionKey } from "../storage.ts";
import { History } from "../history.ts";
async function sandboxHistory(t) {
  const previousPreference = process.env.PI_BTW_HISTORY;
  delete process.env.PI_BTW_HISTORY;
  t.after(() => {
    if (previousPreference === undefined) delete process.env.PI_BTW_HISTORY;
    else process.env.PI_BTW_HISTORY = previousPreference;
  });
  const dir = await fs.mkdtemp(path.resolve("btw-test-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  });
  return dir;
}
function bound(dir, id = "a") {
  const f = fixture();
  f.c.sessionManager.getSessionFile = () => path.join(dir, id + ".jsonl");
  f.c.sessionManager.getSessionId = () => id;
  f.start = (reason = "resume") => f.events.session_start({ reason }, f.c);
  f.stop = () => f.events.session_shutdown({ reason: "quit" }, f.c);
  return f;
}
test("restart, resume and fork isolate saved discussions without raw snapshots or drafts", async (t) => {
  const dir = await sandboxHistory(t),
    f = bound(dir);
  f.main.content = "PRIVATE_MAIN";
  f.c.getSystemPrompt = () => "PRIVATE_PROMPT";
  await f.start("startup");
  await f.cmd("");
  f.pane.input.setText("DRAFT_SECRET");
  await f.pane.s.ask("第一问🙂");
  const first = f.pane.s.threadId;
  await f.cmd("new");
  assert.equal(f.pane.input.getText(), "");
  await f.pane.s.ask("second");
  const second = f.pane.s.threadId;
  assert.notEqual(first, second);
  await f.cmd("history", first);
  assert.equal(f.pane.input.getText(), "DRAFT_SECRET");
  await f.stop();
  const disk = new HistoryFile(sessionKey(f.c));
  assert(disk.dir.startsWith(dir));
  const raw = await fs.readFile(disk.file, "utf8");
  assert(
    !/PRIVATE_MAIN|PRIVATE_PROMPT|DRAFT_SECRET|toolCall|sessionManager|systemPrompt/.test(
      raw,
    ),
  );
  assert.equal(JSON.parse(raw).threads.length, 2);
  if (process.platform !== "win32") {
    assert.equal((await fs.stat(disk.dir)).mode & 0o777, 0o700);
    assert.equal((await fs.stat(disk.file)).mode & 0o777, 0o600);
  }
  const g = bound(dir);
  await g.start();
  await g.cmd("");
  assert.equal(g.pane.s.threadId, first);
  assert.equal(g.pane.input.getText(), "");
  assert.equal(g.pane.s.transcript[0].question, "第一问🙂");
  await g.pane.s.ask("follow-up");
  assert.deepEqual(
    g.calls[0].messages.map((x) => x.role),
    ["user", "user", "assistant", "user"],
  );
  g.c.ui.select = async (_, labels) => labels.find((l) => l.includes(second));
  await g.cmd("history");
  assert.equal(g.pane.s.threadId, second);
  await g.cmd("delete", first);
  assert.equal(g.pane.s.threadId, second);
  g.c.ui.confirm = async () => true;
  await g.cmd("delete", second);
  assert.equal(g.pane.s.threadId, first);
  await g.stop();
  const b = bound(dir, "b");
  await b.start("fork");
  await b.cmd("");
  assert.equal(b.pane.s.transcript.length, 0);
  await b.pane.s.ask("fork question");
  await b.stop();
  const restored = bound(dir);
  await restored.start("reload");
  await restored.cmd("");
  assert.equal(restored.pane.s.threadId, first);
  assert.equal(restored.pane.s.transcript.length, 2);
  restored.c.ui.confirm = async () => true;
  await restored.cmd("delete", first);
  await restored.stop();
  await assert.rejects(fs.stat(disk.file), { code: "ENOENT" });
  assert.equal(
    (await new HistoryFile(sessionKey(b.c)).load()).threads[0].transcript[0]
      .question,
    "fork question",
  );
});
test("compaction and clear round trip, cancelled requests never committed", async (t) => {
  const dir = await sandboxHistory(t),
    f = bound(dir);
  await f.start();
  await f.cmd("");
  await f.pane.s.ask("start");
  await f.cmd("compact");
  await f.pane.s.ask("after");
  const job = f.pane.s.ask("cancel");
  f.pane.s.active.abort();
  await job;
  await f.stop();
  const g = bound(dir);
  await g.start();
  await g.cmd("");
  assert.equal(g.pane.s.transcript.length, 2);
  assert.equal(g.pane.s.memory, "ok");
  assert.equal(g.pane.s.history.length, 3);
  assert.equal(g.pane.s.boundary, 1);
  g.c.ui.confirm = async () => true;
  await g.cmd("clear");
  await g.stop();
  const h = bound(dir);
  await h.start();
  await h.cmd("");
  assert.equal(h.pane.s.transcript.length, 0);
  assert.equal(h.pane.s.memory, "");
  await h.stop();
});
test("no-session stays in memory and untrusted identifiers cannot select arbitrary files", async (t) => {
  const dir = await sandboxHistory(t),
    f = fixture();
  await f.events.session_start({ reason: "startup" }, f.c);
  await f.cmd("");
  await f.pane.s.ask("secret");
  await f.events.session_shutdown();
  assert.deepEqual(await fs.readdir(dir), []);
  assert.throws(() => new HistoryFile("../escape", dir));
  const g = bound(dir, "../../evil");
  assert.match(sessionKey(g.c), /^[0-9a-f]{64}$/);
  process.env.PI_BTW_HISTORY = "off";
  await g.start();
  await g.cmd("new");
  await g.pane.s.ask("private");
  await g.stop();
  assert.deepEqual(await fs.readdir(dir), []);
});
test("stale writers and corrupt history cannot overwrite valid or unknown data", async (t) => {
  const dir = await sandboxHistory(t),
    f = bound(dir),
    h = new History(f.c),
    other = new History(f.c);
  await Promise.all([h.load(), other.load()]);
  h.create();
  other.create();
  assert(await h.save());
  assert.equal(await other.save(), false);
  const disk = new HistoryFile(sessionKey(f.c));
  assert.equal((await disk.load()).active, h.data.active);
  await fs.writeFile(disk.file, "not JSON");
  const notices = [];
  f.c.ui.notify = (m) => notices.push(m);
  await f.start();
  await f.cmd("");
  await f.pane.s.ask("new");
  await f.stop();
  assert(notices.length > 0);
  assert.equal(await fs.readFile(disk.file, "utf8"), "not JSON");
});
test("refuse linked history directories, linked files and private storage via tools", async (t) => {
  const dir = await sandboxHistory(t),
    f = bound(dir),
    disk = new HistoryFile(sessionKey(f.c)),
    outside = path.join(dir, "outside");
  await fs.mkdir(outside);
  await fs.symlink(
    outside,
    disk.dir,
    process.platform === "win32" ? "junction" : "dir",
  );
  await assert.rejects(disk.load());
  await assert.rejects(disk.write("{}"));
  await fs.unlink(disk.dir);
  await fs.mkdir(disk.dir, { mode: 0o700 });
  const target = path.join(outside, "data");
  await fs.writeFile(target, "unchanged", { mode: 0o600 });
  await fs.link(target, disk.file);
  await assert.rejects(disk.load());
  await assert.rejects(disk.write("{}"));
  assert.equal(await fs.readFile(target, "utf8"), "unchanged");
  await assert.rejects(
    execute(dir, "ls", { path: "btw-aside" }, new AbortController().signal),
  );
});

test("unsafe permissions, unknown versions and abandoned locks preserve disk state", async (t) => {
  const dir = await sandboxHistory(t),
    f = bound(dir),
    h = new History(f.c),
    disk = new HistoryFile(sessionKey(f.c));
  h.create();
  assert(await h.save());
  const original = await fs.readFile(disk.file, "utf8");
  await fs.mkdir(disk.file + ".lock");
  assert.equal(await h.save(), false);
  assert.equal(await fs.readFile(disk.file, "utf8"), original);
  if (process.platform !== "win32") {
    await fs.chmod(disk.file, 0o644);
    await assert.rejects(disk.load());
    await fs.chmod(disk.file, 0o600);
  }
  await fs.writeFile(disk.file, JSON.stringify({ ...h.data, version: 99 }));
  await assert.rejects(disk.load());
  await fs.writeFile(
    disk.file,
    JSON.stringify({ ...h.data, key: "another session" }),
  );
  await assert.rejects(disk.load());
});
test("same extension instance changes parent, restores original and skips raw tool messages", async (t) => {
  const dir = await sandboxHistory(t),
    f = bound(dir);
  await f.start("startup");
  await f.cmd("");
  const s = f.pane.s;
  s.history.push({
    role: "toolResult",
    toolName: "read",
    content: [{ type: "text", text: "TOOL_PRIVATE" }],
  });
  await s.ask("saved");
  const a = new HistoryFile(sessionKey(f.c));
  const initial = f.c.sessionManager;
  f.c.sessionManager = bound(dir, "another").c.sessionManager;
  await f.start("new");
  await f.cmd("");
  assert.equal(f.pane.s.transcript.length, 0);
  f.c.sessionManager = initial;
  await f.start("resume");
  await f.cmd("");
  assert.equal(f.pane.s.transcript[0].question, "saved");
  assert(!JSON.stringify(f.pane.s.history).includes("TOOL_PRIVATE"));
  await f.stop();
  assert(!/TOOL_PRIVATE/.test(await fs.readFile(a.file, "utf8")));
});

test("review gates UTF-8 creation, exact edits and full replacements", async (t) => {
  const dir = await sandboxHistory(t),
    root = path.join(dir, "project");
  // Use a dedicated Pi profile outside the target project.
  process.env.PI_CODING_AGENT_DIR = path.join(dir, "profile");
  await fs.mkdir(root);
  const file = path.join(root, "demo.txt"),
    sig = new AbortController().signal;
  const write = (content, review) =>
    execute(root, "write", { path: "demo.txt", content }, sig, review);
  await assert.rejects(write("create"));
  await assert.rejects(
    write("create", async (preview) => {
      assert.match(preview, /CREATE.*demo.txt/);
      return false;
    }),
  );
  await assert.rejects(fs.stat(file), { code: "ENOENT" });
  await write("你好\r\n", async (preview) => {
    assert.match(preview, /你好/);
    return true;
  });
  assert.equal(await fs.readFile(file, "utf8"), "你好\r\n");
  let count = 0;
  await execute(
    root,
    "edit",
    { path: "demo.txt", oldText: "好", newText: "们" },
    sig,
    async (preview) => {
      assert.match(preview, /-.*你好/);
      assert.match(preview, /\+.*你们/);
      count++;
      return true;
    },
  );
  assert.equal(await fs.readFile(file, "utf8"), "你们\r\n");
  await write("different", async (p) => {
    count++;
    assert.match(p, /REPLACE/);
    return true;
  });
  assert.equal(count, 2);
  assert.equal(await fs.readFile(file, "utf8"), "different");
  await assert.rejects(
    execute(
      root,
      "edit",
      { path: "demo.txt", oldText: "f", newText: "F" },
      sig,
      async () => true,
    ),
  );
  assert.deepEqual(await fs.readdir(root), ["demo.txt"]);
});
test("changed files, new files and symlink swaps invalidate approvals", async (t) => {
  const dir = await sandboxHistory(t);
  process.env.PI_CODING_AGENT_DIR = path.join(dir, "profile");
  const root = path.join(dir, "project"),
    sub = path.join(root, "sub"),
    outside = path.join(dir, "outside");
  await fs.mkdir(sub, { recursive: true });
  await fs.mkdir(outside);
  const target = path.join(sub, "a"),
    run = (file, review) =>
      execute(
        root,
        "write",
        { path: file, content: "next" },
        new AbortController().signal,
        review,
      );
  await assert.rejects(
    run("sub/a", async () => {
      await fs.writeFile(target, "main");
      return true;
    }),
  );
  await assert.rejects(
    run("sub/a", async () => {
      await fs.writeFile(target, "main changed");
      return true;
    }),
  );
  assert.equal(await fs.readFile(target, "utf8"), "main changed");
  await assert.rejects(
    run("sub/a", async () => {
      await fs.rename(sub, path.join(root, "prior"));
      await fs.symlink(
        outside,
        sub,
        process.platform === "win32" ? "junction" : "dir",
      );
      return true;
    }),
  );
  let asked = 0;
  await fs.link(path.join(root, "prior", "a"), path.join(root, "hard"));
  for (const file of [
    "../escape",
    "sub/b",
    "hard",
    "a:ads",
    ".env",
    ".git/config",
    "auth.json",
    "../outside/a",
    path.join(root, "bad"),
    "btw-aside/test",
    "id_rsa",
    "con.txt",
    "file\x1b.txt",
  ]) {
    await assert.rejects(
      run(file, async () => {
        asked++;
        return true;
      }),
    );
  }
  assert.equal(asked, 0);
  assert.deepEqual(await fs.readdir(outside), []);
});
test("each agent write needs a fresh visible review, approval and explicit confirmation", async (t) => {
  const dir = await sandboxHistory(t),
    f = fixture();
  process.env.PI_CODING_AGENT_DIR = path.join(dir, "profile");
  f.c.cwd = dir;
  const stream = f.c.modelRegistry.streamSimple;
  let first = true;
  f.c.modelRegistry.streamSimple = (...args) => {
    const events = stream(...args);
    if (first) {
      first = false;
      events.result = async () => ({
        role: "assistant",
        stopReason: "toolUse",
        content: ["one", "two"].map((id) => ({
          type: "toolCall",
          name: "write",
          id,
          arguments: { path: id + ".txt", content: "safe" },
        })),
      });
    }
    return events;
  };
  await f.cmd("");
  const p = f.pane,
    job = p.s.ask("write two");
  const until = async (fn) => {
    for (let i = 0; i < 200 && !fn(); i++)
      await new Promise((r) => setTimeout(r, 5));
    assert(fn());
  };
  await until(() => p.s.review);
  p.handleInput("\x19");
  p.handleInput("\r");
  assert(p.s.review);
  assert.match(p.render(42).join("\n"), /CREATE.*one.txt/);
  p.handleInput("\r");
  assert(p.s.review);
  p.render(42);
  p.handleInput("\x19");
  assert.match(p.render(42).join("\n"), /Enter 确认/);
  p.handleInput("\r");
  await until(() => p.s.review?.preview.includes("two.txt"));
  p.handleInput("\r");
  assert(p.s.review);
  p.handleInput("\x1b");
  await job;
  assert.equal(await fs.readFile(path.join(dir, "one.txt"), "utf8"), "safe");
  await assert.rejects(fs.stat(path.join(dir, "two.txt")), { code: "ENOENT" });
  assert.deepEqual(
    f.calls[1].messages
      .filter((m) => m.role === "toolResult")
      .map((m) => m.isError),
    [false, true],
  );
});

test("long reviews need scrolling; hide and shutdown cannot approve writes", async (t) => {
  const dir = await sandboxHistory(t),
    f = fixture();
  process.env.PI_CODING_AGENT_DIR = path.join(dir, "profile");
  f.c.cwd = dir;
  const stream = f.c.modelRegistry.streamSimple;
  f.c.modelRegistry.streamSimple = (...args) => {
    const events = stream(...args);
    events.result = async () => ({
      role: "assistant",
      stopReason: "toolUse",
      content: [
        {
          type: "toolCall",
          name: "write",
          id: "big",
          arguments: { path: "long.txt", content: "多行文本\n".repeat(60) },
        },
      ],
    });
    return events;
  };
  await f.cmd("");
  const p = f.pane,
    job = p.s.ask("long");
  for (let i = 0; i < 200 && !p.s.review; i++)
    await new Promise((r) => setTimeout(r, 5));
  assert(p.s.review);
  p.render(40);
  p.handleInput("\x19");
  p.render(40);
  p.handleInput("\r");
  assert(p.s.review);
  p.handleInput("\x1b[F");
  p.render(40);
  p.handleInput("\x19");
  assert.match(p.render(40).join("\n"), /Enter 确认/);
  await f.cmd("close");
  await f.cmd("");
  p.render(40);
  p.handleInput("\r");
  assert(p.s.review);
  await f.events.session_shutdown();
  await job;
  assert(!p.s.review);
  assert.deepEqual(await fs.readdir(dir), []);
});

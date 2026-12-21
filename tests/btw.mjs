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
    ["read", "ls", "find", "grep"],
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

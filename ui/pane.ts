import { navigation, tabSwitch } from "../config.ts";
import {
  Editor,
  visibleWidth,
  wrapTextWithAnsi,
  CURSOR_MARKER,
  Markdown,
  matchesKey,
  truncateToWidth,
  type TUI,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import {
  getMarkdownTheme,
  getSelectListTheme,
} from "@earendil-works/pi-coding-agent";
import { Scroll } from "./scroll.ts";
import { ReviewView } from "./review.ts";
import type { Side } from "../session.ts";
export const clean = (s: string) =>
  s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "");
export class Pane {
  reviewView = new ReviewView();
  input: Editor;
  dispose = () => {};
  activate = () => {};
  isActive = () => true;
  editorRow = 0;
  border(text: string, active = this.isActive()) {
    return (active ? "\x1b[1;36m" : "\x1b[90m") + text + "\x1b[0m";
  }
  scroll = new Scroll();
  height = 1;
  live?: { value: string; md: Markdown };
  cache = new Map<string, Markdown>();
  s: Side;
  tui: TUI;
  close: () => void;
  constructor(s: Side, tui: TUI, close: () => void) {
    this.s = s;
    this.tui = tui;
    this.close = close;
    this.input = new Editor(tui, {
      borderColor: (line) => this.border(line),
      selectList: getSelectListTheme(),
    });
    this.input.onSubmit = (q) => {
      if (q.trim() && !s.active) {
        this.scroll.move(Infinity);
        void s.ask(q);
      }
    };
  }
  invalidate() {
    this.live = undefined;
    this.cache.clear();
    this.input.invalidate();
  }
  handleMouse(e: TuiMouseEvent) {
    if (e.type === "click" && e.button === "left") {
      if (e.y === 0 && e.x >= e.width - 3) this.close();
      else {
        this.activate();
        if (!this.s.review && e.y >= this.editorRow && e.width >= 10)
          this.input.handleMouse({
            ...e,
            x: Math.max(0, e.x - 2),
            y: e.y - this.editorRow,
            width: e.width - 3,
          });
      }
      return { handled: true, render: true };
    }
    if (e.type === "wheel") {
      (this.s.review ? this.reviewView : this.scroll).move(
        Math.sign(e.wheelDelta ?? 0) * 3,
      );
      this.tui.requestRender();
      return { handled: true };
    }
  }
  handleInput(d: string) {
    if (this.s.review) {
      this.reviewView.input(this.s.review, d);
      this.tui.requestRender();
      return;
    }
    const keys = {
      up: -1,
      down: 1,
      pageUp: -this.height,
      pageDown: this.height,
      home: -Infinity,
      end: Infinity,
    };
    const k = (Object.keys(keys) as (keyof typeof keys)[]).find((k) =>
      matchesKey(d, navigation[k]),
    );
    this.input.disableSubmit = !!this.s.active;
    const editing =
      this.input.getText() &&
      (k === "up" || k === "down" || k === "home" || k === "end");
    if (k && !editing) this.scroll.move(keys[k]);
    else if (matchesKey(d, navigation.cancel))
      this.s.active ? this.s.active.abort() : this.close();
    else this.input.handleInput(d);
    this.tui.requestRender();
  }
  render(w: number) {
    const s = this.s;
    const rows = Math.max(1, this.tui.terminal.rows);
    const active = this.isActive();
    const title = clean(
      (active ? "● BTW" : "○ BTW") +
        (s.threadId ? " #" + s.threadId : "") +
        " · " +
        s.base.model.id +
        " · " +
        s.thinking,
    );
    const name = truncateToWidth(title, Math.max(0, w - 5), "");
    const header = this.border(
      (" " + name).padEnd(
        1 + name.length + Math.max(0, w - 4 - visibleWidth(name)),
      ) + "[×]",
    );
    if (s.review && w >= 10 && rows >= 4)
      return [header, ...this.reviewView.render(s.review, w, rows - 1, active)];
    this.reviewView.disarm();
    if (w < 10 || rows < 4)
      return [w < 10 ? "[×]".slice(-w).padStart(w) : header];
    const inner = w - 3;
    this.input.focused = active;
    let editor = this.input.render(inner);
    // Short terminals must still show the cursor and an accessible close button.
    let offset = 0;
    if (editor.length > rows - 2) {
      const cursor = editor.findIndex((line) => line.includes(CURSOR_MARKER));
      offset = Math.max(0, cursor - (rows - 3));
      editor = editor.slice(offset, offset + rows - 2);
    }
    const remaining = rows - 2 - editor.length;
    const h = (this.height = Math.max(0, remaining - 1));
    this.editorRow = rows - editor.length - 1 - offset;
    const md = (v: string) => new Markdown(clean(v), 0, 0, getMarkdownTheme());
    const question = (q: string) => [
      "\x1b[1;33m╭ You " + "─".repeat(Math.max(0, inner - 6)) + "\x1b[0m",
      ...clean(q)
        .replaceAll("\t", "  ")
        .split("\n")
        .flatMap((l) => wrapTextWithAnsi(l, inner - 2))
        .map((l) => "\x1b[33m│\x1b[0m " + l),
      "\x1b[1;36m╰ BTW " + "─".repeat(Math.max(0, inner - 6)) + "\x1b[0m",
    ];
    const lines = s.transcript.flatMap(({ question: q, response: v }) => {
      if (!this.cache.has(v)) this.cache.set(v, md(v));
      return [...question(q), ...this.cache.get(v)!.render(inner), ""];
    });
    if (s.question) lines.push(...question(s.question));
    if (s.partial) {
      if (this.live?.value !== s.partial)
        this.live = { value: s.partial, md: md(s.partial) };
      lines.push(...this.live.md.render(inner));
    } else this.live = undefined;
    const a = this.scroll;
    a.layout(lines.length, h);
    const body = lines.slice(a.top, a.top + h);
    while (body.length < h) body.push("");
    const status =
      s.status ||
      a.top + 1 + "/" + (a.max + 1) + (a.follow ? " ↓" : " · End ↓");
    const hint =
      (tabSwitch ? "Tab" : "Alt+O") +
      (inner >= 32 ? " 切换" : "") +
      " · Esc " +
      (s.active ? "取消" : "隐藏");
    const footer = hint + (inner >= 32 ? " · ^J 换行" : "");
    return [
      header,
      ...[
        ...body,
        ...(remaining ? [status] : []),
        ...editor,
        this.border(footer),
      ].map((l) => {
        const line = truncateToWidth(l, inner);
        return (
          this.border(active ? "┃ " : "│ ") +
          line +
          " ".repeat(Math.max(0, inner - visibleWidth(line))) +
          this.border(active ? "┃" : "│")
        );
      }),
    ];
  }
}

import { navigation } from "../config.ts";
import {
  Input,
  Markdown,
  matchesKey,
  truncateToWidth,
  type TUI,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Scroll } from "./scroll.ts";
import type { Side } from "../session.ts";
export const clean = (s: string) =>
  s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "");
export class Pane {
  input = new Input();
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
    this.input.onSubmit = (q) => {
      if (q.trim() && !s.active) {
        this.input.setValue("");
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
    if (e.type === "wheel") {
      this.scroll.move(Math.sign(e.wheelDelta ?? 0) * 3);
      this.tui.requestRender();
      return { handled: true };
    }
  }
  handleInput(d: string) {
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
    if (k) this.scroll.move(keys[k]);
    else if (matchesKey(d, navigation.cancel))
      this.s.active ? this.s.active.abort() : this.close();
    else this.input.handleInput(d);
    this.tui.requestRender();
  }
  render(w: number) {
    const s = this.s;
    const h = (this.height = Math.max(1, this.tui.terminal.rows - 3));
    if (w < 10) return ["BTW".slice(0, w)];
    const md = (v: string) => new Markdown(clean(v), 0, 0, getMarkdownTheme());
    const lines = s.transcript.flatMap((v) => {
      if (!this.cache.has(v)) this.cache.set(v, md(v));
      return [...this.cache.get(v)!.render(w - 2), ""];
    });
    if (s.partial) {
      if (this.live?.value !== s.partial)
        this.live = { value: s.partial, md: md(s.partial) };
      lines.push(...this.live.md.render(w - 2));
    } else this.live = undefined;
    const a = this.scroll;
    a.layout(lines.length, h);
    const body = lines.slice(a.top, a.top + h);
    while (body.length < h) body.push("");
    return [
      clean("BTW · " + s.base.model.id + " · " + s.thinking),
      ...body,
      s.status ||
        a.top + 1 + "/" + (a.max + 1) + (a.follow ? " ↓" : " · End ↓"),
      ...this.input.render(w - 2),
    ].map((l) => "│ " + truncateToWidth(l, w - 2));
  }
}

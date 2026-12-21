import {
  matchesKey,
  isKeyRepeat,
  truncateToWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { Side } from "../session.ts";
import { Scroll } from "./scroll.ts";

type Request = NonNullable<Side["review"]>;
export class ReviewView {
  private request?: Request;
  private scroll = new Scroll();
  private height = 1;
  private armed = false;
  private ready = false;
  private canApply = false;
  private size = "";
  private lines: string[] = [];
  disarm() {
    this.armed = this.ready = this.canApply = false;
  }
  move(n: number) {
    this.disarm();
    this.scroll.move(n);
  }
  input(request: Request, d: string) {
    if (matchesKey(d, "escape") || matchesKey(d, "ctrl+n")) {
      this.disarm();
      request.decide(false);
      return;
    }
    if (request !== this.request || isKeyRepeat(d)) return;
    if (matchesKey(d, "ctrl+y") && this.ready) {
      this.armed = true;
      return;
    }
    if (matchesKey(d, "enter") && this.armed && this.canApply) {
      this.disarm();
      request.decide(true);
      return;
    }
    const nav = {
      up: -1,
      down: 1,
      pageUp: -this.height,
      pageDown: this.height,
      home: -Infinity,
      end: Infinity,
    };
    const key = (Object.keys(nav) as (keyof typeof nav)[]).find((k) =>
      matchesKey(d, k),
    );
    this.move(key ? nav[key] : 0);
  }
  render(request: Request, w: number, rows: number, focused: boolean) {
    const size = w + "/" + rows;
    if (this.request !== request || this.size !== size) {
      this.disarm();
      this.request = request;
      this.size = size;
      this.scroll = new Scroll();
      this.scroll.follow = false;
      this.lines = request.preview.split("\n").flatMap((l) => {
        const color = l.startsWith("+") ? 32 : l.startsWith("-") ? 31 : 0;
        return wrapTextWithAnsi(l, w - 2).map(
          (v) => "\x1b[" + color + "m" + v + "\x1b[0m",
        );
      });
    }
    if (!focused) this.disarm();
    const h = (this.height = Math.max(1, rows - 3));
    const lines = this.lines;
    const a = this.scroll;
    a.layout(lines.length, h);
    const body = lines.slice(a.top, a.top + h);
    while (body.length < h) body.push("");
    this.ready = focused && a.top === a.max && w >= 20 && rows >= 6;
    this.canApply = this.ready && this.armed;
    const help =
      w < 20 || rows < 6
        ? "请扩大窗口"
        : !focused
          ? "切回 BTW 查看"
          : !this.ready
            ? "↓ 查看剩余差异"
            : this.armed
              ? "Enter 确认写入"
              : "Ctrl+Y 准备写入";
    return [
      "\x1b[1;33m" +
        truncateToWidth("文件变更 · " + (a.top + 1) + "/" + (a.max + 1), w) +
        "\x1b[0m",
      ...body.map((s) => " " + s),
      truncateToWidth(help, w),
      truncateToWidth("Esc 拒绝 · Tab 切换", w),
    ].slice(0, rows);
  }
}

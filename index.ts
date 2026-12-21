import { bindFocus } from "./ui/focus.ts";
import { History } from "./history.ts";
import { registerTransfers } from "./commands.ts";
import { keys, initialWidth, tabSwitch } from "./config.ts";
import { matchesKey, isKeyRelease, isKeyRepeat } from "@earendil-works/pi-tui";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { snapshot } from "./session.ts";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { OverlayHandle } from "@earendil-works/pi-tui";
import type { Side } from "./session.ts";
import { Pane } from "./ui/pane.ts";
export default function (pi: ExtensionAPI) {
  let side: Side | undefined,
    handle: OverlayHandle | undefined,
    finish: (() => void) | undefined;
  let width = initialWidth;
  let book: History | undefined;
  let paneRef: Pane | undefined;
  let dialog = false;
  let detach = () => {};
  function hide() {
    paneRef?.reviewView.disarm();
    handle?.setHidden(true);
    detach();
  }
  let attach = () => {};
  function reset() {
    if (side && paneRef) side.draft = paneRef.input.getExpandedText();
    paneRef = undefined;
    detach();
    attach = () => {};
    if (side) {
      side.draw = () => {};
      side.active?.abort();
    }
    finish?.();
    finish = handle = side = undefined;
  }
  async function shutdown() {
    const old = book;
    book = undefined;
    dialog = false;
    reset();
    await old?.dispose();
  }
  pi.on("session_shutdown", shutdown);
  pi.on("session_start", async (_, c) => {
    if (book) await shutdown();
    if (!c.hasUI) return;
    const next = new History(c);
    book = next;
    await next.load();
  });
  registerTransfers(
    pi,
    () => (dialog ? undefined : side),
    hide,
    (c) => {
      if (!dialog && !side && book?.active && c.hasUI && c.model)
        side = book.connect(c, pi);
    },
  );
  function open(c: ExtensionContext, q = "") {
    if (!c.hasUI) return;
    if (!side && !c.model) return c.ui.notify("请选择模型", "warning");
    const s = (side ??= (book ??= new History(c)).connect(c, pi));
    if (handle) {
      handle.setHidden(false);
      handle.focus();
      attach();
    } else if (!finish) {
      void c.ui
        .custom<void>(
          (t, _theme, _keys, done) => {
            finish = () => done();
            s.draw = () => t.requestRender();
            const pane = new Pane(s, t, hide);
            s.notifyReview = () => {
              if (!handle?.isFocused())
                c.ui.notify("BTW 有待确认的文件差异，请切回 /btw 查看", "info");
            };
            paneRef = pane;
            if (s.draft) pane.input.setText(s.draft);
            pane.isActive = () => !!handle?.isFocused();
            pane.activate = () => handle?.focus();
            const focus = bindFocus(pane, c.ui, () => handle);
            attach = focus.show;
            detach = focus.hide;
            const input = pane.handleInput.bind(pane);
            pane.handleInput = (d) => {
              if (tabSwitch && matchesKey(d, "tab")) {
                pane.reviewView.disarm();
                if (!isKeyRepeat(d) && !isKeyRelease(d)) handle?.unfocus();
                return;
              }
              const action = actions.find((a) => matchesKey(d, keys[a]));
              if (action) {
                pane.reviewView.disarm();
                shortcut(action, c);
              } else input(d);
            };
            return pane;
          },
          {
            overlay: true,
            overlayOptions: () => ({
              anchor: "top-right",
              width: (width + "%") as `${number}%`,
            }),
            onHandle: (h) => {
              if (side === s) {
                handle = h;
                attach();
              }
            },
          },
        )
        .catch(() => c.ui.notify("BTW 窗口错误", "error"))
        .finally(() => {
          if (side === s) {
            detach();
            handle = finish = undefined;
            s.draw = () => {};
          }
        });
    }
    if (q) {
      if (s.active) c.ui.notify("BTW 忙，问题未提交", "warning");
      else void s.ask(q);
    }
  }
  pi.registerCommand("btw", {
    description: "打开 BTW",
    handler: async (q, c) => {
      if (!dialog) open(c, q);
    },
  });

  const actions = Object.keys(keys) as (keyof typeof keys)[];
  function shortcut(a: keyof typeof keys, c: ExtensionContext) {
    if (dialog) return;
    if (a === "more" || a === "less") {
      width = Math.min(90, Math.max(20, width + (a === "more" ? 5 : -5)));
      side?.draw();
      return;
    }
    if (!handle || handle.isHidden()) open(c);
    else if (a === "toggle") hide();
    else if (handle.isFocused()) handle.unfocus();
    else handle.focus();
  }
  for (const a of actions)
    pi.registerShortcut(keys[a], {
      description: "BTW " + a,
      handler: async (c) => shortcut(a, c),
    });
  for (const action of ["new", "history", "delete", "clear"]) {
    pi.registerCommand("btw:" + action, {
      description: "BTW " + action,
      handler: async (arg, c) => {
        if (!c.hasUI || dialog) return;
        if (side?.active)
          return c.ui.notify("请先等待 BTW 完成或按 Esc 取消", "warning");
        const h = (book ??= new History(c));
        const visible = handle && !handle.isHidden();
        dialog = true;
        hide();
        let restore = visible;
        try {
          if (action === "new") {
            if (!c.model) return c.ui.notify("请选择模型", "warning");
            reset();
            h.create();
            open(c);
            restore = false;
            await h.save();
            return;
          }
          const target =
            action === "clear" ? h.active : await h.choose(c, action, arg);
          if (!target || book !== h) return;
          if (action === "history") {
            if (target !== h.active) {
              reset();
              h.data.active = target.id;
              await h.save();
            }
            if (book === h) {
              open(c);
              restore = false;
            }
            return;
          }
          const clear = action === "clear",
            current = target === h.active;
          const confirmed = await c.ui.confirm(
            clear ? "清空当前 BTW？" : "删除所选 BTW？",
            h.label(target) + "\n此操作不可撤销。",
          );
          if (!confirmed || book !== h) return;
          if (!(await h.remove(target, clear)) || book !== h) return;
          if (current) {
            const old = side;
            reset();
            if (clear && old) {
              side = h.connect(c, pi);
              side.base = old.base;
              side.thinking = old.thinking;
            }
            restore = !!h.active;
          }
          c.ui.notify(clear ? "已清空当前 BTW" : "已删除所选 BTW", "info");
        } finally {
          if (book === h) {
            dialog = false;
            if (restore) open(c);
          }
        }
      },
    });
  }
  for (const cmd of ["close", "refresh", "model", "thinking"]) {
    pi.registerCommand("btw:" + cmd, {
      description: "BTW " + cmd,
      handler: async (arg, c) => {
        if (!c.hasUI || dialog) return;
        if (cmd === "close") {
          hide();
          return;
        }
        if (!side) open(c);
        const s = side;
        if (!s) return;
        if (s.active)
          return c.ui.notify("BTW 忙，请先取消或等待完成", "warning");
        if (cmd === "refresh" && c.model) {
          s.base = snapshot(c);
          s.thinking = pi.getThinkingLevel();
        }
        if (cmd === "model" || cmd === "thinking") {
          hide();
          const models = c.modelRegistry.getAvailable();
          const levels = getSupportedThinkingLevels(s.base.model);
          const labels = models.map((m) => m.provider + "/" + m.id);
          const choice =
            arg.trim() ||
            (await c.ui.select(
              "BTW · " + (cmd === "model" ? s.base.model.id : s.thinking),
              cmd === "model" ? labels : levels,
            ));
          if (side !== s || s.active) return;
          if (choice) {
            const model = models[labels.indexOf(choice)];
            const level = levels.find((l) => l === choice);
            if (cmd === "model" && model) {
              s.base.model = model;
              const allowed = getSupportedThinkingLevels(model);
              if (!allowed.includes(s.thinking)) s.thinking = allowed[0];
            } else if (cmd === "thinking" && level) s.thinking = level;
            else c.ui.notify("无效选项", "warning");
          }
        }
        open(c);
        s.draw();
      },
    });
  }
}

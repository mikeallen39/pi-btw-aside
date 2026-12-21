import { bindFocus } from "./ui/focus.ts";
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
import { Side } from "./session.ts";
import { Pane } from "./ui/pane.ts";
export default function (pi: ExtensionAPI) {
  let side: Side | undefined,
    handle: OverlayHandle | undefined,
    finish: (() => void) | undefined;
  let width = initialWidth;
  let detach = () => {};
  function hide() {
    handle?.setHidden(true);
    detach();
  }
  let attach = () => {};
  function reset() {
    detach();
    attach = () => {};
    if (side) {
      side.draw = () => {};
      side.active?.abort();
    }
    finish?.();
    finish = handle = side = undefined;
  }
  pi.on("session_shutdown", reset);
  registerTransfers(pi, () => side, hide);
  function open(c: ExtensionContext, q = "") {
    if (!c.hasUI) return;
    if (!side && !c.model) return c.ui.notify("请选择模型", "warning");
    const s = (side ??= new Side(c, pi));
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
            pane.isActive = () => !!handle?.isFocused();
            pane.activate = () => handle?.focus();
            const focus = bindFocus(pane, c.ui, () => handle);
            attach = focus.show;
            detach = focus.hide;
            const input = pane.handleInput.bind(pane);
            pane.handleInput = (d) => {
              if (tabSwitch && matchesKey(d, "tab")) {
                if (!isKeyRepeat(d) && !isKeyRelease(d)) handle?.unfocus();
                return;
              }
              const action = actions.find((a) => matchesKey(d, keys[a]));
              if (action) shortcut(action, c);
              else input(d);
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
    handler: async (q, c) => open(c, q),
  });

  const actions = Object.keys(keys) as (keyof typeof keys)[];
  function shortcut(a: keyof typeof keys, c: ExtensionContext) {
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
  for (const cmd of ["new", "clear", "close", "refresh", "model", "thinking"]) {
    pi.registerCommand("btw:" + cmd, {
      description: "BTW " + cmd,
      handler: async (arg, c) => {
        if (!c.hasUI) return;
        if (cmd === "close") {
          hide();
          return;
        }
        if (cmd === "new") {
          reset();
          open(c);
          return;
        }
        if (!side) open(c);
        const s = side;
        if (!s) return;
        if (s.active)
          return c.ui.notify("BTW 忙，请先取消或等待完成", "warning");
        if (cmd === "clear") {
          const base = s.base,
            thinking = s.thinking;
          reset();
          open(c);
          if (side) {
            side.base = base;
            side.thinking = thinking;
            side.draw();
          }
          return;
        }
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

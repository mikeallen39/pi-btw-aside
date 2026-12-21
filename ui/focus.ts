import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  matchesKey,
  isKeyRelease,
  isKeyRepeat,
  truncateToWidth,
  type OverlayHandle,
} from "@earendil-works/pi-tui";
import { tabSwitch } from "../config.ts";
import type { Pane } from "./pane.ts";

export function bindFocus(
  pane: Pane,
  ui: ExtensionContext["ui"],
  overlay: () => OverlayHandle | undefined,
) {
  const t = pane.tui;
  let detach = () => {};
  // Pi's concrete TUIs expose this query, but custom TUI adapters may not.
  const current = () =>
    "getFocusedComponent" in t && typeof t.getFocusedComponent === "function"
      ? t.getFocusedComponent()
      : undefined;
  const main = current();
  let installed = false;
  function show() {
    if (installed) return;
    installed = true;
    const remove = ui.onTerminalInput((data) => {
      const handle = overlay();
      if (
        !tabSwitch ||
        !handle ||
        handle.isHidden() ||
        handle.isFocused() ||
        !main ||
        current() !== main ||
        !matchesKey(data, "tab") ||
        main.isShowingAutocomplete?.()
      )
        return;
      if (!isKeyRelease(data) && !isKeyRepeat(data)) handle.focus();
      return { consume: true };
    });
    ui.setWidget("pi-btw-aside.focus", () => ({
      invalidate() {},
      render(w) {
        const active = current() === main && !overlay()?.isFocused();
        const title = active ? "▶ Main" : "◀ Main";
        const hint = active && tabSwitch ? " · Tab → BTW" : "";
        return [
          pane.border(
            truncateToWidth("─ " + title + hint + " " + "─".repeat(w), w, ""),
            active,
          ),
        ];
      },
      handleMouse(e) {
        if (
          e.type === "click" &&
          e.button === "left" &&
          overlay()?.isFocused()
        ) {
          overlay()?.unfocus();
          return { handled: true };
        }
      },
    }));
    detach = () => {
      if (!installed) return;
      installed = false;
      remove();
      ui.setWidget("pi-btw-aside.focus", undefined);
    };
  }
  pane.dispose = () => detach();

  return { show, hide: () => detach() };
}

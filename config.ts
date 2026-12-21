import type { KeyId } from "@earendil-works/pi-tui";
export const keys: Record<"toggle" | "focus" | "less" | "more", KeyId> = {
  toggle: "alt+b",
  focus: "alt+o",
  less: "alt+-",
  more: "alt+=",
};
export const initialWidth = 40;
// --no-session always overrides this option.
export const persistHistory = true;
// Set to false to leave Tab with Pi's main editor.
export const tabSwitch = true;
export const navigation: Record<
  "up" | "down" | "pageUp" | "pageDown" | "home" | "end" | "cancel",
  KeyId
> = {
  up: "up",
  down: "down",
  pageUp: "pageUp",
  pageDown: "pageDown",
  home: "home",
  end: "end",
  cancel: "escape",
};

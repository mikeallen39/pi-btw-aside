import type { KeyId } from "@earendil-works/pi-tui";
export const keys: Record<"toggle" | "focus" | "less" | "more", KeyId> = {
  toggle: "alt+b",
  focus: "alt+o",
  less: "alt+-",
  more: "alt+=",
};
export const initialWidth = 40;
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

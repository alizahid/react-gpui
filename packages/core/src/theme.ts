// The app's theme, after next-themes: `light` or `dark`, the system's until the app chooses.

import { useSyncExternalStore } from "react";
import { call } from "./host";
import type { Runtime } from "./style";

export type Theme = Runtime["theme"];

let chosen: Theme | "system" = "system";
let system: Theme | undefined;

const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

/** The theme in use: the chosen one, or the system's when the choice is `system`. */
export function currentTheme(): Theme {
  if (chosen !== "system") {
    return chosen;
  }

  system ??= call<Pick<Runtime, "theme">>("runtime").theme;

  return system;
}

/** The host saw the system's appearance change. */
export function setSystemTheme(next: Theme) {
  if (next !== system) {
    system = next;
    notify();
  }
}

/**
 * Chooses the app's theme. `system` follows the system's appearance, which is where an app
 * starts. On macOS the windows' own titlebars follow the choice too.
 */
export function setTheme(next: Theme | "system") {
  if (next === chosen) {
    return;
  }

  chosen = next;
  call("theme", next);
  notify();
}

export function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/**
 * The app's theme and a way to change it, after next-themes. `theme` is `light` or `dark`, the
 * same as `runtime.theme` in a `StyleSheet`; `setTheme` also takes `system`, to follow the
 * system again.
 */
export function useTheme() {
  return { theme: useSyncExternalStore(subscribe, currentTheme), setTheme };
}

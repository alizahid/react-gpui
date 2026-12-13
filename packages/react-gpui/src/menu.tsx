import type { ReactNode } from "react";
import { createElement } from "react";

import type { Application } from "./app";

export interface MenuEvent {
  type: "click";
}

export interface MenuRootProps {
  children?: ReactNode;
}

export interface MenuMainProps {
  children?: ReactNode;
  disabled?: boolean;
  label: string;
}

export type MenuSubProps = MenuMainProps;

export interface MenuItemProps {
  alt?: boolean;
  /** Shows a tick beside the item. */
  checked?: boolean;
  control?: boolean;
  disabled?: boolean;
  label: string;
  /** Command on macOS, Control on Windows and Linux. */
  meta?: boolean;
  /** `app.window` is the window in front when the item was chosen. */
  onClick?: (event: MenuEvent, app: Application) => void;
  shift?: boolean;
  /** The key that triggers the item: a letter or digit, or a name such as `enter`, `f1` or `left`. */
  shortcut?: string;
}

/**
 * The app's own menus: render one inside `<App>`, with `<Menu.Main>`s as its children. They go
 * between the two menus every app gets: the app menu (Hide, Quit) and the Window menu (Minimize,
 * Zoom, Close, plus what macOS adds).
 */
function Root({ children }: MenuRootProps) {
  return createElement("menubar", null, children);
}

/** One of the app's menus; it goes directly inside `<Menu.Root>`. */
function Main(props: MenuMainProps) {
  return createElement("menu", props);
}

/** A menu inside a `<Menu.Main>` or another `<Menu.Sub>`. */
function Sub(props: MenuSubProps) {
  return createElement("submenu", props);
}

function Item({
  shortcut,
  meta,
  shift,
  alt,
  control,
  ...props
}: MenuItemProps) {
  // GPUI's keystroke syntax; `secondary` is the modifier that differs by platform.
  const keys = [
    control && "ctrl",
    alt && "alt",
    shift && "shift",
    meta && "secondary",
    shortcut?.toLowerCase(),
  ];

  return createElement("menuitem", {
    ...props,
    shortcut: shortcut ? keys.filter(Boolean).join("-") : undefined,
  });
}

function Separator() {
  return createElement("menuseparator");
}

export const Menu = { Root, Main, Sub, Item, Separator };

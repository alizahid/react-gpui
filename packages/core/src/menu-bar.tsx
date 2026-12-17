import type { ReactNode } from 'react'
import { createElement } from 'react'

import type { Application } from './app'

export interface MenuEvent {
  type: 'click'
}

export interface MenuBarItem {
  /** @default false */
  alt?: boolean
  /**
   * Shows a tick beside the item.
   * @default false
   */
  checked?: boolean
  /** @default false */
  control?: boolean
  /** @default false */
  disabled?: boolean
  /** Makes this a menu that holds these. `'separator'` is a line between two of them. */
  items?: (MenuBarItem | 'separator')[]
  label: string
  /**
   * Command on macOS, Control on Windows and Linux.
   * @default false
   */
  meta?: boolean
  /** `app.window` is the window in front when the item was chosen. */
  onClick?: (event: MenuEvent, app: Application) => void
  /** @default false */
  shift?: boolean
  /** The key that triggers the item: a letter or digit, or a name such as `enter`, `f1` or `left`. */
  shortcut?: string
}

export interface MenuBarProps {
  /** The menus in the bar. */
  items: MenuBarItem[]
}

// What is in a menu has no state of its own, so its place in the list will do for a key.
function entry(item: MenuBarItem | 'separator', key: number): ReactNode {
  if (item === 'separator') {
    return createElement('menuseparator', { key })
  }

  const { items, shortcut, meta, shift, alt, control, ...props } = item

  if (items) {
    return createElement(
      'submenu',
      { disabled: props.disabled, key, label: props.label },
      items.map(entry)
    )
  }

  // GPUI's keystroke syntax; `secondary` is the modifier that differs by platform.
  const keys = [
    control && 'ctrl',
    alt && 'alt',
    shift && 'shift',
    meta && 'secondary',
    shortcut?.toLowerCase(),
  ]

  return createElement('menuitem', {
    ...props,
    key,
    shortcut: shortcut ? keys.filter(Boolean).join('-') : undefined,
  })
}

/**
 * The app's own menus: render one inside `<App>`. They go among the three menus every app gets:
 * the app menu (Hide, Quit), the Edit menu (Undo, Redo, Cut, Copy, Paste and Select All, for the
 * text field that has the keyboard) and the Window menu (Minimize, Zoom, Close, plus what macOS
 * adds). Edit comes first, or second if the app's first menu is called File.
 */
export function MenuBar({ items }: MenuBarProps) {
  return createElement(
    'menubar',
    null,
    items.map(({ disabled, items: entries, label }, key) =>
      createElement('menu', { disabled, key, label }, entries?.map(entry))
    )
  )
}

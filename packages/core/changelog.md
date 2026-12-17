# @react-gpui/core

## 0.1.1

### Patch Changes

- b401ddc: `Menu` is now `MenuBar`, and takes its menus as an `items` prop instead of `<Menu.Main>`, `<Menu.Sub>`, `<Menu.Item>` and `<Menu.Separator>` children. An item with `items` of its own is a submenu, and `'separator'` is a line.
- 2bed4d2: The documentation is now at https://react-gpui.dev.
- 2bf6e50: A `StyleSheet` style that takes arguments, such as `styles.item(chosen)`, now changes on screen when its arguments do.

## 0.1.0

### Minor Changes

- 682f831: First release.

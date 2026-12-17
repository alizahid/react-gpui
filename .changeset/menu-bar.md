---
"@react-gpui/core": patch
---

`Menu` is now `MenuBar`, and takes its menus as an `items` prop instead of `<Menu.Main>`, `<Menu.Sub>`, `<Menu.Item>` and `<Menu.Separator>` children. An item with `items` of its own is a submenu, and `'separator'` is a line.

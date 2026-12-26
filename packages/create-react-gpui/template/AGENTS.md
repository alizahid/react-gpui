# Agents

This is a desktop app made with react-gpui. It is React, drawn in native windows by GPUI.

- There is no DOM, no HTML, no CSS and no React Native. Do not use `div`, `className` or `StyleSheet` from `react-native`.
- Everything comes from `@react-gpui/core`, but for controls, text fields, selects, date pickers, dialogs, popovers, toasts, tabs, tables, trees, charts, scrollbars, Markdown and a code editor, which are in `@react-gpui/ui`. A menu is a `<Popover>` with a `<Toolbar>` in it. Look a name up in the `src` of either, in `node_modules`, before you use it. The comments there are the reference, and `style.gen.ts` has every style.
- Text goes in a `<Text>`. What is in `@react-gpui/ui` has no look of its own, so give it a `style`, one for `:focus-visible` too.
- A view scrolls with `overflowY: 'scroll'` and a size. If its size is `flex: 1`, each view around it that has `flex: 1` needs `minHeight: 0`. It shows no scrollbar: put a `<Scrollbar>` with its `ref` as the `target` beside it. For many rows use `<UniformList>` or `<List>`.
- `fetch`, storage and `crypto.subtle` need `@react-gpui/networking`, `@react-gpui/storage` and `@react-gpui/crypto`.
- Node's modules, such as `fs`, do not exist in the app.
- After a change, run `bun run typecheck` and `bun run build`.

# Agents

This is a desktop app made with react-gpui. It is React, drawn in native windows by GPUI.

- There is no DOM, no HTML, no CSS and no React Native. Do not use `div`, `className` or `StyleSheet` from `react-native`.
- Everything comes from `@react-gpui/core`, but for buttons and text fields, which are in `@react-gpui/ui`. Look a name up in the `src` of either, in `node_modules`, before you use it. The comments there are the reference, and `style.gen.ts` has every style.
- Text goes in a `<Text>`. `Button`, `Input` and `Textarea` have no look of their own, so give them a `style`.
- `fetch`, storage and `crypto.subtle` need `@react-gpui/networking`, `@react-gpui/storage` and `@react-gpui/crypto`.
- Node's modules, such as `fs`, do not exist in the app.
- After a change, run `bun run typecheck` and `bun run build`.

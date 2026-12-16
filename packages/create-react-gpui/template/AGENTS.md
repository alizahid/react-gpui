# Agents

This is a desktop app made with react-gpui. It is React, drawn in native windows by GPUI.

- There is no DOM, no HTML, no CSS and no React Native. Do not use `div`, `className` or `StyleSheet` from `react-native`.
- Everything comes from `@react-gpui/core`. Look a name up in `node_modules/@react-gpui/core/src` before you use it. The comments there are the reference, and `style.gen.ts` has every style.
- Text goes in a `<Text>`. A button is a `<View>` with an `onClick`.
- `fetch`, storage and `crypto.subtle` need `@react-gpui/networking`, `@react-gpui/storage` and `@react-gpui/crypto`.
- Node's modules, such as `fs`, do not exist in the app.
- After a change, run `bun run typecheck` and `bun run build`.

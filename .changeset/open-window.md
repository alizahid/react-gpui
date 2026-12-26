---
"@react-gpui/core": patch
"@react-gpui/host-darwin-arm64": patch
---

A `<Window>` can have an `id`. It is not open then until `openWindow('settings')` is called, from anywhere in the app, or from the start with `initial`. `openWindow` can give the window params, and resolves with what the window is closed with. In the window, `useWindow('settings')` has the `params` and a `close` that takes the answer. Add your windows to the `Windows` interface, and TypeScript checks all of it.

A `<Window>` can be anywhere in the app, also inside another window or beside a `<View>`. It was opened only as a child of `<App>`.

`focus()` on a window's handle brings it to the front.

A window whose content waits for something, as with React's `use`, is open and empty until then, and the other windows stay as they are.

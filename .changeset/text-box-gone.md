---
"@react-gpui/core": patch
"@react-gpui/host-darwin-arm64": patch
"create-react-gpui": patch
---

`<TextBox>` is gone. Use `Input` and `Textarea` from `@react-gpui/ui`: `<TextBox multiline>` is a `<Textarea>`, one with `autoResize` stops growing at `maxRows` and not at a `maxHeight`, `onFocus` and `onBlur` no longer give the text, and one with `autoFocus` is scrolled to. A new app has the package from the start.

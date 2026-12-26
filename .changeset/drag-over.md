---
"@react-gpui/core": patch
"@react-gpui/host-darwin-arm64": patch
---

`onDragEnd` is new: it is called on a view with `drag` once its drag is over, dropped or not. Escape calls a drag off, where it did nothing.

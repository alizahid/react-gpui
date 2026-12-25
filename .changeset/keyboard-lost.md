---
"@react-gpui/host-darwin-arm64": patch
---

The keyboard no longer stops working when what had it is hidden: the window takes it back, and `onBlur` is called. When it goes from one view or text box to another, `onBlur` now comes before `onFocus`.

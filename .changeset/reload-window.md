---
"@react-gpui/host-darwin-arm64": patch
---

When a reload changes what a `<Window>` can only be opened with, such as `resizable`, the window that closes no longer draws the new app until the new one is open. What has `autoFocus` has the keyboard in the new window.

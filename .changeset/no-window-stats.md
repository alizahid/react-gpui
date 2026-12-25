---
"@react-gpui/core": patch
"@react-gpui/host-darwin-arm64": patch
---

A breaking change: `<Window>` has no `stats` any more. An app that wants a meter draws its own: `requestAnimationFrame` is called for each frame, which is enough to count them.

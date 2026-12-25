---
"@react-gpui/host-darwin-arm64": patch
---

A window with many `<Svg>`s takes much less time to draw. Each one is written out again only when it changes, and not for every frame.

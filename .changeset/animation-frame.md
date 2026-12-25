---
"@react-gpui/core": patch
"@react-gpui/host-darwin-arm64": patch
---

`requestAnimationFrame` is now called as often as the screen draws, such as 120 times a second, and not every 16 milliseconds. Everything asked for before a frame is called together and drawn together. While no window is seen it is called once a second.

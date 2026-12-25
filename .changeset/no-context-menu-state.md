---
"@react-gpui/core": patch
"@react-gpui/host-darwin-arm64": patch
---

A breaking change: the style condition `:context-menu` is gone. The app opens the menu, so it knows which view it is for: `background: menu ? '#dbeafe' : undefined`. `onContextMenu` stays.

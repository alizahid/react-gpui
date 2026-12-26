---
"@react-gpui/host-darwin-arm64": patch
---

A swipe down a page no longer stops at a view that scrolls across, nor a swipe across at a view or a list that scrolls down. What is around it moves. A wheel that only turns up and down scrolls a view across with Shift held, or without it if the view has `restrictScrollToAxis: false`.

---
"@react-gpui/networking": patch
---

`AbortController` and `AbortSignal` are now React Native's own. A signal is an `EventTarget`, one aborted without a reason has a `DOMException` for it, and `new AbortSignal()` is refused, all as on the web. `AbortSignal.any` takes an array only.

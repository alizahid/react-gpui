---
"@react-gpui/core": patch
"@react-gpui/host-darwin-arm64": patch
---

A breaking change: `scrollTo` has no `animated`, a scroll event has none either, and a view has no `snapToOffsets`. A move over a few frames is a `scrollTo` for each, called by `requestAnimationFrame`: the scrolling guide has the lines. To come to rest at a place, call `scrollTo` once `onScroll` has not been called for a moment.

---
"@react-gpui/core": patch
"@react-gpui/host-darwin-arm64": patch
---

A breaking change: a view that is dragged is no longer drawn again at the pointer. Give it a `dragPreview`, which is what follows the pointer. Without one nothing does. A `deferred` view or an `<Anchored>` in a `dragPreview` or a `tooltip` no longer ends the app: it is painted where it is. For packages, `Node::copied` is gone, and `Node::defer` is GPUI's `deferred` that is safe in there too.

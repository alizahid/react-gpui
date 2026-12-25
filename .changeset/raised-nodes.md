---
"@react-gpui/host-darwin-arm64": patch
---

A package that shows something over the window can say so with `Node::raise`, and an `<Anchored>` or anything with `deferred` inside it is then painted over it. Its `onLayout` then tells the size of what is over the window, and `Node::pressed_inside` knows of a press anywhere in an `<Anchored>` inside it.

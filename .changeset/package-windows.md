---
"@react-gpui/host-darwin-arm64": patch
---

A package can now add to the root of every window, with `Module::root`, and to each view that drags the window, with `Module::grip`. It can also have the text inside a node with its styles, by `Node::text`, and an image by its `src`, by `Node::image`, and scroll to a place in a node by `Node::reveal`.

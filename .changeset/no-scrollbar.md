---
"@react-gpui/core": patch
"@react-gpui/host-darwin-arm64": patch
---

A breaking change: a view, a list and a uniform list draw no scrollbar and have no `scrollbar` prop, as in GPUI. Put a `<Scrollbar.Root>` from `@react-gpui/ui` over them or beside them, with their `ref` as its `target`. Remove `scrollbar={false}` where you have it.

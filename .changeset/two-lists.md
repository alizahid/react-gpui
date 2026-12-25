---
"@react-gpui/core": patch
"@react-gpui/host-darwin-arm64": patch
---

A breaking change: `<List>` is now GPUI's own list, and `<UniformList>` is new, for rows of one height. In place of `data`, `renderItem({ item })` and `keyExtractor`, give a `count`, `renderItem(index)` and `itemKey(index)`, and for a `<List>` an `estimatedItemHeight`. With 100,000 rows of any height, a step of the wheel takes 0.4 milliseconds and not 20.

`alignItemsAtEnd` and the rest for a chat are `alignment="bottom"`, `maintainVisibleContentPosition` is what a list with an `itemKey` does, `onEndReached` and `onViewableItemsChanged` are `onVisibleRangeChange`, and `scrollToIndex` is `scrollTo({ index })`. Space, headers and footers are for the rows. A horizontal list is a `<VirtualList>` from `@react-gpui/ui`. Columns, sticky rows, snapping to a row and animated scrolling to one are gone.

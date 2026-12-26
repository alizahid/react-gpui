---
"@react-gpui/core": patch
"@react-gpui/host-darwin-arm64": patch
---

A breaking change: `<List>` is now GPUI's own list, and `<UniformList>` is new, for rows of one height. In place of `data`, `renderItem({ item })` and `keyExtractor`, give a `count`, `renderItem(index)` and `itemKey(index)`, and for a `<List>` an `estimatedItemHeight`. With 100,000 rows of any height, a step of the wheel takes 0.4 milliseconds and not 20.

`alignItemsAtEnd` and the rest for a chat are `alignment="bottom"`, `maintainVisibleContentPosition` is what a list with an `itemKey` does, `onEndReached` and `onViewableItemsChanged` are `onVisibleRangeChange`, `onStartReached` is a `start` near 0 in that, `scrollToIndex` is `scrollTo({ index })`, and `scrollIndexIntoView` is `scrollToItem`. In place of `initialScrollIndex` and `initialScrollOffset`, call `scrollTo({ index, offset })` in a `useLayoutEffect`. Items of one `itemSize` are for a `<UniformList>`, and what `empty` showed is for the app to show when `count` is 0. A `<List>` has no `onScroll` and no `scrollToOffset`, as it goes by rows. A `<UniformList>` has `onScroll`. Space, headers and footers are for the rows. A horizontal list is a `<VirtualList>` from `@react-gpui/ui`. Columns, sticky rows, snapping to a row and animated scrolling to one are gone.

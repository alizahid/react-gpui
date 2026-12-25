import type { ViewHandle, ViewProps } from '@react-gpui/core'
import { useWindowSize, View } from '@react-gpui/core'
import type { ReactNode, Ref } from 'react'
import { useImperativeHandle, useMemo, useRef, useState } from 'react'

export interface VirtualListProps extends Omit<ViewProps, 'children' | 'ref'> {
  /** How many items there are. */
  count: number
  /** What tells an item from the others, as React's `key` does. Without it that is its place. */
  itemKey?: (index: number) => string | number
  /**
   * How long an item is along the list, in pixels, any space after it included: one number for
   * all, or what a function says of each. The function is called for every item, and again for
   * every item when it is another function, so keep it the same one with `useCallback`.
   */
  itemSize: number | ((index: number) => number)
  /**
   * The way it goes and scrolls.
   * @default 'vertical'
   */
  orientation?: 'horizontal' | 'vertical'
  ref?: Ref<VirtualListHandle>
  /** What an item shows, in a box of its size. It is called for the items near those that show. */
  renderItem: (index: number) => ReactNode
}

/** What a `ref` on a `<VirtualList>` gives you: what one on a `<View>` does, and this. */
export interface VirtualListHandle extends ViewHandle {
  /**
   * Scrolls the item to the `start`, the `center` or the `end` of the list, or as little as shows
   * it, which is `nearest` and not at all if it shows.
   */
  scrollToItem: (
    index: number,
    place?: 'start' | 'center' | 'end' | 'nearest'
  ) => void
}

/** Where each item starts, and at last where they end. */
function starts(count: number, size: VirtualListProps['itemSize']) {
  const all = new Float64Array(count + 1)

  for (let index = 0; index < count; index += 1) {
    all[index + 1] =
      all[index] + (typeof size === 'number' ? size : size(index))
  }

  return all
}

/** The item that is at this place. */
function itemAt(all: Float64Array, place: number) {
  let low = 0
  let high = all.length - 1

  while (low < high) {
    const middle = Math.floor((low + high + 1) / 2)

    if (all[middle] <= place) {
      low = middle
    } else {
      high = middle - 1
    }
  }

  return low
}

/**
 * Items whose sizes are known before they are drawn, in a column or a row. Only the ones near
 * those that show are rendered.
 */
export function VirtualList({
  count,
  itemKey,
  itemSize,
  onLayout,
  onScroll,
  orientation = 'vertical',
  ref,
  renderItem,
  style,
  ...props
}: VirtualListProps) {
  const across = orientation === 'horizontal'
  const window = useWindowSize()
  const view = useRef<ViewHandle>(null)
  const offset = useRef(0)
  const [length, setLength] = useState(across ? window.width : window.height)
  // It renders again once in half of its length that goes by.
  const step = Math.max(length / 2, 1)
  const [steps, setSteps] = useState(0)
  const all = useMemo(() => starts(count, itemSize), [count, itemSize])
  const total = all[count]
  const from = Math.max(0, Math.min(steps * step, total - length))
  const first = itemAt(all, from - step)
  const last = Math.min(count, itemAt(all, from + length + 2 * step) + 1)

  useImperativeHandle(
    ref,
    () => ({
      ...(view.current as ViewHandle),
      scrollToItem: (index, place = 'nearest') => {
        const start = all[Math.max(0, Math.min(index, count))]
        const end = all[Math.max(0, Math.min(index + 1, count))]
        const places = {
          center: (start + end - length) / 2,
          end: end - length,
          nearest: Math.min(start, Math.max(offset.current, end - length)),
          start,
        }
        const to = Math.max(0, places[place])

        view.current?.scrollTo(across ? { x: to } : { y: to })
      },
    }),
    [across, all, count, length]
  )

  const items = Array.from({ length: Math.max(0, last - first) }, (_, at) => {
    const index = first + at
    const start = all[index]
    const size = all[index + 1] - start

    return (
      <View
        key={itemKey ? itemKey(index) : index}
        role="ListItem"
        style={{
          position: 'absolute',
          ...(across
            ? { bottom: 0, left: start, top: 0, width: size }
            : { height: size, left: 0, right: 0, top: start }),
        }}
      >
        {renderItem(index)}
      </View>
    )
  })

  return (
    <View
      role="List"
      {...props}
      onLayout={(event, app) => {
        const now = across ? event.width : event.height

        setLength(now)
        setSteps(Math.floor(offset.current / Math.max(now / 2, 1)))
        onLayout?.(event, app)
      }}
      onScroll={(event, app) => {
        offset.current = across ? event.x : event.y
        setSteps(Math.floor(offset.current / step))
        onScroll?.(event, app)
      }}
      ref={view}
      style={[
        across
          ? { flexDirection: 'row', overflowX: 'scroll' }
          : { overflowY: 'scroll' },
        style,
      ]}
    >
      <View
        // As long as all of them, for it to scroll by. In the flow it would make what the list is
        // in as long, and then all of them show.
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          ...(across
            ? { bottom: 0, width: total }
            : { height: total, right: 0 }),
        }}
      >
        {items}
      </View>
    </View>
  )
}

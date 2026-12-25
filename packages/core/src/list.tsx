import type { ReactNode, Ref } from 'react'
import {
  createElement,
  memo,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import type { Application } from './app'
import type { FocusHandle, ViewProps } from './components'
import { box, useWindowSize } from './components'
import { call } from './host'
import type { RowsEvent } from './rows'
import { around, begin, hear, kept } from './rows'

/** The rows of a list that show, wholly or in part: from `start` up to `end`, which is not one. */
export interface VisibleRangeEvent {
  end: number
  start: number
  type: 'visibleRangeChange'
}

interface RowsProps
  extends Omit<
    ViewProps,
    'children' | 'onScroll' | 'ref' | 'snapToOffsets' | 'style'
  > {
  /** How many rows there are. */
  count: number
  /**
   * What tells a row from the others, as React's `key` does: the id of what it shows. Without it
   * a row is known by its place, so one put before the others takes the state of the one that
   * was there.
   */
  itemKey?: (index: number) => string | number
  /**
   * Other rows show than before: the list was scrolled, or it or its rows changed. It is called
   * after the frame they are first in. To load more near the end, look at how far `end` is from
   * `count`.
   */
  onVisibleRangeChange?: (event: VisibleRangeEvent, app: Application) => void
  /** What a row shows. It is called for the rows near the ones that show, and for no other. */
  renderItem: (index: number) => ReactNode
  /** The box the rows are in. It needs a height, its own or from what it is in. */
  style?: ViewProps['style']
}

export interface ListProps extends RowsProps {
  /**
   * Where the list begins. One with `bottom` begins at its end, has its rows there when they do
   * not fill it, and stays there as rows are added, until it is scrolled: a chat. It is read
   * once, when the list is made.
   * @default 'top'
   */
  alignment?: 'top' | 'bottom'
  /**
   * How high a row is, in pixels, as a guess: the average, or a little less. A row is taken to be
   * this high until it has been measured, which it is as it comes near.
   */
  estimatedItemHeight: number
  /**
   * Takes the list to its end and keeps it there as rows are added and the last one grows, as
   * text that is written out does. It stops when the list is scrolled away from there, and goes on
   * when it is scrolled back. One with `alignment="bottom"` does this without it.
   * @default false
   */
  followTail?: boolean
  /**
   * How far past the rows that show, in pixels, others are measured. It is read once, when the
   * list is made.
   * @default 1000
   */
  overdraw?: number
  ref?: Ref<ListHandle>
}

/** What a `ref` on a `<List>` gives you. */
export interface ListHandle extends FocusHandle {
  /** Scrolls by a distance, in pixels: down, or up for one below zero. */
  scrollBy: (y: number) => void
  /** Puts the row at the top of the list, with the first `offset` pixels of it out of sight. */
  scrollTo: (to: { index: number; offset?: number }) => void
  /** Shows the last row. */
  scrollToEnd: () => void
  /** Scrolls as little as shows the row, or not at all if it shows. */
  scrollToItem: (index: number) => void
}

export interface UniformListProps extends RowsProps {
  /** As a `<View>` has it. It is called before the frame that shows the move. */
  onScroll?: ViewProps['onScroll']
  ref?: Ref<UniformListHandle>
}

/** What a `ref` on a `<UniformList>` gives you. */
export interface UniformListHandle extends FocusHandle {
  /**
   * Scrolls the row to the `top`, the `center` or the `bottom` of the list, or as little as shows
   * it, which is `nearest` and not at all if it shows.
   */
  scrollToItem: (
    index: number,
    place?: 'top' | 'center' | 'bottom' | 'nearest'
  ) => void
}

/** A row. It renders again when its place or `renderItem` changes, and not as the list moves. */
const Row = memo(
  ({
    index,
    render,
  }: {
    index: number
    render: (index: number) => ReactNode
  }) => render(index)
)

/**
 * GPUI's own list, `kind`, with the rows near the ones that show. GPUI asks for a row as it lays
 * it out, when no JavaScript can run, so the host says where the list is before each frame, and
 * the rows there are made by then. `reach` is how many to make on either side at first, and `fit`
 * how many once so many are known to fill the height of the list.
 */
function useRows(
  kind: 'list' | 'uniform-list',
  { itemKey, onVisibleRangeChange, renderItem, ...props }: RowsProps,
  tail: boolean,
  reach: number,
  fit: (height: number, shown: number) => number
) {
  const { count } = props
  const told = useRef<RowsEvent>(null)
  const [last, setPlace] = useState(() => begin(count, tail, reach, itemKey))
  const place = kept(last, count, itemKey)

  // The rows have changed: from now on it is known by those it is at now.
  if (place !== last) {
    setPlace(place)
  }

  const onRows = (event: RowsEvent, app: Application) => {
    setPlace((now) => hear(now, event, itemKey, fit))

    const { end, start } = event

    if (
      end !== undefined &&
      (told.current?.start !== start || told.current.end !== end)
    ) {
      told.current = event
      onVisibleRangeChange?.(
        {
          type: 'visibleRangeChange',
          start,
          end,
        },
        app
      )
    }
  }

  return box(kind, {
    ...props,
    before: place.before,
    children: around(place).map((index) =>
      createElement(
        'row',
        {
          index,
          key: itemKey ? itemKey(index) : index,
        },
        <Row index={index} render={renderItem} />
      )
    ),
    onRows,
    role: props.role ?? 'List',
  })
}

/** What the ref of either list can do that the ref of any view can. */
const focus = (node: FocusHandle | null) => ({
  id: node?.id ?? 0,
  blur: () => node?.blur(),
  focus: () => node?.focus(),
  scrollIntoView: () => node?.scrollIntoView(),
})

/**
 * Rows of any height, one under another, as many as there are: GPUI's `list`. Only the ones near
 * those that show are rendered, and each is measured as it comes near.
 */
export function List({
  alignment = 'top',
  estimatedItemHeight,
  overdraw = 1000,
  ref,
  ...props
}: ListProps) {
  const node = useRef<FocusHandle>(null)
  const { height } = useWindowSize()
  // One worked out from no rows is no number.
  const guess = Math.max(1, estimatedItemHeight || 1)

  useImperativeHandle(ref, () => {
    const handle = focus(node.current)
    const go = (to: string, rest?: object) =>
      call('rows', {
        id: handle.id,
        to,
        ...rest,
      })

    return {
      ...handle,
      scrollBy: (offset) =>
        go('by', {
          offset,
        }),
      scrollTo: (to) => go('start', to),
      scrollToEnd: () => go('end'),
      scrollToItem: (index) =>
        go('nearest', {
          index,
        }),
    }
  }, [])

  return useRows(
    'list',
    {
      ...props,
      alignment,
      estimatedItemHeight: guess,
      overdraw,
      ref: node,
    } as RowsProps,
    alignment === 'bottom' || props.followTail === true,
    (height + overdraw) / guess,
    (high, shown) => (high + overdraw) / Math.min(guess, high / shown)
  )
}

/**
 * Rows of one height, as many as there are: GPUI's `uniform_list`. One row is measured, and the
 * rest are taken to be as high as that.
 */
export function UniformList({ ref, ...props }: UniformListProps) {
  const node = useRef<FocusHandle>(null)

  useImperativeHandle(ref, () => {
    const handle = focus(node.current)

    return {
      ...handle,
      scrollToItem: (index, place = 'nearest') =>
        call('rows', {
          id: handle.id,
          index,
          to: place,
        }),
    }
  }, [])

  return useRows(
    'uniform-list',
    {
      ...props,
      ref: node,
    } as RowsProps,
    false,
    // More than show in most lists. How many do is known once a row has been measured.
    50,
    (_, shown) => shown
  )
}

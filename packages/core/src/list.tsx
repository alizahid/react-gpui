import type { ReactNode, Ref } from 'react'
import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import type { Application } from './app'
import type { LayoutEvent, ScrollEvent, ViewHandle } from './components'
import { View } from './components'
import type { Layout, Spacing, ViewabilityConfig } from './list-layout'
import { insets, place, range, reveal, stuck, viewable } from './list-layout'
import type { Style, StyleProp } from './style'

/** How far past the view, in pixels, items are rendered: the next ones are there for Tab. */
const MARGIN = 200
/** How long an item that has not been measured is taken to be, until one has. */
const ESTIMATE = 50

export type Key = string | number

export interface ViewToken<T> {
  index: number
  isViewable: boolean
  item: T
  key: Key
}

export interface ScrollOptions {
  /**
   * Goes there over a few frames.
   * @default false
   */
  animated?: boolean
  /**
   * How far short of the place to stop, in pixels.
   * @default 0
   */
  offset?: number
}

/**
 * What a `ref` on a `<List>` gives you. A list sent to an item or to its end stays on it while
 * its items are measured, until it is scrolled. A call before the list is first drawn is kept
 * for then, and one made as the data changes is for the new data.
 */
export interface ListHandle {
  /** Scrolls as little as shows the item, or not at all if it shows. */
  scrollIndexIntoView: (
    to: {
      index: number
    } & ScrollOptions
  ) => void
  scrollToEnd: (to?: ScrollOptions) => void
  /** Scrolls the item to the start of the list. */
  scrollToIndex: (
    to: {
      index: number
    } & ScrollOptions
  ) => void
  /** Scrolls to a place in the content, in pixels from its start. */
  scrollToOffset: (to: { animated?: boolean; offset: number }) => void
}

/** What the list sets on its content itself: where it is, how big it is, how its items lie. */
type Laid =
  | 'alignContent'
  | 'alignItems'
  | 'alignSelf'
  | 'aspectRatio'
  | 'bottom'
  | 'display'
  | 'flex'
  | 'flexBasis'
  | 'flexDirection'
  | 'flexGrow'
  | 'flexShrink'
  | 'flexWrap'
  | 'gridColumn'
  | 'gridColumns'
  | 'gridRow'
  | 'gridRows'
  | 'height'
  | 'inset'
  | 'justifyContent'
  | 'left'
  | 'margin'
  | 'marginBottom'
  | 'marginLeft'
  | 'marginRight'
  | 'marginTop'
  | 'marginX'
  | 'marginY'
  | 'maxHeight'
  | 'maxSize'
  | 'maxWidth'
  | 'minHeight'
  | 'minSize'
  | 'minWidth'
  | 'overflow'
  | 'overflowX'
  | 'overflowY'
  | 'position'
  | 'right'
  | 'scrollbarWidth'
  | 'size'
  | 'top'
  | 'width'

/**
 * The style of a list's content. Its padding, border widths and gaps are plain pixels, with no
 * conditions, because the list works them into where the items go. The rest is as on any view.
 */
export type ListContentStyle = Omit<Style, Laid | keyof Spacing> & Spacing

export interface ListProps<T> {
  /**
   * Items that do not fill the list sit at its end, as the messages of a short chat do.
   * @default false
   */
  alignItemsAtEnd?: boolean
  /**
   * The style of the content: the view that holds the items and moves as the list scrolls.
   * Padding and a border go around all the items, and `gap`, `rowGap` and `columnGap` between
   * them. How it looks is as on any view, and so are the text styles, which its items take on.
   * It has no size or layout to set, since the list places the items.
   */
  contentStyle?: ListContentStyle
  /**
   * The items. An item's `key`, or else its `id`, tells it apart from the others when the data
   * changes, unless `keyExtractor` says what does. Items with none of them go by where they
   * are, which is wrong once any are added before them.
   */
  data: readonly T[]
  /**
   * Shown in place of the items when there are none, between the header and the footer. It is
   * at least as long as the room the list has left, so that what is in it can be centred.
   */
  empty?: ReactNode
  /**
   * Shown after the last item, inside the content's padding and a gap from the items. It
   * scrolls with them.
   */
  footer?: ReactNode
  /**
   * Shown before the first item, inside the content's padding and a gap from the items. It
   * scrolls with them: `scrollToOffset` with 0 shows it, and `scrollToIndex` with 0 puts the
   * first item after it at the start of the list.
   */
  header?: ReactNode
  /**
   * Scrolls sideways, with the items in a row.
   * @default false
   */
  horizontal?: boolean
  /**
   * Opens at the end, and stays there until it is scrolled or its data changes. It wins over
   * `initialScrollIndex` and `initialScrollOffset`. All three wait for the first items, if the
   * list opens with none.
   * @default false
   */
  initialScrollAtEnd?: boolean
  /** Opens with this item at the start. It wins over `initialScrollOffset`. */
  initialScrollIndex?: number
  /**
   * Opens this far into the content, in pixels.
   * @default 0
   */
  initialScrollOffset?: number
  /**
   * How long each item is along the list, in pixels: one number for all, or a function of the
   * item. Without it every item is measured once it is rendered, and one that has not been yet
   * is taken to be as long as the average of those that have.
   *
   * A function is called for every item whenever it or the data changes, so keep it the same
   * function from render to render.
   */
  itemSize?: number | ((item: T, index: number) => number)
  /** What tells an item apart from the others, for items with no `key` or `id` that does. */
  keyExtractor?: (item: T, index: number) => Key
  /**
   * A list at its end stays there as its items change size, and one near its end goes to the new
   * end when its data changes.
   * @default false
   */
  maintainScrollAtEnd?: boolean
  /**
   * How near its end counts as near it, as a fraction of the list's length.
   * @default 0.1
   */
  maintainScrollAtEndThreshold?: number
  /**
   * Keeps what is in view where it is when items are added before it. It is kept there when items
   * before it change size whether this is set or not.
   * @default false
   */
  maintainVisibleContentPosition?: boolean
  /**
   * How many columns the items are in. Each item goes in the shortest, so items of different
   * lengths pack together. In a `horizontal` list they are rows.
   * @default 1
   */
  masonryColumns?: number
  /**
   * When the list comes within `onEndThreshold` of its end. It is called again once the data
   * has changed, or the list has left and come back.
   */
  onEndReached?: (info: { distanceFromEnd: number }) => void
  /**
   * As a fraction of the list's length.
   * @default 0.5
   */
  onEndThreshold?: number
  onScroll?: (event: ScrollEvent, app: Application) => void
  /** As `onEndReached`, for the start. */
  onStartReached?: (info: { distanceFromStart: number }) => void
  /**
   * As a fraction of the list's length.
   * @default 0.5
   */
  onStartThreshold?: number
  /** When items become viewable or stop being, as `viewabilityConfig` counts it. */
  onViewableItemsChanged?: (info: {
    changed: ViewToken<T>[]
    viewableItems: ViewToken<T>[]
  }) => void
  ref?: Ref<ListHandle>
  /** Called for each item that is in or near view. */
  renderItem: (info: { index: number; item: T }) => ReactNode
  /** The list comes to rest with one of these items at its start, or at its own start or end. */
  snapToIndices?: number[]
  /**
   * The list comes to rest at one of these places, in pixels from the start of its content, or
   * at its start or end.
   */
  snapToOffsets?: number[]
  /**
   * Items that stay at the start of the list once they reach it, each until the next one
   * comes. Give them a background, since the items after them pass underneath.
   */
  stickyItemIndices?: number[]
  /**
   * How far from the start of the list a sticky item is held, in pixels.
   * @default 0
   */
  stickyItemOffset?: number
  /**
   * The list's own box, around the view that scrolls. It needs a size from here or from its
   * parent, such as `flex: 1`.
   */
  style?: StyleProp
  viewabilityConfig?: ViewabilityConfig
}

/** What one render of the list knows, once the list knows its own size. */
interface Frame<T> {
  /** How much room the items have across the list, inside the content's padding and border. */
  across: number
  /** How far past the first item's place the footer is: the items, and the gap after them. */
  after: number
  columns: number
  /** How long the content is, with its padding and border: at least as long as the list. */
  content: number
  /** How long the header is, with the gap after it. */
  head: number
  keys: Key[]
  layout: Layout
  /** How far into the content its padding and border put the items. */
  lead: number
  /** The furthest the list scrolls. */
  max: number
  /**
   * How far into the content the first item's place is: `lead`, the room before the items
   * when `alignItemsAtEnd` moves them to the end, and the header.
   */
  pad: number
  props: ListProps<T>
  /** The room the items would have in a list too short to scroll. */
  spare: number
  viewport: {
    across: number
    along: number
  }
}

/**
 * Somewhere the list stays once it is sent there, wherever that turns out to be as its items
 * are measured: the end of the list, or an item. The item's start is put at the start of the
 * list, or with `trailing` its end at the end. `offset` is how far short of that, in pixels.
 */
interface Goal {
  index?: number
  offset: number
  trailing?: boolean
}

const END: Goal = {
  offset: 0,
}

/** A scroll asked for from the ref: to a goal, or to a place in the content in pixels. */
interface Going {
  animated?: boolean
  goal?: Goal
  /** Only as far as shows the goal's item. */
  nearest?: boolean
  offset?: number
}

/**
 * What the list keeps from render to render. None of it is rendered from, so a change to it
 * alone draws nothing.
 */
interface Memory<T> {
  /** Where the list is, in pixels from the start of its content. */
  at: number
  data: readonly T[]
  /** How many items there were when each edge was last reported reached, or -1. */
  edges: {
    end: number
    start: number
  }
  /** How long the header, the footer and what is shown for no items are, once measured. */
  ends: Ends
  /** The frame last drawn. */
  frame?: Frame<T>
  /** Whether the host is taking the list to its goal over a few frames. */
  gliding: boolean
  /** What the list was last sent to, until it is scrolled away from it. */
  goal?: Goal
  /** A scroll asked for from the ref, until the list is next drawn. */
  going?: Going
  /** Where the host has its view, as far as the list knows. */
  host: number
  /** Whether the list has been scrolled by anything but itself. */
  interacted: boolean
  /** When each item that is viewable now became so. */
  seen: Map<Key, number>
  /** The items last drawn: the first, and one past the last. */
  shown: number[]
  /** The sizes of the items that have been measured, and their sum. */
  sizes: Map<Key, number>
  /** Whether the list has been drawn with items in it. */
  started: boolean
  timer?: ReturnType<typeof setTimeout>
  total: number
  /** The items last reported viewable. */
  viewable: Map<Key, ViewToken<T>>
}

/** What goes around the items, or in their place: each is as long as it turns out to be. */
type Ends = { [End in 'empty' | 'footer' | 'header']?: number }

function keyOf(item: unknown, index: number): Key {
  if (typeof item === 'object' && item !== null) {
    const { id, key } = item as {
      id?: Key
      key?: Key
    }

    return key ?? id ?? index
  }

  return index
}

const axis = <T,>(props: ListProps<T>) => (props.horizontal ? 'x' : 'y')

/** The keys of the items, and where each one is. */
function usePlaced<T>(
  props: ListProps<T>,
  memory: Memory<T>,
  measured: number
) {
  const { data, horizontal, itemSize, contentStyle: gaps } = props
  const columns = Math.max(1, Math.floor(props.masonryColumns ?? 1)) || 1
  const gap = (horizontal ? gaps?.columnGap : gaps?.rowGap) ?? gaps?.gap ?? 0
  const estimate = memory.sizes.size
    ? memory.total / memory.sizes.size
    : ESTIMATE
  // biome-ignore lint/correctness/useExhaustiveDependencies: the keys are the data's, and a `keyExtractor` written in place is another function every render
  const keys = useMemo(() => {
    const now = data.map(props.keyExtractor ?? keyOf)

    // Sizes outlive their items, for a filter that is cleared again. Not for good: a list whose
    // items come and go, as a log's do, would keep one for each it ever had.
    if (memory.sizes.size > 2 * now.length + 1000) {
      const here = new Set(now)

      for (const [key, size] of memory.sizes) {
        if (!here.has(key)) {
          memory.sizes.delete(key)
          memory.total -= size
        }
      }
    }

    return now
  }, [data])
  // biome-ignore lint/correctness/useExhaustiveDependencies: `measured` counts the changes to `memory.sizes`, which is the same map throughout
  const layout = useMemo(
    () =>
      place(
        data.length,
        (index) => {
          if (typeof itemSize === 'number') {
            return itemSize
          }

          return itemSize
            ? itemSize(data[index], index)
            : (memory.sizes.get(keys[index]) ?? estimate)
        },
        columns,
        gap
      ),
    [data, keys, itemSize, columns, gap, estimate, measured]
  )

  return {
    columns,
    keys,
    layout,
  }
}

/**
 * Where a goal is in a frame, in pixels from the start of the content, if its item is there.
 * It can be further than the list scrolls.
 */
function spot<T>(goal: Goal, { layout, max, pad, viewport }: Frame<T>) {
  const start = layout.starts[goal.index ?? -1]

  if (goal.index === undefined) {
    return max - goal.offset
  }

  if (start === undefined) {
    return
  }

  return goal.trailing
    ? start + pad + layout.sizes[goal.index] + goal.offset - viewport.along
    : start + pad - goal.offset
}

/** Where the list is when it is on a goal: as near it as the list scrolls. */
function aim<T>(goal: Goal, frame: Frame<T>) {
  const to = spot(goal, frame)

  return to === undefined ? to : Math.min(Math.max(to, 0), frame.max)
}

/**
 * The first item in view, as something to stay on: it is kept as far from the start of the list
 * as it is, wherever it is in the frame to come.
 */
function anchor<T>(memory: Memory<T>, last: Frame<T>, keys: Key[]) {
  const [head] = range(last.layout, memory.at - last.pad, memory.at - last.pad)
  const index = keys === last.keys ? head : keys.indexOf(last.keys[head])

  return index >= 0 && head < last.keys.length
    ? {
        index,
        offset: last.layout.starts[head] + last.pad - memory.at,
      }
    : undefined
}

/** Where a scroll asked for from the ref goes, and what the list stays on after it. */
function send<T>({ nearest, ...going }: Going, frame: Frame<T>, from: number) {
  const { layout, pad, viewport } = frame
  let { goal } = going

  if (!goal) {
    return going.offset === undefined
      ? undefined
      : {
          to: going.offset,
        }
  }

  const start = layout.starts[goal.index ?? -1]

  if (nearest && start !== undefined) {
    const end = start + pad + layout.sizes[goal.index ?? -1]
    const to = reveal(start + pad, end, from, viewport.along, goal.offset)

    // It shows as it is.
    if (to === from) {
      return
    }

    goal = {
      ...goal,
      trailing: to !== start + pad - goal.offset,
    }
  }

  const to = aim(goal, frame)

  return to === undefined
    ? undefined
    : {
        goal,
        to,
      }
}

/** Where the list is to be for a frame, and what it is to stay on. */
interface Settled {
  /** Where the host is to take it over a few frames. */
  glide?: number
  goal?: Goal
  offset: number
}

/** Where a list that has been drawn with items stays, and on what, with nothing asked of it. */
function stay<T>(memory: Memory<T>, last: Frame<T>, frame: Frame<T>): Settled {
  const { props } = frame
  const { at, goal } = memory

  if (props.data !== memory.data) {
    // The items are others now. A list that holds its end goes to the new one from anywhere
    // near it. Any other stays where it is, or on the first item it shows if it is asked to.
    const held = props.maintainVisibleContentPosition
      ? anchor(memory, last, frame.keys)
      : undefined
    const next =
      props.maintainScrollAtEnd && last.max - at <= slack(last) ? END : held

    return {
      goal: next,
      offset: (next && aim(next, frame)) ?? at,
    }
  }

  // On its way to its goal, it is moved by as far as the goal has.
  if (goal && memory.gliding) {
    const by = (aim(goal, frame) ?? 0) - (aim(goal, last) ?? 0)

    return {
      goal,
      offset: at + by,
    }
  }

  // It stays on its goal, or else on the first item in view, whatever happened before it. A
  // list that shows its header stays where it is instead, so that the header does: it is
  // before every item, and would be pushed out of view as it grew.
  const heads = (last.head || frame.head) && at <= last.pad
  const on = goal ?? (heads ? undefined : anchor(memory, last, last.keys))

  return {
    goal,
    offset: (on && aim(on, frame)) ?? at,
  }
}

/**
 * Where the list is to be for this frame. It is worked out as the frame is rendered and the
 * host is told once it is drawn, so the items and the place they are seen from change together.
 */
function settle<T>(memory: Memory<T>, frame: Frame<T>): Settled {
  const { max, props } = frame
  const { frame: last, goal, going } = memory
  const within = (to: number) => Math.min(Math.max(to, 0), max)
  // Until items have been shown, this is where the list opens.
  const stays: Settled =
    last && memory.started
      ? stay(memory, last, frame)
      : {
          goal,
          offset: (goal && aim(goal, frame)) ?? props.initialScrollOffset ?? 0,
        }
  const sent = going && send(going, frame, stays.offset)

  if (!sent) {
    return {
      ...stays,
      offset: within(stays.offset),
    }
  }

  // The host is asked for a move over a few frames only if there is somewhere to go.
  const glides = going.animated && Math.abs(sent.to - stays.offset) >= 1

  return {
    glide: glides ? within(sent.to) : undefined,
    goal: sent.goal,
    offset: within(glides ? stays.offset : sent.to),
  }
}

/** The items to draw when the list is at `at`: the first, and one past the last. */
const near = <T,>({ layout, pad, viewport }: Frame<T>, at: number) =>
  range(layout, at - pad - MARGIN, at - pad + viewport.along + MARGIN)

/** How near its end the list holds it from. */
const slack = <T,>({ props, viewport }: Frame<T>) =>
  (props.maintainScrollAtEndThreshold ?? 0.1) * viewport.along

/** Tells `onStartReached` and `onEndReached`. */
function edges<T>(memory: Memory<T>, { max, props, viewport }: Frame<T>) {
  // A list with nothing in it has reached nothing.
  if (!props.data.length) {
    return
  }

  const both = [
    ['start', memory.at, props.onStartThreshold],
    ['end', max - memory.at, props.onEndThreshold],
  ] as const

  for (const [edge, distance, threshold = 0.5] of both) {
    if (distance > threshold * viewport.along) {
      memory.edges[edge] = -1
    } else if (memory.edges[edge] !== props.data.length) {
      memory.edges[edge] = props.data.length

      if (edge === 'start') {
        props.onStartReached?.({
          distanceFromStart: distance,
        })
      } else {
        props.onEndReached?.({
          distanceFromEnd: distance,
        })
      }
    }
  }
}

/** Tells `onViewableItemsChanged`. */
function sightings<T>(memory: Memory<T>, frame: Frame<T>) {
  const { keys, layout, props, viewport } = frame
  const config = props.viewabilityConfig ?? {}

  if (
    !props.onViewableItemsChanged ||
    (config.waitForInteraction && !memory.interacted)
  ) {
    return
  }

  const from = memory.at - frame.pad
  const to = from + viewport.along
  const [first, last] = range(layout, from, to)
  const now = Date.now()
  const seen = new Map<Key, number>()
  const tokens = new Map<Key, ViewToken<T>>()
  let wait = Number.POSITIVE_INFINITY

  for (let index = first; index < last; index += 1) {
    if (viewable(layout.starts[index], layout.sizes[index], from, to, config)) {
      const key = keys[index]
      const since = memory.seen.get(key) ?? now
      const left = since + (config.minimumViewTime ?? 0) - now

      seen.set(key, since)

      if (left > 0) {
        wait = Math.min(wait, left)
      } else {
        tokens.set(key, {
          index,
          isViewable: true,
          item: props.data[index],
          key,
        })
      }
    }
  }

  const changed = [
    ...[...tokens.values()].filter((token) => !memory.viewable.has(token.key)),
    ...[...memory.viewable.values()]
      .filter((token) => !tokens.has(token.key))
      .map((token) => ({
        ...token,
        isViewable: false,
      })),
  ]

  memory.seen = seen
  memory.viewable = tokens
  clearTimeout(memory.timer)

  // An item that has not been in view long enough yet is looked at again when it has.
  if (wait < Number.POSITIVE_INFINITY) {
    memory.timer = setTimeout(() => report(memory), wait)
  }

  if (changed.length) {
    props.onViewableItemsChanged({
      changed,
      viewableItems: [...tokens.values()],
    })
  }
}

/** Tells the app what it asked to hear about where the list is. */
function report<T>(memory: Memory<T>) {
  if (memory.frame) {
    edges(memory, memory.frame)
    sightings(memory, memory.frame)
  }
}

/** The frame has been drawn with the list where it settled: the host is told, and the app. */
function drawn<T>(
  memory: Memory<T>,
  frame: Frame<T>,
  { glide, goal, offset }: Settled,
  scroller: ViewHandle | null
) {
  const { props } = frame
  const before = memory.frame?.props

  // The host starts at the start along a way it has not scrolled.
  if (before && Boolean(before.horizontal) !== Boolean(props.horizontal)) {
    memory.host = 0
  }

  // By a distance, so that an animated scroll that is under way goes on.
  if (offset !== memory.host) {
    scroller?.scrollBy({
      [axis(props)]: offset - memory.host,
    })
  }

  // The host says where it is as it goes, and the list follows.
  if (glide !== undefined) {
    scroller?.scrollTo({
      [axis(props)]: glide,
      animated: true,
    })
    memory.gliding = true
  }

  const [first, last] = near(frame, offset)
  const to = goal && spot(goal, frame)
  // A goal the list stops short of, at one of its ends, is kept only while the list is on its
  // way there or its items are still being measured, which may yet let it reach the goal.
  // Otherwise the list would go there whenever it later could.
  const reachable =
    to !== undefined &&
    (Math.abs(to - offset) < 1 ||
      memory.gliding ||
      !(
        props.itemSize !== undefined ||
        frame.keys.slice(first, last).every((key) => memory.sizes.has(key))
      ))

  memory.started ||= frame.keys.length > 0
  memory.goal = goal

  // With nothing else to stay on, a list that holds its end stays on it once it is there.
  if (memory.started && !reachable) {
    memory.goal =
      props.maintainScrollAtEnd && frame.max - offset < 1 && !memory.gliding
        ? END
        : undefined
  }

  memory.going = undefined
  memory.at = offset
  memory.host = offset
  memory.data = props.data
  memory.frame = frame
  memory.shown = [first, last]
  report(memory)
}

/** The host says where its view is. */
function scrolled<T>(
  memory: Memory<T>,
  event: ScrollEvent,
  app: Application,
  redraw: () => void
) {
  const { frame } = memory
  const [to, end] = frame?.props.horizontal
    ? [event.x, event.maxX]
    : [event.y, event.maxY]

  frame?.props.onScroll?.(event, app)

  const aimed = frame && memory.goal && aim(memory.goal, frame)
  // The host goes no further than its own end, which is not quite the list's.
  const there = aimed !== undefined && Math.abs(to - Math.min(aimed, end)) < 1

  // Anywhere the list did not put it is somewhere it was scrolled to. The host rounds, so what
  // comes back is not quite what was sent.
  memory.interacted ||= !event.animated && Math.abs(to - memory.host) >= 1
  memory.at = to
  memory.host = to

  if (!frame) {
    return
  }

  // The list stays on its goal while it is on its way there and once it is there. Anywhere
  // else is somewhere it was scrolled to, and it has no goal: unless it holds its end and that
  // is where it was scrolled to.
  memory.gliding &&= event.animated && !there

  if (!(memory.gliding || there)) {
    memory.goal =
      frame.props.maintainScrollAtEnd && end - to < 1 ? END : undefined
  }

  const [first, last] = near(frame, to)

  // A sticky item moves with every scroll. The rest are drawn again only when the scroll
  // brings other items near.
  if (
    frame.props.stickyItemIndices?.length ||
    first !== memory.shown[0] ||
    last !== memory.shown[1]
  ) {
    redraw()
  } else {
    report(memory)
  }
}

/** What a ref on the list can do: each is kept for when the list is next drawn. */
function handle<T>(memory: Memory<T>, redraw: () => void): ListHandle {
  const go = (going: Going) => {
    memory.going = going
    redraw()
  }

  return {
    scrollIndexIntoView: ({ index, animated, offset = 0 }) =>
      go({
        animated,
        goal: {
          index,
          offset,
        },
        nearest: true,
      }),
    scrollToEnd: ({ animated, offset = 0 } = {}) =>
      go({
        animated,
        goal: {
          offset,
        },
      }),
    scrollToIndex: ({ index, animated, offset = 0 }) =>
      go({
        animated,
        goal: {
          index,
          offset,
        },
      }),
    scrollToOffset: ({ animated, offset }) =>
      go({
        animated,
        offset,
      }),
  }
}

/** Where the list comes to rest: `snapToOffsets` and the starts of `snapToIndices`. */
function snaps<T>({ layout, pad, props }: Frame<T>) {
  if (!(props.snapToIndices || props.snapToOffsets)) {
    return
  }

  const starts = (props.snapToIndices ?? [])
    .filter((index) => index >= 0 && index < layout.starts.length)
    .map((index) => layout.starts[index] + pad)

  return [...new Set([...(props.snapToOffsets ?? []), ...starts])].sort(
    (a, b) => a - b
  )
}

interface CellProps<T> {
  /** Where it is across the list, and how long it is that way. */
  across: number
  extent: number
  hidden: boolean
  horizontal: boolean
  id: Key
  index: number
  item: T
  /** Only for an item whose size is not given. */
  measure?: (id: Key, size: number) => void
  renderItem: ListProps<T>['renderItem']
  size?: number
  start: number
}

function Cell<T>(props: CellProps<T>) {
  const { extent, horizontal, id, measure, size, start } = props

  return (
    <View
      onLayout={
        measure &&
        ((event: LayoutEvent) =>
          measure(id, horizontal ? event.width : event.height))
      }
      style={{
        position: 'absolute',
        visibility: props.hidden ? 'hidden' : 'visible',
        ...(horizontal
          ? {
              left: start,
              top: props.across,
              height: extent,
              width: size,
            }
          : {
              top: start,
              left: props.across,
              width: extent,
              height: size,
            }),
      }}
    >
      {props.renderItem({
        item: props.item,
        index: props.index,
      })}
    </View>
  )
}

// An item renders again when it changes or moves, not whenever the list scrolls.
const Row = memo(Cell) as typeof Cell

/** The items in or near view when the list is at `offset`, each where it goes. */
function cells<T>(
  memory: Memory<T>,
  frame: Frame<T>,
  offset: number,
  measure: (id: Key, size: number) => void
) {
  const { columns, keys, layout, pad, props } = frame
  const { horizontal = false, itemSize, contentStyle: gaps } = props
  const gutter = (horizontal ? gaps?.rowGap : gaps?.columnGap) ?? gaps?.gap ?? 0
  const extent = (frame.across - (columns - 1) * gutter) / columns
  // An index with no item is left out: it would be taken for the last one.
  const sticky = (props.stickyItemIndices ?? [])
    .filter((index) => index in layout.starts)
    .sort((a, b) => a - b)
  const given = itemSize !== undefined
  const held = stuck(
    layout,
    sticky,
    offset - pad + (props.stickyItemOffset ?? 0)
  )
  const cell = (index: number, start: number) => (
    <Row
      across={layout.columns[index] * (extent + gutter)}
      extent={extent}
      // Until one item has been measured they are all drawn on top of each other.
      hidden={!(given || memory.sizes.size)}
      horizontal={horizontal}
      id={keys[index]}
      index={index}
      item={props.data[index]}
      key={keys[index]}
      measure={given ? undefined : measure}
      renderItem={props.renderItem}
      size={given ? layout.sizes[index] : undefined}
      // The items are in a view of their own, inside the content's padding and border.
      start={start + pad - frame.lead}
    />
  )
  const [first, last] = near(frame, offset)
  const out: ReactNode[] = []

  for (let index = first; index < last; index += 1) {
    if (index !== held?.index) {
      out.push(cell(index, layout.starts[index]))
    }
  }

  // Last, so that it is painted over the items that pass under it.
  if (held) {
    out.push(cell(held.index, held.start))
  }

  return out
}

/**
 * A box in a row or a column is at least as long as what is in it unless it is told otherwise,
 * and what is in the list's box is as long as all its items.
 */
const shrinks = {
  minHeight: 0,
  minWidth: 0,
} as const

/** Fills its parent, whichever way that lays its children out. */
const fill = {
  alignSelf: 'stretch',
  flexBasis: 0,
  flexGrow: 1,
  minHeight: 0,
  minWidth: 0,
} as const

/** What a render knows once the list knows its own size. */
function framed<T>(
  props: ListProps<T>,
  placed: Pick<Frame<T>, 'columns' | 'keys' | 'layout'>,
  viewport: Frame<T>['viewport'],
  ends: Ends
): Frame<T> {
  const inset = insets(props.contentStyle)
  const [lead, trail, sides] = props.horizontal
    ? [inset.left, inset.right, inset.top + inset.bottom]
    : [inset.top, inset.bottom, inset.left + inset.right]
  const gaps = props.contentStyle
  const gap =
    (props.horizontal ? gaps?.columnGap : gaps?.rowGap) ?? gaps?.gap ?? 0
  // The gap is between the header, the items and the footer as it is between the items: one
  // between any two of them that are there. No items and nothing in their place is not there.
  const filled = props.data.length > 0 || blank(props)
  const header = Boolean(props.header)
  const footer = Boolean(props.footer)
  const head = header ? (ends.header ?? 0) + (filled || footer ? gap : 0) : 0
  const tail = footer ? (filled ? gap : 0) + (ends.footer ?? 0) : 0
  const rest = lead + head + tail + trail
  const body = blank(props) ? (ends.empty ?? 0) : placed.layout.length
  const content = rest + body
  const room = Math.max(0, viewport.along - content)

  return {
    ...placed,
    across: Math.max(0, viewport.across - sides),
    after: body + (footer && filled ? gap : 0),
    content: content + room,
    head,
    lead,
    max: Math.max(0, content - viewport.along),
    pad: lead + (props.alignItemsAtEnd ? room : 0) + head,
    props,
    spare: Math.max(0, viewport.along - rest),
    viewport,
  }
}

/** Whether the list shows something in place of its items, having none. */
const blank = <T,>(props: ListProps<T>) =>
  Boolean(props.empty) && !props.data.length

/** What goes around the items, or in their place, that the list has yet to measure. */
const unmeasured = <T,>(props: ListProps<T>, ends: Ends) =>
  (['header', 'footer'] as const).some(
    (end) => props[end] && ends[end] === undefined
  ) ||
  (blank(props) && ends.empty === undefined)

interface EndProps {
  children: ReactNode
  end: keyof Ends
  extent: number
  horizontal: boolean
  /** The least it is long: what it is measured at is no less. */
  least?: number
  measure: (end: keyof Ends, size: number) => void
  /** Until it has been measured there is nowhere to put it. */
  measured: boolean
  start: number
}

/** The header, the footer, or what is shown for no items: as long as what is in it. */
function End(props: EndProps) {
  const { end, extent, horizontal, least, measure, start } = props
  const onLayout = useCallback(
    (event: LayoutEvent) =>
      measure(end, horizontal ? event.width : event.height),
    [end, horizontal, measure]
  )

  return (
    <View
      onLayout={onLayout}
      style={{
        position: 'absolute',
        visibility: props.measured ? 'visible' : 'hidden',
        ...(horizontal
          ? {
              left: start,
              top: 0,
              height: extent,
              minWidth: least,
            }
          : {
              top: start,
              left: 0,
              width: extent,
              minHeight: least,
            }),
      }}
    >
      {props.children}
    </View>
  )
}

/** What goes around the items, or in their place, each where it goes. */
function around<T>(
  memory: Memory<T>,
  frame: Frame<T>,
  measure: EndProps['measure']
) {
  const { props } = frame
  // In the items' view, inside the content's padding and border.
  const start = frame.pad - frame.lead
  const end = (name: keyof Ends, at: number, least?: number) => (
    <End
      end={name}
      extent={frame.across}
      horizontal={Boolean(props.horizontal)}
      key={name}
      least={least}
      measure={measure}
      measured={memory.ends[name] !== undefined}
      start={at}
    >
      {props[name]}
    </End>
  )

  return [
    props.header ? end('header', start - frame.head) : null,
    blank(props) ? end('empty', start, frame.spare) : null,
    props.footer ? end('footer', start + frame.after) : null,
  ]
}

/**
 * A list that renders only the items in or near view, so it can be as long as you like.
 *
 * ponytail: a change to the data, or to the size of a measured item, walks every item to place
 * them, a few milliseconds for a hundred thousand. Place only from the change on if that shows.
 */
export function List<T>(props: ListProps<T>) {
  const { horizontal = false } = props
  const scroller = useRef<ViewHandle>(null)
  const [box, resized] = useState<{
    height: number
    width: number
  }>()
  const [, redraw] = useReducer((count: number) => count + 1, 0)
  const [measured, remeasured] = useReducer((count: number) => count + 1, 0)
  const memory = useRef<Memory<T>>({
    at: 0,
    data: props.data,
    edges: {
      end: -1,
      start: -1,
    },
    ends: {},
    gliding: false,
    goal: props.initialScrollAtEnd
      ? END
      : {
          index: props.initialScrollIndex ?? -1,
          offset: 0,
        },
    host: 0,
    interacted: false,
    seen: new Map(),
    shown: [0, 0],
    sizes: new Map(),
    started: false,
    total: 0,
    viewable: new Map(),
  }).current
  const measure = useRef((id: Key, size: number) => {
    const before = memory.sizes.get(id)

    if (before !== size) {
      memory.total += size - (before ?? 0)
      memory.sizes.set(id, size)
      remeasured()
    }
  }).current
  const fit = useRef((end: keyof Ends, size: number) => {
    if (memory.ends[end] !== size) {
      memory.ends[end] = size
      remeasured()
    }
  }).current
  const placed = usePlaced(props, memory, measured)
  const viewport =
    box &&
    (horizontal
      ? {
          across: box.height,
          along: box.width,
        }
      : {
          across: box.width,
          along: box.height,
        })
  // Nothing is drawn until the list knows its own size, a frame after it first appears.
  const frame = viewport && framed(props, placed, viewport, memory.ends)
  // And it opens once what goes around its items has been measured, a frame after that, so
  // that it opens where it was asked to. Anything added later is measured as the list goes.
  const open =
    frame && (memory.frame || !unmeasured(props, memory.ends))
      ? frame
      : undefined
  const settled = open && settle(memory, open)
  const offset = settled?.offset ?? 0

  useLayoutEffect(() => {
    if (open && settled) {
      drawn(memory, open, settled, scroller.current)
    }
  })
  useEffect(() => () => clearTimeout(memory.timer), [memory])
  useImperativeHandle(props.ref, () => handle(memory, redraw), [memory])

  const onScroll = useCallback(
    (event: ScrollEvent, app: Application) =>
      scrolled(memory, event, app, redraw),
    [memory]
  )

  // The view that scrolls is inside the list's own box, and fills it, so that a border or
  // padding on the box is not part of what scrolls.
  return (
    <View style={[shrinks, props.style]}>
      <View
        onLayout={resized}
        onScroll={onScroll}
        ref={scroller}
        snapToOffsets={open && snaps(open)}
        style={[
          fill,
          horizontal
            ? {
                overflowX: 'scroll',
              }
            : {
                overflowY: 'scroll',
              },
        ]}
      >
        {frame ? (
          <View
            style={[
              props.contentStyle,
              horizontal
                ? {
                    flexShrink: 0,
                    height: frame.viewport.across,
                    width: frame.content,
                  }
                : {
                    flexShrink: 0,
                    height: frame.content,
                  },
            ]}
          >
            {/* The items' own view, so that they are placed from inside the padding and border. */}
            <View style={fill}>
              {open ? cells(memory, open, offset, measure) : null}
              {around(memory, frame, fit)}
            </View>
          </View>
        ) : null}
      </View>
    </View>
  )
}

import type { ReactNode, Ref } from "react";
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
} from "react";
import type { Application } from "./app";
import type { LayoutEvent, ScrollEvent, ViewHandle } from "./components";
import { View } from "./components";
import type { Layout, Spacing, ViewabilityConfig } from "./list-layout";
import { insets, place, range, reveal, stuck, viewable } from "./list-layout";
import type { Style, StyleProp } from "./style";

/** How far past the view, in pixels, items are rendered: the next ones are there for Tab. */
const MARGIN = 200;
/** How long an item that has not been measured is taken to be, until one has. */
const ESTIMATE = 50;

export type Key = string | number;

export interface ViewToken<T> {
  index: number;
  isViewable: boolean;
  item: T;
  key: Key;
}

export interface ScrollOptions {
  /** Goes there over a few frames. */
  animated?: boolean;
  /** How far short of the place to stop, in pixels. */
  offset?: number;
}

/** What a `ref` on a `<List>` gives you. */
export interface ListHandle {
  /** Scrolls as little as shows the item, or not at all if it shows. */
  scrollIndexIntoView: (to: { index: number } & ScrollOptions) => void;
  scrollToEnd: (to?: ScrollOptions) => void;
  /** Scrolls the item to the start of the list. */
  scrollToIndex: (to: { index: number } & ScrollOptions) => void;
  /** Scrolls to a place in the content, in pixels from its start. */
  scrollToOffset: (to: { animated?: boolean; offset: number }) => void;
}

/** What the list sets on its content itself: where it is, how big it is, how its items lie. */
type Laid =
  | "alignContent"
  | "alignItems"
  | "alignSelf"
  | "aspectRatio"
  | "bottom"
  | "display"
  | "flex"
  | "flexBasis"
  | "flexDirection"
  | "flexGrow"
  | "flexShrink"
  | "flexWrap"
  | "gridColumn"
  | "gridColumnEnd"
  | "gridColumnStart"
  | "gridRow"
  | "gridRowEnd"
  | "gridRowStart"
  | "gridTemplateColumns"
  | "gridTemplateRows"
  | "height"
  | "inset"
  | "justifyContent"
  | "left"
  | "margin"
  | "marginBlock"
  | "marginBottom"
  | "marginInline"
  | "marginLeft"
  | "marginRight"
  | "marginTop"
  | "maxHeight"
  | "maxWidth"
  | "minHeight"
  | "minWidth"
  | "overflow"
  | "overflowX"
  | "overflowY"
  | "position"
  | "right"
  | "scrollbarWidth"
  | "top"
  | "width"
  | "zIndex";

/**
 * The style of a list's content. Its padding, border widths and gaps are plain pixels, with no
 * conditions, because the list works them into where the items go. The rest is as on any view.
 */
export type ListContentStyle = Omit<Style, Laid | keyof Spacing> & Spacing;

export interface ListProps<T> {
  /** Items that do not fill the list sit at its end, as the messages of a short chat do. */
  alignItemsAtEnd?: boolean;
  /**
   * The style of the content: the view that holds the items and moves as the list scrolls.
   * Padding and a border go around all the items, and `gap`, `rowGap` and `columnGap` between
   * them. How it looks is as on any view, and so are the text styles, which its items take on.
   * It has no size or layout to set, since the list places the items.
   */
  contentStyle?: ListContentStyle;
  /**
   * The items. An item's `key`, or else its `id`, tells it apart from the others when the data
   * changes. Items with neither go by where they are, which is wrong once any are added before
   * them.
   */
  data: readonly T[];
  /** Scrolls sideways, with the items in a row. */
  horizontal?: boolean;
  /** Opens at the end. It wins over `initialScrollIndex` and `initialScrollOffset`. */
  initialScrollAtEnd?: boolean;
  /** Opens with this item at the start. It wins over `initialScrollOffset`. */
  initialScrollIndex?: number;
  /** Opens this far into the content, in pixels. */
  initialScrollOffset?: number;
  /**
   * How long each item is along the list, in pixels: one number for all, or a function of the
   * item. Without it every item is measured once it is rendered, and one that has not been yet
   * is taken to be as long as the average of those that have.
   *
   * A function is called for every item whenever it or the data changes, so keep it the same
   * function from render to render.
   */
  itemSize?: number | ((item: T, index: number) => number);
  /** While the list is at its end, it stays there as items are added or change size. */
  maintainScrollAtEnd?: boolean;
  /** How near its end counts as at it, as a fraction of the list's length. Defaults to 0.1. */
  maintainScrollAtEndThreshold?: number;
  /**
   * Keeps what is in view where it is when items are added before it. It is kept there when
   * items before it change size whether this is set or not.
   */
  maintainVisibleContentPosition?: boolean;
  /**
   * How many columns the items are in. Each item goes in the shortest, so items of different
   * lengths pack together. In a `horizontal` list they are rows.
   */
  masonryColumns?: number;
  /**
   * When the list comes within `onEndThreshold` of its end. It is called again once the data
   * has changed, or the list has left and come back.
   */
  onEndReached?: (info: { distanceFromEnd: number }) => void;
  /** As a fraction of the list's length. Defaults to 0.5. */
  onEndThreshold?: number;
  onScroll?: (event: ScrollEvent, app: Application) => void;
  /** As `onEndReached`, for the start. */
  onStartReached?: (info: { distanceFromStart: number }) => void;
  /** As a fraction of the list's length. Defaults to 0.5. */
  onStartThreshold?: number;
  /** When items become viewable or stop being, as `viewabilityConfig` counts it. */
  onViewableItemsChanged?: (info: {
    changed: ViewToken<T>[];
    viewableItems: ViewToken<T>[];
  }) => void;
  ref?: Ref<ListHandle>;
  /** Called for each item that is in or near view. */
  renderItem: (info: { index: number; item: T }) => ReactNode;
  /** The list comes to rest with one of these items at its start. */
  snapToIndices?: number[];
  /** The list comes to rest at one of these places, in pixels from the start of its content. */
  snapToOffsets?: number[];
  /**
   * Items that stay at the start of the list once they reach it, each until the next one
   * comes. Give them a background, since the items after them pass underneath.
   */
  stickyItemIndices?: number[];
  /** How far from the start of the list a sticky item is held, in pixels. */
  stickyItemOffset?: number;
  /**
   * The list's own box, around the view that scrolls. It needs a size from here or from its
   * parent, such as `flex: 1`.
   */
  style?: StyleProp;
  viewabilityConfig?: ViewabilityConfig;
}

/** What one render of the list knows, once the list knows its own size. */
interface Frame<T> {
  /** How much room the items have across the list, inside the content's padding and border. */
  across: number;
  columns: number;
  /** How long the content is, with its padding and border: at least as long as the list. */
  content: number;
  keys: Key[];
  layout: Layout;
  /** How far into the content its padding and border put the items. */
  lead: number;
  /** The furthest the list scrolls. */
  max: number;
  /**
   * How far into the content the first item's place is: `lead`, and the room before the items
   * when `alignItemsAtEnd` moves them to the end.
   */
  pad: number;
  props: ListProps<T>;
  viewport: { across: number; along: number };
}

/**
 * What the list keeps from render to render. None of it is rendered from, so a change to it
 * alone draws nothing.
 */
interface Memory<T> {
  /** The first item in view when the list was last drawn, and where it started. */
  anchor?: { index: number; key: Key; start: number };
  /** Where the list is, in pixels from the start of its content. */
  at: number;
  data: readonly T[];
  /** How many items there were when each edge was last reported reached, or -1. */
  edges: { end: number; start: number };
  /** The frame last drawn. */
  frame?: Frame<T>;
  /** Where the host has its view, as far as the list knows. */
  host: number;
  /** Whether the list has been scrolled by anything but itself. */
  interacted: boolean;
  /** Whether the list is holding its end. */
  pinned: boolean;
  /** When each item that is viewable now became so. */
  seen: Map<Key, number>;
  /** The items last drawn: the first, and one past the last. */
  shown: number[];
  /** The sizes of the items that have been measured, and their sum. */
  sizes: Map<Key, number>;
  started: boolean;
  timer?: ReturnType<typeof setTimeout>;
  total: number;
  /** The items last reported viewable. */
  viewable: Map<Key, ViewToken<T>>;
}

function keyOf(item: unknown, index: number): Key {
  if (typeof item === "object" && item !== null) {
    const { id, key } = item as { id?: Key; key?: Key };

    return key ?? id ?? index;
  }

  return index;
}

const axis = <T,>(props: ListProps<T>) => (props.horizontal ? "x" : "y");

/** The keys of the items, and where each one is. */
function usePlaced<T>(
  props: ListProps<T>,
  memory: Memory<T>,
  measured: number
) {
  const { data, horizontal, itemSize, contentStyle: gaps } = props;
  const columns = Math.max(1, Math.floor(props.masonryColumns ?? 1));
  const gap = (horizontal ? gaps?.columnGap : gaps?.rowGap) ?? gaps?.gap ?? 0;
  const estimate = memory.sizes.size
    ? memory.total / memory.sizes.size
    : ESTIMATE;
  const keys = useMemo(() => data.map(keyOf), [data]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `measured` counts the changes to `memory.sizes`, which is the same map throughout
  const layout = useMemo(
    () =>
      place(
        data.length,
        (index) => {
          if (typeof itemSize === "number") {
            return itemSize;
          }

          return itemSize
            ? itemSize(data[index], index)
            : (memory.sizes.get(keys[index]) ?? estimate);
        },
        columns,
        gap
      ),
    [data, keys, itemSize, columns, gap, estimate, measured]
  );

  return { columns, keys, layout };
}

/**
 * Where the list is to be for this frame. It is worked out as the frame is rendered and the
 * host is told once it is drawn, so the items and the place they are seen from change together.
 */
function settle<T>(memory: Memory<T>, frame: Frame<T>) {
  const { keys, layout, max, props } = frame;
  const same = props.data === memory.data;
  let offset = memory.at;

  if (!memory.started) {
    const start = layout.starts[props.initialScrollIndex ?? -1];

    offset = start === undefined ? offset : start + frame.pad;
  } else if (memory.anchor && (same || props.maintainVisibleContentPosition)) {
    // The first item in view stays where it is, whatever happened before it.
    const { index, key, start } = memory.anchor;

    offset +=
      (layout.starts[same ? index : keys.indexOf(key)] ?? start) - start;
  }

  // `initialScrollAtEnd` alone holds the end only until the data changes.
  if (memory.pinned && (props.maintainScrollAtEnd || same)) {
    offset = max;
  }

  return Math.min(Math.max(offset, 0), max);
}

/** The items to draw when the list is at `at`: the first, and one past the last. */
const near = <T,>({ layout, pad, viewport }: Frame<T>, at: number) =>
  range(layout, at - pad - MARGIN, at - pad + viewport.along + MARGIN);

/** How near its end the list holds it from. */
const slack = <T,>({ props, viewport }: Frame<T>) =>
  (props.maintainScrollAtEndThreshold ?? 0.1) * viewport.along;

/** Tells `onStartReached` and `onEndReached`. */
function edges<T>(memory: Memory<T>, { max, props, viewport }: Frame<T>) {
  const both = [
    ["start", memory.at, props.onStartThreshold],
    ["end", max - memory.at, props.onEndThreshold],
  ] as const;

  for (const [edge, distance, threshold = 0.5] of both) {
    if (distance > threshold * viewport.along) {
      memory.edges[edge] = -1;
    } else if (memory.edges[edge] !== props.data.length) {
      memory.edges[edge] = props.data.length;

      if (edge === "start") {
        props.onStartReached?.({ distanceFromStart: distance });
      } else {
        props.onEndReached?.({ distanceFromEnd: distance });
      }
    }
  }
}

/** Tells `onViewableItemsChanged`. */
function sightings<T>(memory: Memory<T>, frame: Frame<T>) {
  const { keys, layout, props, viewport } = frame;
  const config = props.viewabilityConfig ?? {};

  if (
    !props.onViewableItemsChanged ||
    (config.waitForInteraction && !memory.interacted)
  ) {
    return;
  }

  const from = memory.at - frame.pad;
  const to = from + viewport.along;
  const [first, last] = range(layout, from, to);
  const now = Date.now();
  const seen = new Map<Key, number>();
  const tokens = new Map<Key, ViewToken<T>>();
  let wait = Number.POSITIVE_INFINITY;

  for (let index = first; index < last; index += 1) {
    if (viewable(layout.starts[index], layout.sizes[index], from, to, config)) {
      const key = keys[index];
      const since = memory.seen.get(key) ?? now;
      const left = since + (config.minimumViewTime ?? 0) - now;

      seen.set(key, since);

      if (left > 0) {
        wait = Math.min(wait, left);
      } else {
        tokens.set(key, {
          index,
          isViewable: true,
          item: props.data[index],
          key,
        });
      }
    }
  }

  const changed = [
    ...[...tokens.values()].filter((token) => !memory.viewable.has(token.key)),
    ...[...memory.viewable.values()]
      .filter((token) => !tokens.has(token.key))
      .map((token) => ({ ...token, isViewable: false })),
  ];

  memory.seen = seen;
  memory.viewable = tokens;
  clearTimeout(memory.timer);

  // An item that has not been in view long enough yet is looked at again when it has.
  if (wait < Number.POSITIVE_INFINITY) {
    memory.timer = setTimeout(() => report(memory), wait);
  }

  if (changed.length) {
    props.onViewableItemsChanged({
      changed,
      viewableItems: [...tokens.values()],
    });
  }
}

/** Tells the app what it asked to hear about where the list is. */
function report<T>(memory: Memory<T>) {
  if (memory.frame) {
    edges(memory, memory.frame);
    sightings(memory, memory.frame);
  }
}

/** The frame has been drawn with the list at `offset`: the host is told, and the app. */
function drawn<T>(
  memory: Memory<T>,
  frame: Frame<T>,
  offset: number,
  scroller: ViewHandle | null
) {
  const { keys, layout, pad, props } = frame;

  // By a distance, so that an animated scroll that is under way goes on.
  if (offset !== memory.host) {
    scroller?.scrollBy({ [axis(props)]: offset - memory.host });
  }

  if (!(props.data === memory.data || props.maintainScrollAtEnd)) {
    memory.pinned = false;
  }

  const [head] = range(layout, offset - pad, offset - pad);

  memory.anchor =
    head < keys.length
      ? { index: head, key: keys[head], start: layout.starts[head] }
      : undefined;
  memory.at = offset;
  memory.host = offset;
  memory.data = props.data;
  memory.frame = frame;
  memory.shown = near(frame, offset);
  memory.started = true;
  report(memory);
}

/** The host says where its view is. */
function scrolled<T>(
  memory: Memory<T>,
  event: ScrollEvent,
  app: Application,
  redraw: () => void
) {
  const { frame } = memory;
  const [to, end] = frame?.props.horizontal
    ? [event.x, event.maxX]
    : [event.y, event.maxY];

  frame?.props.onScroll?.(event, app);

  // Anywhere the list did not put it is somewhere it was scrolled to.
  memory.interacted ||= to !== memory.host;
  memory.at = to;
  memory.host = to;

  if (!frame) {
    return;
  }

  memory.pinned =
    end - to <= slack(frame) &&
    (Boolean(frame.props.maintainScrollAtEnd) || memory.pinned);

  const [first, last] = near(frame, to);

  // A sticky item moves with every scroll. The rest are drawn again only when the scroll
  // brings other items near.
  if (
    frame.props.stickyItemIndices?.length ||
    first !== memory.shown[0] ||
    last !== memory.shown[1]
  ) {
    redraw();
  } else {
    report(memory);
  }
}

/** What a ref on the list can do. It acts on the frame last drawn. */
function handle<T>(
  memory: Memory<T>,
  scroller: { current: ViewHandle | null },
  redraw: () => void
): ListHandle {
  const go = (frame: Frame<T>, to: number, animated?: boolean) => {
    const target = Math.min(Math.max(to, 0), frame.max);

    memory.pinned =
      Boolean(frame.props.maintainScrollAtEnd) &&
      frame.max - target <= slack(frame);

    if (animated) {
      // The host says where it is as it goes, and the list follows.
      scroller.current?.scrollTo({ [axis(frame.props)]: target, animated });
    } else {
      memory.at = target;
      redraw();
    }
  };
  /** Where an item starts, if the list has been drawn and has it. */
  const item = (index: number) => {
    const { frame } = memory;
    const start = frame?.layout.starts[index];

    return frame && start !== undefined
      ? { frame, start: start + frame.pad, size: frame.layout.sizes[index] }
      : undefined;
  };

  return {
    scrollIndexIntoView: ({ index, animated, offset }) => {
      const found = item(index);

      if (found) {
        const { frame, size, start } = found;
        const { along } = frame.viewport;

        go(
          frame,
          reveal(start, start + size, memory.at, along, offset),
          animated
        );
      }
    },
    scrollToEnd: ({ animated, offset = 0 } = {}) => {
      if (memory.frame) {
        go(memory.frame, memory.frame.max - offset, animated);
      }
    },
    scrollToIndex: ({ index, animated, offset = 0 }) => {
      const found = item(index);

      if (found) {
        go(found.frame, found.start - offset, animated);
      }
    },
    scrollToOffset: ({ animated, offset }) => {
      if (memory.frame) {
        go(memory.frame, offset, animated);
      }
    },
  };
}

/** Where the list comes to rest: `snapToOffsets` and the starts of `snapToIndices`. */
function snaps<T>({ layout, pad, props }: Frame<T>) {
  if (!(props.snapToIndices || props.snapToOffsets)) {
    return;
  }

  const starts = (props.snapToIndices ?? [])
    .filter((index) => index >= 0 && index < layout.starts.length)
    .map((index) => layout.starts[index] + pad);

  return [...new Set([...(props.snapToOffsets ?? []), ...starts])].sort(
    (a, b) => a - b
  );
}

interface CellProps<T> {
  /** Where it is across the list, and how long it is that way. */
  across: number;
  extent: number;
  hidden: boolean;
  horizontal: boolean;
  id: Key;
  index: number;
  item: T;
  /** Only for an item whose size is not given. */
  measure?: (id: Key, size: number) => void;
  renderItem: ListProps<T>["renderItem"];
  size?: number;
  start: number;
}

function Cell<T>(props: CellProps<T>) {
  const { extent, horizontal, id, measure, size, start } = props;

  return (
    <View
      onLayout={
        measure &&
        ((event: LayoutEvent) =>
          measure(id, horizontal ? event.width : event.height))
      }
      style={{
        position: "absolute",
        visibility: props.hidden ? "hidden" : "visible",
        ...(horizontal
          ? { left: start, top: props.across, height: extent, width: size }
          : { top: start, left: props.across, width: extent, height: size }),
      }}
    >
      {props.renderItem({ item: props.item, index: props.index })}
    </View>
  );
}

// An item renders again when it changes or moves, not whenever the list scrolls.
const Row = memo(Cell) as typeof Cell;

/** The items in or near view when the list is at `offset`, each where it goes. */
function cells<T>(
  memory: Memory<T>,
  frame: Frame<T>,
  offset: number,
  measure: (id: Key, size: number) => void
) {
  const { columns, keys, layout, pad, props } = frame;
  const { horizontal = false, itemSize, contentStyle: gaps } = props;
  const gutter =
    (horizontal ? gaps?.rowGap : gaps?.columnGap) ?? gaps?.gap ?? 0;
  const extent = (frame.across - (columns - 1) * gutter) / columns;
  const sticky = [...(props.stickyItemIndices ?? [])].sort((a, b) => a - b);
  const held = stuck(
    layout,
    sticky,
    offset - pad + (props.stickyItemOffset ?? 0)
  );
  const cell = (index: number, start: number) => (
    <Row
      across={layout.columns[index] * (extent + gutter)}
      extent={extent}
      // Until one item has been measured they are all drawn on top of each other.
      hidden={!(itemSize || memory.sizes.size)}
      horizontal={horizontal}
      id={keys[index]}
      index={index}
      item={props.data[index]}
      key={keys[index]}
      measure={itemSize ? undefined : measure}
      renderItem={props.renderItem}
      size={itemSize ? layout.sizes[index] : undefined}
      // The items are in a view of their own, inside the content's padding and border.
      start={start + pad - frame.lead}
    />
  );
  const [first, last] = near(frame, offset);
  const out: ReactNode[] = [];

  for (let index = first; index < last; index += 1) {
    if (index !== held?.index) {
      out.push(cell(index, layout.starts[index]));
    }
  }

  // Last, so that it is painted over the items that pass under it.
  if (held) {
    out.push(cell(held.index, held.start));
  }

  return out;
}

/**
 * A box in a row or a column is at least as long as what is in it unless it is told otherwise,
 * and what is in the list's box is as long as all its items.
 */
const shrinks = { minHeight: 0, minWidth: 0 } as const;

/** Fills its parent, whichever way that lays its children out. */
const fill = {
  alignSelf: "stretch",
  flexBasis: 0,
  flexGrow: 1,
  minHeight: 0,
  minWidth: 0,
} as const;

/** What a render knows once the list knows its own size. */
function framed<T>(
  props: ListProps<T>,
  placed: Pick<Frame<T>, "columns" | "keys" | "layout">,
  viewport: Frame<T>["viewport"]
): Frame<T> {
  const inset = insets(props.contentStyle);
  const [lead, trail, sides] = props.horizontal
    ? [inset.left, inset.right, inset.top + inset.bottom]
    : [inset.top, inset.bottom, inset.left + inset.right];
  const content = lead + placed.layout.length + trail;
  const room = Math.max(0, viewport.along - content);

  return {
    ...placed,
    across: Math.max(0, viewport.across - sides),
    content: content + room,
    lead,
    max: Math.max(0, content - viewport.along),
    pad: lead + (props.alignItemsAtEnd ? room : 0),
    props,
    viewport,
  };
}

/**
 * A list that renders only the items in or near view, so it can be as long as you like.
 *
 * ponytail: a change to the data, or to the size of a measured item, walks every item to place
 * them, a few milliseconds for a hundred thousand. Place only from the change on if that shows.
 */
export function List<T>(props: ListProps<T>) {
  const { horizontal = false } = props;
  const scroller = useRef<ViewHandle>(null);
  const [viewport, setViewport] = useState<Frame<T>["viewport"]>();
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [measured, remeasured] = useReducer((count: number) => count + 1, 0);
  const memory = useRef<Memory<T>>({
    at: props.initialScrollOffset ?? 0,
    data: props.data,
    edges: { end: -1, start: -1 },
    host: 0,
    interacted: false,
    pinned: Boolean(props.initialScrollAtEnd),
    seen: new Map(),
    shown: [0, 0],
    sizes: new Map(),
    started: false,
    total: 0,
    viewable: new Map(),
  }).current;
  const measure = useRef((id: Key, size: number) => {
    const before = memory.sizes.get(id);

    if (before !== size) {
      memory.total += size - (before ?? 0);
      memory.sizes.set(id, size);
      remeasured();
    }
  }).current;
  const placed = usePlaced(props, memory, measured);
  // Nothing is drawn until the list knows its own size, a frame after it first appears.
  const frame = viewport && framed(props, placed, viewport);
  const offset = frame ? settle(memory, frame) : 0;

  useLayoutEffect(() => {
    if (frame) {
      drawn(memory, frame, offset, scroller.current);
    }
  });
  useEffect(() => () => clearTimeout(memory.timer), [memory]);
  useImperativeHandle(props.ref, () => handle(memory, scroller, redraw), [
    memory,
  ]);

  const onLayout = useCallback(
    ({ height, width }: LayoutEvent) =>
      setViewport(
        horizontal
          ? { across: height, along: width }
          : { across: width, along: height }
      ),
    [horizontal]
  );
  const onScroll = useCallback(
    (event: ScrollEvent, app: Application) =>
      scrolled(memory, event, app, redraw),
    [memory]
  );

  // The view that scrolls is inside the list's own box, and fills it, so that a border or
  // padding on the box is not part of what scrolls.
  return (
    <View style={[shrinks, props.style]}>
      <View
        onLayout={onLayout}
        onScroll={onScroll}
        ref={scroller}
        snapToOffsets={frame && snaps(frame)}
        style={[
          fill,
          horizontal ? { overflowX: "scroll" } : { overflowY: "scroll" },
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
                : { flexShrink: 0, height: frame.content },
            ]}
          >
            {/* The items' own view, so that they are placed from inside the padding and border. */}
            <View style={fill}>{cells(memory, frame, offset, measure)}</View>
          </View>
        ) : null}
      </View>
    </View>
  );
}

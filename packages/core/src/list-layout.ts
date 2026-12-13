// Where a list's items are, and which of them a view of it shows. No React and no host in here:
// `bun run test` covers it.

/** Where every item is. "Along" is the way the list scrolls. */
export interface Layout {
  /** The column each item is in. */
  columns: Uint16Array;
  /** How far the items up to and including each one reach along the list. Never decreases. */
  ends: Float64Array;
  /** How long the content is. */
  length: number;
  sizes: Float64Array;
  /** Where each item starts along the list. Never decreases. */
  starts: Float64Array;
}

/**
 * The parts of a list's `contentStyle` that the list works into where its items go. They are
 * plain pixels, so that it can.
 */
export interface Spacing {
  borderBottomWidth?: number;
  borderLeftWidth?: number;
  borderRightWidth?: number;
  borderTopWidth?: number;
  borderWidth?: number;
  columnGap?: number;
  gap?: number;
  padding?: number;
  paddingBlock?: number;
  paddingBottom?: number;
  paddingInline?: number;
  paddingLeft?: number;
  paddingRight?: number;
  paddingTop?: number;
  rowGap?: number;
}

/** How far in from each edge of the content its items are: its padding and its border. */
export function insets(style: Spacing = {}) {
  const { borderWidth = 0, padding = 0 } = style;
  const { paddingBlock = padding, paddingInline = padding } = style;

  return {
    bottom:
      (style.paddingBottom ?? paddingBlock) +
      (style.borderBottomWidth ?? borderWidth),
    left:
      (style.paddingLeft ?? paddingInline) +
      (style.borderLeftWidth ?? borderWidth),
    right:
      (style.paddingRight ?? paddingInline) +
      (style.borderRightWidth ?? borderWidth),
    top:
      (style.paddingTop ?? paddingBlock) +
      (style.borderTopWidth ?? borderWidth),
  };
}

/** When an item counts as viewable. With neither threshold, any part of it showing does. */
export interface ViewabilityConfig {
  /** How much of the item must show, from 0 to 100. */
  itemVisiblePercentThreshold?: number;
  /** How long, in milliseconds, an item must stay viewable before it is reported. */
  minimumViewTime?: number;
  /**
   * How much of the list's view the item must cover, from 0 to 100. An item that shows whole
   * counts however little it covers. It replaces `itemVisiblePercentThreshold`.
   */
  viewAreaCoveragePercentThreshold?: number;
  /** Nothing is reported until the list has been scrolled. */
  waitForInteraction?: boolean;
}

/**
 * Lays `count` items out. Each goes in the shortest column, the first of them when several
 * are as short, so one column is a plain list and more are a masonry.
 */
export function place(
  count: number,
  size: (index: number) => number,
  columns = 1,
  gap = 0
): Layout {
  const layout: Layout = {
    columns: new Uint16Array(count),
    ends: new Float64Array(count),
    length: 0,
    sizes: new Float64Array(count),
    starts: new Float64Array(count),
  };
  const reach = new Float64Array(Math.max(1, columns));

  for (let index = 0; index < count; index += 1) {
    let column = 0;

    for (let other = 1; other < reach.length; other += 1) {
      if (reach[other] < reach[column]) {
        column = other;
      }
    }

    // The first item in each column has no gap before it.
    const start = index < reach.length ? 0 : reach[column] + gap;

    layout.columns[index] = column;
    layout.starts[index] = start;
    layout.sizes[index] = size(index);
    reach[column] = start + layout.sizes[index];
    layout.length = Math.max(layout.length, reach[column]);
    layout.ends[index] = layout.length;
  }

  return layout;
}

/** How many of `values`, which never decrease, are below `limit`, or `upTo` it. */
function below(values: Float64Array, limit: number, upTo: boolean) {
  let low = 0;
  let high = values.length;

  while (low < high) {
    const middle = Math.floor((low + high) / 2);

    if (values[middle] < limit || (upTo && values[middle] === limit)) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low;
}

/**
 * The items that may show between `from` and `to`: the first, and one past the last. In a
 * masonry a few of them may not, where a short item sits beside a long one that does.
 */
export function range(layout: Layout, from: number, to: number) {
  return [below(layout.ends, from, true), below(layout.starts, to, false)];
}

/** Whether the item at `start` counts as viewable in a view of `from` to `to`. */
export function viewable(
  start: number,
  size: number,
  from: number,
  to: number,
  {
    itemVisiblePercentThreshold: part = 0,
    viewAreaCoveragePercentThreshold: area,
  }: ViewabilityConfig = {}
) {
  const shown = Math.min(start + size, to) - Math.max(start, from);

  if (shown <= 0) {
    return false;
  }

  if (shown >= size) {
    return true;
  }

  return area === undefined
    ? (100 * shown) / size >= part
    : (100 * shown) / (to - from) >= area;
}

/**
 * The sticky item that is held at `at`, and where it is drawn: at `at`, until the next sticky
 * item reaches it and pushes it out. `sticky` is in ascending order.
 */
export function stuck(layout: Layout, sticky: readonly number[], at: number) {
  let held = -1;

  // An index past the end has no start, which is not below anything.
  while (layout.starts[sticky[held + 1]] <= at) {
    held += 1;
  }

  if (held < 0) {
    return;
  }

  const index = sticky[held];
  const next = layout.starts[sticky[held + 1]] ?? Number.POSITIVE_INFINITY;

  return { index, start: Math.min(at, next - layout.sizes[index]) };
}

/**
 * Where a view `viewport` long that is at `offset` goes to show what spans `start` to `end`
 * with `margin` around it: nowhere if it does, otherwise the least that shows all of it, or its
 * start if it is too long to fit.
 */
export function reveal(
  start: number,
  end: number,
  offset: number,
  viewport: number,
  margin = 0
) {
  if (start - margin < offset || end - start + margin * 2 > viewport) {
    return start - margin;
  }

  if (end + margin > offset + viewport) {
    return end + margin - viewport;
  }

  return offset;
}

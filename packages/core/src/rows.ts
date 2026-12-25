/** Which rows of a list are made: a part of `list.tsx` that needs no React and no host. */

type Key = string | number
type KeyOf = ((index: number) => Key) | undefined

/** What the host says of a list: the row that is to be its first before a frame, and all after. */
export interface RowsEvent {
  /** How many rows have been put before the first since the list was made, as the host has it. */
  before: number
  count: number
  end?: number
  focused?: number | null
  height?: number
  start: number
  tail?: boolean
}

/** Where a list is among its rows. */
export interface Place {
  /** How many rows have been put before the first since the list was made. */
  before: number
  count: number
  /** The row that has the keyboard, which it would lose if it were no longer made, and its key. */
  focused?: number
  held?: Key
  /** What tells the row at `start` from the others, and the one after it. */
  key?: Key
  next?: Key
  /** How many rows are made on either side of `start`. */
  reach: number
  /** The first row that shows, or one a little before it. */
  start: number
  /** Whether it is at its end, and stays there as rows come. */
  tail: boolean
}

/** Rows are made this many at a time, so that a list renders once in so many rows gone by. */
const STEP = 8
/** How far from where it was a row is looked for. */
const LOOK = 1000

const down = (rows: number) => Math.floor(rows / STEP) * STEP
const up = (rows: number) => Math.ceil(rows / STEP) * STEP

/** `last`, if this changes nothing in it, so that React has nothing to do. */
function changed(last: Place, change: Partial<Place>, keyOf: KeyOf): Place {
  const place = {
    ...last,
    ...change,
  }

  for (const [name, index] of [
    ['held', place.focused ?? -1],
    ['key', place.start],
    ['next', place.start + 1],
  ] as const) {
    place[name] = index >= 0 && index < place.count ? keyOf?.(index) : undefined
  }

  // A count or a height that is no number is the same as before, and not a reason to go on forever.
  return Object.entries(place).every(([name, value]) =>
    Object.is(last[name as keyof Place], value)
  )
    ? last
    : place
}

/** Where a list is as it is made. */
export const begin = (
  count: number,
  tail: boolean,
  reach: number,
  keyOf: KeyOf
) =>
  changed(
    {
      before: 0,
      count,
      reach: up(reach),
      start: tail ? count : 0,
      tail,
    },
    {},
    keyOf
  )

/**
 * How many more rows there are before the one the list was at. It is known by its key, and if there
 * are as many rows as before by that of the row after it too: rows that are sorted go their own
 * ways, and take the list nowhere.
 * ponytail: it is looked for where it would be if all that came or went did so before it, and then
 * a thousand rows either way. A list whose row is further off, or gone, stays at the same index.
 * Have the app say how many rows it put there if that is ever not enough.
 */
function moved(
  { count: had, key, next, start }: Place,
  count: number,
  keyOf: KeyOf
) {
  const is = (index: number) =>
    index >= 0 &&
    index < count &&
    keyOf?.(index) === key &&
    (next === undefined ||
      count !== had ||
      (index + 1 < count && keyOf?.(index + 1) === next))

  if (key === undefined || is(start)) {
    return 0
  }
  if (is(start + count - had)) {
    return count - had
  }

  for (let by = 1; by <= LOOK; by += 1) {
    if (is(start + by)) {
      return by
    }
    if (is(start - by)) {
      return -by
    }
  }

  return 0
}

/** Where a list is now that its rows are these. */
export function kept(last: Place, count: number, keyOf: KeyOf) {
  const by = moved(last, count, keyOf)
  const { focused, held } = last
  const start = last.start + (last.tail ? count - last.count : by)

  return changed(
    last,
    {
      before: last.before + by,
      count,
      // It may be on the other side of what has come or gone.
      focused:
        focused === undefined
          ? undefined
          : focused +
            moved(
              { ...last, key: held, next: undefined, start: focused },
              count,
              keyOf
            ),
      start: Math.max(0, Math.min(start, count)),
    },
    keyOf
  )
}

/**
 * Where a list is by what the host says of it. The host may not have the rows yet that it was last
 * rendered with. `fit` is how many rows to make on either side when so many fill this height.
 */
export function hear(
  last: Place,
  event: RowsEvent,
  keyOf: KeyOf,
  fit: (height: number, shown: number) => number
) {
  const { end = 0, focused, height = 0, start, tail = last.tail } = event
  const by = last.before - event.before
  const need = end > start ? up(fit(height, end - start)) : last.reach
  const change: Partial<Place> = {
    // A row more or less that shows is no reason to render.
    reach:
      need > last.reach || need < last.reach - 2 * STEP ? need : last.reach,
    start: down(Math.max(0, start + (tail ? last.count - event.count : by))),
    tail,
  }

  if (focused !== undefined) {
    change.focused = focused === null ? undefined : focused + by
  }

  return changed(last, change, keyOf)
}

/** The rows to make. */
export function around({ count, focused, reach, start }: Place) {
  const from = Math.max(0, start - reach)
  const to = Math.min(count, start + STEP + reach)
  const indexes = Array.from(
    {
      length: Math.max(0, to - from),
    },
    (_, index) => from + index
  )

  if (focused !== undefined && focused >= 0 && focused < from) {
    return [focused, ...indexes]
  }

  return focused !== undefined && focused >= to && focused < count
    ? [...indexes, focused]
    : indexes
}

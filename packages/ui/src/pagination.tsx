import type { ViewProps } from '@react-gpui/core'
import { View } from '@react-gpui/core'

/** The buttons that go from page to page, for a screen reader to find. `paginate` says which. */
export function Pagination(props: ViewProps) {
  return <View aria-label="Pagination" role="Navigation" {...props} />
}

/** A page, or the pages between two others that are not shown. */
export type PaginationItem =
  | { page: number; type: 'page' }
  | { from: number; to: number; type: 'ellipsis' }

export interface PaginationPages {
  /** What to show, in order. There is none if there is only one page. */
  items: PaginationItem[]
  /** The page after this one, unless this is the last. */
  next?: number
  /** The page it is on, which is one there is. */
  page: number
  /** The page before this one, unless this is the first. */
  previous?: number
}

export interface PaginateOptions {
  /** The page it is on, from 1. */
  page: number
  /** How many pages there are. */
  total: number
  /**
   * How many items to show at most, which is 5 or more.
   * @default 7
   */
  visible?: number
}

/**
 * Which pages to show when there are too many for all of them: the first, the last, and those
 * around the one it is on.
 */
export function paginate({
  page: wanted,
  total: pages,
  visible = 7,
}: PaginateOptions): PaginationPages {
  const total = Math.max(1, Math.floor(pages) || 1)
  const page = Math.min(Math.max(1, Math.floor(wanted) || 1), total)
  const range = (first: number, last: number): PaginationItem[] =>
    Array.from({ length: last - first + 1 }, (_, index) => ({
      page: first + index,
      type: 'page',
    }))
  const ends = {
    next: page < total ? page + 1 : undefined,
    page,
    previous: page > 1 ? page - 1 : undefined,
  }
  const most = Math.max(5, Math.floor(visible) || 5)

  if (total <= most) {
    return { ...ends, items: total > 1 ? range(1, total) : [] }
  }

  // The first, the last and what is between two gaps, or at one end as much without one of them,
  // so that there are as many wherever it is.
  const beside = Math.floor((most - 5) / 2)
  const from = Math.max(2, Math.min(page - beside, total - most + 3))
  const to = Math.min(total - 1, Math.max(page + beside, most - 2))
  // One page takes no more room than saying that it is missing.
  const gap = (first: number, last: number): PaginationItem[] =>
    first < last
      ? [{ from: first, to: last, type: 'ellipsis' }]
      : range(first, last)

  return {
    ...ends,
    items: [
      ...range(1, 1),
      ...gap(2, from - 1),
      ...range(from, to),
      ...gap(to + 1, total - 1),
      ...range(total, total),
    ],
  }
}

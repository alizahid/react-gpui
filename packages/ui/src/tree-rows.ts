/** Which rows a tree has: a part of `tree.tsx` that needs no React and no host. */

/** What the tree reads of an item. Whatever else is in it is the app's. */
export interface TreeNode {
  /** What is inside it. One with a list can be opened, if there is nothing in the list yet too. */
  children?: readonly this[]
  /** Turns it off: it is not pressed, opened or selected, and the keyboard goes past it. */
  disabled?: boolean
  /** What tells it from every other item of the tree. */
  id: string
}

/** An item that can be scrolled to: one that is in nothing that is closed. */
export interface Row<Item> {
  /** Whether it can be opened. */
  branch: boolean
  /** How many there are in what it is in. */
  count: number
  /** How many items it is in. */
  depth: number
  item: Item
  open: boolean
  /** Where it is among those, from 1. */
  position: number
}

/**
 * The items that show, each with what is in it below it.
 * ponytail: all are gone through for one that opens or closes, which is 14 ms for 100,000 that are
 * open at once. Put in and take out only what is in that one if that is ever too slow.
 */
export function flatten<Item extends TreeNode>(
  items: readonly Item[],
  open: ReadonlySet<string>
) {
  const rows: Row<Item>[] = []
  const add = (siblings: readonly Item[], depth: number) => {
    const count = siblings.length

    for (let at = 0; at < count; at += 1) {
      const item = siblings[at]
      const { children } = item
      // JSON may have a null for none.
      const branch = Boolean(children)
      const opens = branch && open.has(item.id)

      rows.push({
        branch,
        count,
        depth,
        item,
        open: opens,
        position: at + 1,
      })

      if (children && opens) {
        add(children, depth + 1)
      }
    }
  }

  add(items, 0)

  return rows
}

/** The row of an item, looked for from `near` on both ways. Below zero there is none. */
export function seek(rows: Row<TreeNode>[], id: string, near: number) {
  for (let by = 0; by < rows.length || by <= near; by += 1) {
    if (rows[near + by]?.item.id === id) {
      return near + by
    }
    if (rows[near - by]?.item.id === id) {
      return near - by
    }
  }

  return -1
}

/** The first row that is not turned off from `index` on, down or with a `by` below zero up. */
export function next(rows: Row<TreeNode>[], index: number, by: 1 | -1) {
  for (let at = index; at >= 0 && at < rows.length; at += by) {
    if (!rows[at].item.disabled) {
      return at
    }
  }

  return -1
}

/** The nearest row that this one is in and that is not turned off. */
export function outer(rows: Row<TreeNode>[], index: number) {
  let { depth } = rows[index]

  for (let at = index - 1; at >= 0; at -= 1) {
    if (rows[at].depth < depth) {
      ;({ depth } = rows[at])

      if (!rows[at].item.disabled) {
        return at
      }
    }
  }

  return -1
}

/** The first row in this one that is not turned off. */
export function inner(rows: Row<TreeNode>[], index: number) {
  const { depth } = rows[index]

  for (let at = index + 1; rows[at]?.depth > depth; at += 1) {
    if (rows[at].depth === depth + 1 && !rows[at].item.disabled) {
      return at
    }
  }

  return -1
}

/** The rows beside this one that are in the same item, itself too. */
export function beside<Item>(rows: Row<Item>[], index: number) {
  const { depth } = rows[index]
  let start = index
  let end = index

  while (rows[start - 1]?.depth >= depth) {
    start -= 1
  }
  while (rows[end]?.depth >= depth) {
    end += 1
  }

  return rows.slice(start, end).filter((row) => row.depth === depth)
}

/**
 * Where the row at `index` of `last` is among these. If it is in something that was closed it is
 * that, and if it is gone the next one that is still there, or else the one before.
 */
export function kept(
  last: Row<TreeNode>[],
  index: number,
  rows: Row<TreeNode>[]
) {
  if (index < 0) {
    return -1
  }

  const same = seek(rows, last[index].item.id, index)

  if (same >= 0) {
    return same
  }

  const places = new Map(rows.map(({ item }, at) => [item.id, at]))
  const there = (at: number) => {
    const place = places.get(last[at].item.id) ?? -1

    return rows[place]?.item.disabled ? -1 : place
  }

  for (let at = outer(last, index); at >= 0; at = outer(last, at)) {
    const place = there(at)

    if (place >= 0 && !rows[place].open) {
      return place
    }
  }
  for (let at = index + 1; at < last.length; at += 1) {
    if (there(at) >= 0) {
      return there(at)
    }
  }
  for (let at = index - 1; at >= 0; at -= 1) {
    if (there(at) >= 0) {
      return there(at)
    }
  }

  return next(rows, 0, 1)
}

/** What an item is in, from the outside in. Nothing if there is no such item. */
export function pathTo(
  items: readonly TreeNode[],
  id: string
): string[] | undefined {
  for (const item of items) {
    if (item.id === id) {
      return []
    }

    const path = item.children && pathTo(item.children, id)

    if (path) {
      return [item.id, ...path]
    }
  }
}

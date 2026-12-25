// What is where in a dock, as plain data, and what becomes of it. The rules are those of
// gpui-base's `PaneTree`: nothing empty stays, one that is alone in a split takes its place, and a
// split in another that goes the same way is part of it.

export type DockEdge = 'top' | 'right' | 'bottom' | 'left'

/** Panels in one place, each with a tab, of which one shows. */
export interface DockTabs {
  /** The `id`s of its panels, in the order of their tabs. */
  panels: string[]
  /** The `id` of the one that shows. Without it, that is the first. */
  selected?: string
  /**
   * How much of the split it is in it takes, next to the `weight` of the others there.
   * @default 1
   */
  weight?: number
}

/** Groups of tabs beside each other, or splits of their own. */
export interface DockSplit {
  /** What it is split into, from the left or from the top. */
  children: DockNode[]
  /** `horizontal` has them side by side, and `vertical` one above the other. */
  orientation: 'horizontal' | 'vertical'
  /**
   * How much of the split it is in it takes, next to the `weight` of the others there.
   * @default 1
   */
  weight?: number
}

export type DockNode = DockSplit | DockTabs

/** What is at one side of the dock. Its `size` is in pixels, which it keeps as the window changes. */
export type DockSide = DockNode & {
  /**
   * Whether it is there. `false` puts it away, with all that is in it.
   * @default true
   */
  open?: boolean
  size: number
}

/** All of a dock: what is in the middle, and at its sides. It is plain JSON, to be stored. */
export interface DockLayout {
  /** At the bottom, between the sides. */
  bottom?: DockSide
  center?: DockNode
  left?: DockSide
  right?: DockSide
}

/** Where in a dock to put a panel. */
export interface DockPlace {
  /**
   * Which tab of the group it goes in front of, counted from 0 as they are now. Without it, it is
   * the last.
   */
  index?: number
  /** A panel of the group it goes to. Without one, that is the first in the middle of the dock. */
  panel?: string
  /** Splits that group and goes on this side of it, and not among its tabs. */
  side?: DockEdge
}

const regions = ['center', 'left', 'right', 'bottom'] as const

/** The layout with what is in each part of it changed. A part with nothing left is gone. */
function change(
  layout: DockLayout,
  edit: (node: DockNode) => DockNode | undefined
): DockLayout {
  const next: Record<string, unknown> = { ...layout }

  for (const region of regions) {
    const was = layout[region]
    const now = was && edit(was)

    if (now !== was) {
      const { open, size } = was as DockSide

      next[region] = now && { ...now, open, size }
    }
  }

  return regions.every((region) => next[region] === layout[region])
    ? layout
    : next
}

/** What is left of a node with only the panels that are `kept`. It is the same one if all is. */
function trim(
  node: DockNode,
  kept: (panel: string) => boolean = () => true
): DockNode | undefined {
  if ('panels' in node) {
    const { selected = node.panels[0] } = node
    const panels = node.panels.filter(kept)

    if (panels.length === node.panels.length && panels.includes(selected)) {
      return node
    }

    // The one after it takes its place, or the last.
    const next = node.panels
      .slice(node.panels.indexOf(selected))
      .find((panel) => panels.includes(panel))

    return panels.length
      ? { ...node, panels, selected: next ?? panels.at(-1) }
      : undefined
  }

  const children = node.children.flatMap((child) => {
    const left = trim(child, kept)

    if (!left || 'panels' in left || left.orientation !== node.orientation) {
      return left ?? []
    }

    const whole = left.children.reduce((sum, { weight = 1 }) => sum + weight, 0)

    return left.children.map((inner) => ({
      ...inner,
      weight: ((left.weight ?? 1) * (inner.weight ?? 1)) / whole,
    }))
  })

  if (children.length < 2) {
    return children[0] && { ...children[0], weight: node.weight }
  }

  return children.length === node.children.length &&
    children.every((child, at) => child === node.children[at])
    ? node
    : { ...node, children }
}

/** The layout with one of its nodes, which is known by being that object, in place of another. */
export function replace(
  layout: DockLayout,
  was: DockNode,
  now: DockNode
): DockLayout {
  const swap = (node: DockNode): DockNode => {
    if (node === was) {
      return now
    }

    return 'panels' in node
      ? node
      : { ...node, children: node.children.map(swap) }
  }

  return change(layout, (node) => trim(swap(node)))
}

const groupsOf = (node?: DockNode): DockTabs[] => {
  if (!node) {
    return []
  }

  return 'panels' in node ? [node] : node.children.flatMap(groupsOf)
}

/** The group a panel is in, if the layout has it. */
const around = (layout: DockLayout, panel?: string) =>
  regions
    .flatMap((region) => groupsOf(layout[region]))
    .find(({ panels }) => panels.some((other) => other === panel))

/** Puts panels at the end of the first group in the middle, and shows the last of them. */
function add(layout: DockLayout, panels: string[]): DockLayout {
  const [group] = groupsOf(layout.center)

  return group
    ? replace(layout, group, {
        ...group,
        panels: [...group.panels, ...panels],
        selected: panels.at(-1),
      })
    : { ...layout, center: { panels } }
}

/** The layout with these panels in it, once each, and no others. It is the same one if it has. */
export function fit(layout: DockLayout, ids: string[]): DockLayout {
  const left = new Set(ids)
  const kept = change(layout, (node) =>
    trim(node, (panel) => left.delete(panel))
  )

  return left.size ? add(kept, [...left]) : kept
}

/**
 * The layout with a panel where a drag could have put it, and shown there: among the tabs of the
 * group another panel is in, or in a group of its own beside that. For a menu or a key, which
 * have no other way to do what a drag does.
 */
export function moveDockPanel(
  layout: DockLayout,
  id: string,
  { index, panel, side }: DockPlace = {}
): DockLayout {
  if (panel === id) {
    return layout
  }

  // With the one that moves among them, as `index` counts them.
  const before = around(layout, panel)?.panels.slice(0, index)
  const rest = change(layout, (node) => trim(node, (other) => other !== id))
  const group = around(rest, panel)

  if (!(group && before)) {
    return add(rest, [id])
  }

  const { panels, selected, weight } = group

  if (side) {
    const pair: DockNode[] = [{ panels, selected }, { panels: [id] }]

    return selectDockPanel(
      replace(rest, group, {
        children: side === 'left' || side === 'top' ? pair.reverse() : pair,
        orientation:
          side === 'left' || side === 'right' ? 'horizontal' : 'vertical',
        weight,
      }),
      id
    )
  }

  const at = before.filter((other) => other !== id).length

  return selectDockPanel(
    replace(rest, group, {
      ...group,
      panels: [...panels.slice(0, at), id, ...panels.slice(at)],
    }),
    id
  )
}

/** The layout with a panel shown: its tab is selected, and the side it is in open. */
export function selectDockPanel(layout: DockLayout, id: string): DockLayout {
  const group = around(layout, id)

  if (!group) {
    return layout
  }

  const next = replace(layout, group, { ...group, selected: id })

  for (const side of ['left', 'right', 'bottom'] as const) {
    const at = next[side]

    if (
      at?.open === false &&
      groupsOf(at).some(({ panels }) => panels.includes(id))
    ) {
      next[side] = { ...at, open: true }
    }
  }

  return next
}

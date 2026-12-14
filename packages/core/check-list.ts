// The list's self-check: the real component and reconciler, against a stand-in for the host that
// lays the list out and scrolls it as the host does. `bun check-list.ts` runs a sample of the
// prop combinations, `bun check-list.ts all` every one, and `bun check-list.ts 123` one of them.

import assert from 'node:assert/strict'
import { createElement, createRef, StrictMode, useState } from 'react'

// --- The stand-in host ---

interface Node {
  children: number[]
  id: number
  props: {
    events?: string[]
    snapToOffsets?: number[]
    style?: unknown[]
  } & Record<string, unknown>
}

interface Item {
  id?: number
  key?: string
  /** What `keyExtractor` goes by, for items with no `key` or `id`. */
  own?: string
  size: number
  tag: number
}

type Key = string | number

const nodes = new Map<number, Node>([
  [
    0,
    {
      children: [],
      id: 0,
      props: {},
    },
  ],
])
const laid = new Map<number, string>()
const errors: string[] = []
const host = {
  box: {
    height: 400,
    width: 300,
  },
  commits: 0,
  glide: undefined as
    | {
        from: number
        step: number
        to: number
      }
    | undefined,
  horizontal: false,
  offset: 0,
  /** Device pixels to a pixel: the host's furthest scroll is a whole number of them. */
  scale: 2,
  told: 0,
  /** The sizes the list has been told its items are, by their keys: what it has to go on. */
  sizes: new Map<Key, number>(),
  keyOf: (_tag: number): Key | undefined => undefined,
}

/** A view's style as the host is sent it, by the names it is written with. */
function styleOf(node?: Node) {
  const sent: Record<string, Record<string, string> | string> = Object.assign(
    {},
    ...(node?.props.style ?? []).map(
      (entry) =>
        (
          entry as {
            d?: object
          }
        ).d
    )
  )
  const px = (value?: string) =>
    value === undefined ? undefined : Number.parseFloat(value)
  const [size, inset, least] = [sent.size, sent.inset, sent.min_size].map(
    (fields) => (typeof fields === 'object' ? fields : {})
  )

  return {
    height: px(size.height),
    left: px(inset.left),
    minHeight: px(least.height),
    minWidth: px(least.width),
    top: px(inset.top),
    visibility: String(sent.visibility).toLowerCase(),
    width: px(size.width),
  }
}

function drop(id: number) {
  for (const child of nodes.get(id)?.children ?? []) {
    drop(child)
  }

  nodes.delete(id)
  laid.delete(id)
}

function detach(child: number) {
  for (const node of nodes.values()) {
    node.children = node.children.filter((id) => id !== child)
  }
}

const commands: Record<string, (...args: never[]) => void> = {
  append: (parent: number, child: number) => {
    detach(child)
    nodes.get(parent)?.children.push(child)
  },
  create: (id: number) =>
    nodes.set(id, {
      children: [],
      id,
      props: {},
    }),
  insert: (parent: number, child: number, before: number) => {
    detach(child)

    const { children } = nodes.get(parent) as Node

    children.splice(children.indexOf(before), 0, child)
  },
  props: (id: number, props: Node['props']) => {
    ;(nodes.get(id) as Node).props = props
  },
  remove: (_parent: number, child: number) => {
    detach(child)
    drop(child)
  },
}

function scrollTo(payload: {
  animated?: boolean
  by?: boolean
  x?: number
  y?: number
}) {
  const to = host.horizontal ? payload.x : payload.y

  if (to === undefined) {
    return
  }

  if (payload.by) {
    host.offset = Math.fround(host.offset + to)
    host.glide &&= {
      ...host.glide,
      from: host.glide.from + to,
      to: host.glide.to + to,
    }
  } else if (payload.animated) {
    host.glide = {
      from: host.offset,
      step: 0,
      to,
    }
  } else {
    host.glide = undefined
    host.offset = Math.fround(to)
  }
}

;(globalThis as Record<string, unknown>).__host = (
  op: string,
  payload?: string
) => {
  const data = payload === undefined ? undefined : JSON.parse(payload)

  if (op === 'runtime') {
    return JSON.stringify({
      platform: 'macos',
      theme: 'dark',
    })
  }

  if (op === 'commit') {
    host.commits += 1

    for (const [command, ...args] of data as [string, ...never[]]) {
      commands[command]?.(...args)
    }
  } else if (op === 'scroll') {
    scrollTo(data)
  }
}

const console_ = console.error

console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '))

const { List } = await import('./src/list')
const { render } = await import('./src/reconciler')

const dispatch = (events: unknown) =>
  (
    globalThis as unknown as {
      __dispatch: (kind: string, payload: string) => void
    }
  ).__dispatch('event', JSON.stringify(events))

/** The parts of the list in the host's tree. */
function parts() {
  const scroller = [...nodes.values()].find((node) =>
    node.props.events?.includes('scroll')
  )
  const content = nodes.get(scroller?.children[0] ?? -1)
  const items = nodes.get(content?.children[0] ?? -1)
  const inside = (items?.children ?? []).map((id) => nodes.get(id) as Node)
  // The header, the footer and what is shown for no items say which they are.
  const slot = (node: Node) => nodes.get(node.children[0])?.props.slot

  return {
    cells: inside.filter((node) => slot(node) === undefined),
    content,
    ends: inside.filter((node) => slot(node) !== undefined),
    scroller,
  }
}

const along = () => (host.horizontal ? host.box.width : host.box.height)
const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max)

/** The furthest the host lets the list scroll. */
function reach() {
  const style = styleOf(parts().content)
  const length = Number((host.horizontal ? style.width : style.height) ?? 0)

  return Math.max(0, Math.round((length - along()) * host.scale) / host.scale)
}

const moved = (id: number) => ({
  animated: Boolean(host.glide),
  id,
  maxX: host.horizontal ? reach() : 0,
  maxY: host.horizontal ? 0 : reach(),
  type: 'scroll',
  x: host.horizontal ? host.offset : 0,
  y: host.horizontal ? 0 : host.offset,
})

/** How big the host lays a view out: the list's box, or an item around what it renders. */
function sizeOf(node: Node, scroller?: Node) {
  if (node === scroller) {
    return host.box
  }

  const [own, inner] = [styleOf(node), styleOf(nodes.get(node.children[0]))]
  const least = (size: number | string, min?: number | string) =>
    Math.max(Number(size), Number(min ?? 0))

  return {
    height: least(own.height ?? inner.height ?? 0, own.minHeight),
    width: least(own.width ?? inner.width ?? 0, own.minWidth),
  }
}

/** One frame: what the host finds out as it lays the tree out, for the list to hear after it. */
function frame() {
  const { cells, ends, scroller } = parts()
  const events: unknown[] = []

  for (const node of scroller ? [scroller, ...cells, ...ends] : []) {
    const size = sizeOf(node, scroller)

    if (
      node.props.events?.includes('layout') &&
      laid.get(node.id) !== JSON.stringify(size)
    ) {
      laid.set(node.id, JSON.stringify(size))
      events.push({
        id: node.id,
        type: 'layout',
        ...size,
      })

      const key = host.keyOf(Number(nodes.get(node.children[0])?.props.tag))

      if (node !== scroller && key !== undefined) {
        host.sizes.set(key, Number(host.horizontal ? size.width : size.height))
      }
    }
  }

  host.offset = Math.fround(clamp(host.offset, reach()))

  if (scroller && host.offset !== host.told) {
    host.told = host.offset
    events.push(moved(scroller.id))
  }

  return events
}

/** A move over a few frames goes on a step, and the list hears of it there and then. */
function advance() {
  const { scroller } = parts()

  if (!(host.glide && scroller)) {
    host.glide = undefined

    return false
  }

  const { from, to } = host.glide

  host.glide.step += 0.25
  host.offset = Math.fround(
    from + (clamp(to, reach()) - from) * (1 - (1 - host.glide.step) ** 3)
  )

  const done = host.glide.step >= 1

  tell(scroller.id)

  // The move is over, and JavaScript is told so, where the view stopped.
  if (done) {
    host.glide = undefined
    dispatch(moved(scroller.id))
  }

  return true
}

function tell(id: number) {
  const at = Math.fround(clamp(host.offset, reach()))

  if (at !== host.told) {
    host.told = at
    host.offset = at
    dispatch(moved(id))
  }
}

const idle = async () => {
  for (let turn = 0; turn < 3; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

let slowest = 0

/** Frames go by until one changes nothing. */
async function settle() {
  for (let turn = 0; turn < 40; turn += 1) {
    await idle()

    const before = host.commits
    const events = frame()

    if (events.length) {
      dispatch(events)
    }

    await idle()

    const gliding = advance()

    await idle()

    if (!(events.length || gliding) && host.commits === before) {
      slowest = Math.max(slowest, turn)

      return
    }
  }

  throw new Error('the list is still changing after 40 frames')
}

/** The wheel: the host moves the view inside the content as last laid out, and says so at once. */
function wheel(by: number) {
  const { scroller } = parts()

  host.glide = undefined
  host.offset = Math.fround(clamp(host.offset + by, reach()))

  if (scroller) {
    tell(scroller.id)
  }
}

/** The wheel has gone quiet: the host sets off for the nearest snap offset. */
function rest() {
  const listed = parts().scroller?.props.snapToOffsets ?? []
  // A view that snaps can rest at its start and at its end too.
  const snaps = listed.length ? [...listed, 0, reach()] : []
  const to = snaps.reduce<number | undefined>(
    (best, snap) =>
      best === undefined ||
      Math.abs(snap - host.offset) < Math.abs(best - host.offset)
        ? snap
        : best,
    undefined
  )

  if (to !== undefined && Math.abs(to - host.offset) > 0.5) {
    host.glide = {
      from: host.offset,
      step: 0,
      to,
    }
  }
}

// --- What should be on screen, worked out apart from the list ---

interface Inset {
  bottom: number
  left: number
  right: number
  top: number
}

interface World {
  data: Item[]
  gaps: {
    column: number
    row: number
  }
  inset: Inset
  log: {
    end: number[]
    start: number[]
    viewable: Map<
      Key,
      {
        index: number
        item: Item
      }
    >
  }
  mode: 'fixed' | 'function' | 'measured'
  /** The combination's name, for a failure. */
  name: string
  props: Record<string, unknown> & {
    alignItemsAtEnd?: boolean
    horizontal?: boolean
    initialScrollAtEnd?: boolean
    initialScrollIndex?: number
    initialScrollOffset?: number
    itemSize?: unknown
    maintainScrollAtEnd?: boolean
    maintainScrollAtEndThreshold?: number
    maintainVisibleContentPosition?: boolean
    masonryColumns?: number
    snapToIndices?: number[]
    snapToOffsets?: number[]
    stickyItemIndices?: number[]
    stickyItemOffset?: number
  }
  /** How long an item really is. */
  sizer: (item: Item) => number
}

const keyOf = (item: Item, index: number): Key =>
  item.key ?? item.id ?? item.own ?? index

/** Something for the header, the footer or no items, of a size, and the size of one. */
const slot = (name: string, size: number) =>
  createElement('view', {
    slot: name,
    style: {
      height: size,
      width: size,
    },
  })
const slotted = (element: unknown) =>
  Number(
    (
      element as
        | {
            props?: {
              style?: {
                height?: number
              }
            }
          }
        | undefined
    )?.props?.style?.height ?? 0
  )

const sizeA = (item: Item) => item.size
const sizeB = (item: Item) => item.size + (item.tag % 3) * 10

interface Truth {
  across: number[]
  /** How far past the first item's place the footer is. */
  after: number
  content: number
  ends: number[]
  extent: number
  /** How long the header is, with the gap after it. */
  head: number
  lead: number
  max: number
  pad: number
  /** How much room there is across the list. */
  room: number
  sizes: number[]
  starts: number[]
}

/** Where every item is, and how long the content is. */
function truth(world: World): Truth {
  const { data, gaps, inset, mode, props } = world
  const { horizontal } = props
  const columns = Math.max(1, Math.floor(props.masonryColumns ?? 1)) || 1
  const [gap, gutter] = horizontal
    ? [gaps.column, gaps.row]
    : [gaps.row, gaps.column]
  const [lead, trail, sides] = horizontal
    ? [inset.left, inset.right, inset.top + inset.bottom]
    : [inset.top, inset.bottom, inset.left + inset.right]
  const told = [...host.sizes.values()]
  const guess = told.length
    ? told.reduce((sum, size) => sum + size, 0) / told.length
    : 50
  const room = Math.max(
    0,
    (horizontal ? host.box.height : host.box.width) - sides
  )
  const extent = (room - (columns - 1) * gutter) / columns
  const heights = new Array<number>(columns).fill(0)
  const used = new Array<boolean>(columns).fill(false)
  const out: Truth = {
    across: [],
    after: 0,
    content: 0,
    head: 0,
    room,
    ends: [],
    extent,
    lead,
    max: 0,
    pad: 0,
    sizes: [],
    starts: [],
  }
  let length = 0

  data.forEach((item, index) => {
    const column = heights.indexOf(Math.min(...heights))
    const start = used[column] ? heights[column] + gap : 0
    let size = host.sizes.get(keyOf(item, index)) ?? guess

    if (mode !== 'measured') {
      size = mode === 'fixed' ? Number(props.itemSize) : world.sizer(item)
    }

    used[column] = true
    heights[column] = start + size
    length = Math.max(length, heights[column])
    out.across.push(column * (extent + gutter))
    out.starts.push(start)
    out.sizes.push(size)
    out.ends.push(length)
  })

  // The gap is between the header, the items and the footer too, where each is there.
  const filled = data.length > 0 || Boolean(props.empty)
  const tail = props.footer ? (filled ? gap : 0) + slotted(props.footer) : 0

  out.head = props.header
    ? slotted(props.header) + (filled || props.footer ? gap : 0)
    : 0

  const outside = lead + out.head + tail + trail
  // What is shown for no items is at least as long as the room the list has left.
  const body =
    data.length || !props.empty
      ? length
      : Math.max(slotted(props.empty), along() - outside)
  const all = outside + body

  out.after = body + (props.footer && filled ? gap : 0)

  out.content = Math.max(along(), all)
  out.max = Math.max(0, all - along())
  out.pad =
    lead + (props.alignItemsAtEnd ? Math.max(0, along() - all) : 0) + out.head

  return out
}

interface Cell {
  across: number
  along: number
  extent: number
  hidden: boolean
  size?: number
  tag: number
}

/** What the host has been given to draw. */
function seen() {
  const { cells, content, ends, scroller } = parts()
  const style = styleOf(content)

  return {
    ends: ends.map((node) => {
      const own = styleOf(node)
      const [start, across, extent] = host.horizontal
        ? [own.left, own.top, own.height]
        : [own.top, own.left, own.width]

      return {
        across: Number(across),
        along: Number(start),
        extent: Number(extent),
        hidden: own.visibility === 'hidden',
        slot: String(nodes.get(node.children[0])?.props.slot),
      }
    }),
    cells: cells.map((node): Cell => {
      const own = styleOf(node)
      const [start, across, extent, size] = host.horizontal
        ? [own.left, own.top, own.height, own.width]
        : [own.top, own.left, own.width, own.height]

      return {
        across: Number(across),
        along: Number(start),
        extent: Number(extent),
        hidden: own.visibility === 'hidden',
        size: size === undefined ? undefined : Number(size),
        tag: Number(nodes.get(node.children[0])?.props.tag),
      }
    }),
    content: content
      ? Number(host.horizontal ? style.width : style.height)
      : undefined,
    max: reach(),
    offset: host.offset,
    snaps: scroller?.props.snapToOffsets,
  }
}

const close = (a: number, b: number, by = 1e-6) => Math.abs(a - b) <= by

/** The sticky item held at the start of the list, and where: either of two when it is too close to call. */
function holds(world: World, at: Truth, offset: number) {
  const sticky = [...new Set(world.props.stickyItemIndices ?? [])]
    .filter((index) => index >= 0 && index < world.data.length)
    .sort((a, b) => a - b)
  const hold = world.props.stickyItemOffset ?? 0
  const screen = (index: number) => at.starts[index] + at.pad - offset
  const options: {
    index: number
    start: number
  }[] = []

  sticky.forEach((index, order) => {
    const next = sticky[order + 1]
    const nearNext =
      next === undefined ? Number.POSITIVE_INFINITY : screen(next)

    // Held from when it reaches the place until the next one does.
    if (screen(index) <= hold + 0.6 && nearNext > hold - 0.6) {
      options.push({
        index,
        start: Math.min(hold, nearNext - at.sizes[index]),
      })
    }
  })

  return options
}

/** What must hold whatever the list has just been through. */
function verify(world: World, step: string) {
  const fail = (what: string) => `${world.name} › ${step}: ${what}`
  const at = truth(world)
  const now = seen()
  const tags = world.data.map((item) => item.tag)

  assert.deepEqual(errors, [], fail('errors'))

  if (now.content === undefined) {
    assert.fail(fail('the list has drawn nothing'))
  }

  assert.ok(
    close(now.content, at.content),
    fail(`content is ${now.content}, not ${at.content}`)
  )
  assert.ok(
    now.offset >= 0 && now.offset <= now.max + 0.05,
    fail(`at ${now.offset} of ${now.max}`)
  )
  assert.ok(
    close(now.max, at.max, 0.5),
    fail(`the host scrolls to ${now.max}, the list to ${at.max}`)
  )
  assert.equal(
    new Set(now.cells.map((cell) => cell.tag)).size,
    now.cells.length,
    fail('an item is drawn twice')
  )

  const held = holds(world, at, now.offset)
  const from = now.offset - at.pad

  for (const cell of now.cells) {
    const index = tags.indexOf(cell.tag)
    const stuck = held.filter((option) => option.index === index)
    const places = [
      at.starts[index],
      ...stuck.map((option) => option.start + now.offset - at.pad),
    ]

    assert.ok(
      index >= 0,
      fail(`item ${cell.tag} is drawn but is not in the data`)
    )
    assert.ok(
      places.some((place) =>
        close(cell.along, place + at.pad - at.lead, stuck.length ? 0.75 : 1e-6)
      ),
      fail(
        `item ${index} is at ${cell.along}, not ${places.map((place) => place + at.pad - at.lead)}`
      )
    )
    assert.ok(
      close(cell.across, at.across[index]),
      fail(`item ${index} is ${cell.across} across`)
    )
    assert.ok(
      close(cell.extent, at.extent),
      fail(`item ${index} is ${cell.extent} wide`)
    )
    assert.ok(
      cell.size === undefined
        ? world.mode === 'measured'
        : close(cell.size, at.sizes[index]),
      fail(`item ${index} is ${cell.size} long, not ${at.sizes[index]}`)
    )
    assert.ok(
      stuck.length ||
        (at.starts[index] <= from + along() + 201 &&
          at.ends[index] >= from - 201),
      fail(`item ${index} is drawn though it is nowhere near view`)
    )
    assert.ok(
      !cell.hidden || host.sizes.size === 0,
      fail(`item ${index} is hidden`)
    )
  }

  surrounded(world, at, now.ends, fail)

  // A held item that is drawn in its own place instead is one that is not held.
  if (held.length === 1 && at.sizes[held[0].index] > 0) {
    const cell = now.cells.find((other) => other.tag === tags[held[0].index])

    assert.ok(
      cell && close(cell.along, held[0].start + now.offset - at.lead, 0.75),
      fail(
        `sticky item ${held[0].index} is at ${cell?.along}, not held at ${held[0].start + now.offset - at.lead}`
      )
    )
  }

  world.data.forEach((_, index) => {
    const start = at.starts[index] - from

    if (start < along() - 0.5 && start + at.sizes[index] > 0.5) {
      assert.ok(
        now.cells.some((cell) => cell.tag === tags[index]),
        fail(`item ${index} is in view but not drawn`)
      )
    }
  })

  const { snapToIndices, snapToOffsets } = world.props
  const snaps =
    snapToIndices || snapToOffsets
      ? [
          ...new Set([
            ...(snapToOffsets ?? []),
            ...(snapToIndices ?? [])
              .filter((index) => index >= 0 && index < tags.length)
              .map((index) => at.starts[index] + at.pad),
          ]),
        ].sort((a, b) => a - b)
      : undefined

  assert.equal(
    now.snaps?.length,
    snaps?.length,
    fail(`snaps at ${now.snaps}, not ${snaps}`)
  )
  assert.ok(
    (now.snaps ?? []).every((snap, index) => close(snap, snaps?.[index] ?? -1)),
    fail(`snaps at ${now.snaps}, not ${snaps}`)
  )

  if (!(world.props.viewabilityConfig || world.props.onViewableItemsChanged)) {
    sighted(world, at, now.offset, fail)
  }

  if (!(world.props.onEndReached || world.props.onEndThreshold !== undefined)) {
    reached(world, now, fail)
  }

  return {
    at,
    now,
  }
}

/** The header, the footer and what is shown for no items are each there, where they go. */
function surrounded(
  world: World,
  at: Truth,
  ends: ReturnType<typeof seen>['ends'],
  fail: (what: string) => string
) {
  const { empty, footer, header } = world.props
  const start = at.pad - at.lead
  const places = {
    empty: empty && !world.data.length ? start : undefined,
    footer: footer ? start + at.after : undefined,
    header: header ? start - at.head : undefined,
  }

  for (const [name, place] of Object.entries(places)) {
    const end = ends.find((other) => other.slot === name)

    if (place === undefined) {
      assert.equal(end, undefined, fail(`there is a ${name}`))
    } else {
      assert.ok(
        end && !end.hidden && close(end.along, place),
        fail(`the ${name} is at ${end?.along}, not ${place}`)
      )
      assert.ok(
        close(end.across, 0) && close(end.extent, at.room),
        fail(`the ${name} is ${end.extent} wide at ${end.across}`)
      )
    }
  }
}

/** Whether an item counts as viewable, as the default `viewabilityConfig` has it. */
const shows = (at: Truth, index: number, from: number) =>
  Math.min(at.starts[index] + at.sizes[index], from + along()) -
    Math.max(at.starts[index], from) >
  0

function sighted(
  world: World,
  at: Truth,
  offset: number,
  fail: (what: string) => string
) {
  world.data.forEach((item, index) => {
    const views = [-0.5, 0, 0.5].map((off) =>
      shows(at, index, offset + off - at.pad)
    )

    if (views.every((view) => view === views[0])) {
      assert.equal(
        world.log.viewable.has(keyOf(item, index)),
        views[0],
        fail(
          `item ${index} is ${views[0] ? '' : 'not '}viewable, and the app was told otherwise`
        )
      )
    }
  })
}

/** An edge the list is within reach of has been reported for the data as it is. */
function reached(
  world: World,
  now: {
    max: number
    offset: number
  },
  fail: (what: string) => string
) {
  const both = [
    ['start', now.offset],
    ['end', now.max - now.offset],
  ] as const

  for (const [edge, distance] of both) {
    if (distance < 0.5 * along() - 1 && world.data.length) {
      assert.equal(
        world.log[edge].at(-1),
        world.data.length,
        fail(`the ${edge} is ${distance} away and was not reported`)
      )
    }
  }
}

// --- One combination of props, taken through everything a list goes through ---

let tags = 0

const items = (count: number): Item[] =>
  Array.from(
    {
      length: count,
    },
    () => {
      tags += 1

      return {
        id: tags,
        size: 20 + ((tags * 37) % 5) * 12,
        tag: tags,
      }
    }
  )

const renderWith = (world: World, sizer: (item: Item) => number) => {
  const renderItem = ({ item }: { item: Item }) =>
    createElement('view', {
      style: world.props.horizontal
        ? {
            width: sizer(item),
          }
        : {
            height: sizer(item),
          },
      tag: item.tag,
    })

  return renderItem
}

const handle = createRef<{
  scrollIndexIntoView: (to: object) => void
  scrollToEnd: (to?: object) => void
  scrollToIndex: (to: object) => void
  scrollToOffset: (to: object) => void
}>()

function show(world: World) {
  const { log } = world
  const element = createElement(List as never, {
    ...world.props,
    data: world.data,
    onEndReached:
      world.props.onEndReached ?? (() => log.end.push(world.data.length)),
    onStartReached:
      world.props.onStartReached ?? (() => log.start.push(world.data.length)),
    onViewableItemsChanged: world.props.onViewableItemsChanged ?? world.heard,
    ref: handle,
  })

  if (host.horizontal !== Boolean(world.props.horizontal)) {
    Object.assign(host, {
      horizontal: !host.horizontal,
      offset: 0,
      told: 0,
    })
  }

  host.keyOf = (tag) => {
    const index = world.data.findIndex((item) => item.tag === tag)

    return index < 0 ? undefined : keyOf(world.data[index], index)
  }
  render(world.strict ? createElement(StrictMode, null, element) : element)
}

interface World {
  heard: (info: {
    changed: {
      index: number
      isViewable: boolean
      item: Item
      key: Key
    }[]
    viewableItems: {
      index: number
      item: Item
      key: Key
    }[]
  }) => void
  strict?: boolean
}

/** Keeps what the app has been told is viewable, and checks each telling against the last. */
function hearing(world: World): World['heard'] {
  return ({ changed, viewableItems }) => {
    assert.ok(changed.length, `${world.name}: told of no change`)

    for (const token of changed) {
      assert.equal(
        world.log.viewable.has(token.key),
        !token.isViewable,
        `${world.name}: item ${token.index} was told ${token.isViewable ? 'viewable' : 'not viewable'} twice`
      )

      if (token.isViewable) {
        world.log.viewable.set(token.key, token)
      } else {
        world.log.viewable.delete(token.key)
      }
    }

    assert.deepEqual(
      viewableItems.map((token) => token.key).sort(),
      [...world.log.viewable.keys()].sort(),
      `${world.name}: the viewable items are not the last ones with the changes`
    )

    for (const token of viewableItems) {
      assert.equal(
        token.item,
        world.data[token.index],
        `${world.name}: item ${token.index} is not that item`
      )
    }
  }
}

/** Starts over with a list that has never been shown. */
async function clear() {
  render(null)
  await settle()
  Object.assign(host, {
    box: {
      height: 400,
      width: 300,
    },
    glide: undefined,
    offset: 0,
    scale: 2,
    told: 0,
  })
  host.sizes.clear()
  errors.length = 0
  tags = 0
}

/** How the items get their sizes, going by `itemSize`. */
function modeOf(itemSize: unknown): World['mode'] {
  if (typeof itemSize === 'function') {
    return 'function'
  }

  return itemSize === undefined ? 'measured' : 'fixed'
}

function worldOf(
  name: string,
  props: World['props'],
  data: Item[],
  style?: Variant
): World {
  const out: World = {
    data,
    gaps: style?.gaps ?? {
      column: 0,
      row: 0,
    },
    heard: () => undefined,
    inset: style?.inset ?? {
      bottom: 0,
      left: 0,
      right: 0,
      top: 0,
    },
    log: {
      end: [],
      start: [],
      viewable: new Map(),
    },
    mode: modeOf(props.itemSize),
    name,
    props: {
      ...props,
      contentStyle: style?.style,
    },
    sizer: sizeA,
  }

  out.props.renderItem ??= renderWith(out, sizeA)
  out.heard = hearing(out)

  return out
}

interface Variant {
  gaps: World['gaps']
  inset: Inset
  style: object
}

const plain: Variant | undefined = undefined
const padded: Variant = {
  gaps: {
    column: 8,
    row: 4,
  },
  inset: {
    bottom: 30,
    left: 7,
    right: 9,
    top: 8,
  },
  style: {
    background: '#123',
    borderTopWidth: 3,
    columnGap: 8,
    paddingBottom: 30,
    paddingLeft: 7,
    paddingRight: 9,
    paddingTop: 5,
    rowGap: 4,
  },
}

/** What the list was last sent to, as the list itself keeps it: see `Goal` in the list. */
interface Aim {
  index?: number
  offset: number
  trailing?: boolean
}

/** Whether a distance is under a limit: unknown when it is too close to call. */
function under(distance: number, limit: number, margin = 0.6) {
  if (Math.abs(distance - limit) <= margin) {
    return
  }

  return distance < limit
}

/** One thing if it is so, another if it is not, and "unknown" if it was too close to call. */
function known<Yes, No>(so: boolean | undefined, yes: Yes, no: No) {
  if (so === undefined) {
    return 'unknown' as const
  }

  return so ? yes : no
}

/** Where an aim is, in pixels from the start of the content: it can be further than the list scrolls. */
function aimed(aim: Aim, at: Truth) {
  if (aim.index === undefined) {
    return at.max - aim.offset
  }

  const start = at.starts[aim.index] + at.pad

  return aim.trailing
    ? start + at.sizes[aim.index] + aim.offset - along()
    : start - aim.offset
}

/** The first item in view as the list has it, to stay on: unknown when it is too close to call. */
function holding(
  world: World,
  { at, now }: State,
  next: Item[]
): Aim | 'unknown' | undefined {
  const passed = at.ends.map((end) => under(now.offset - at.pad, end))
  const lead = passed.findIndex((edge) => edge !== false)
  const key = lead < 0 ? undefined : keyOf(world.data[lead], lead)
  const index = next.findIndex((item, order) => keyOf(item, order) === key)

  if (passed[lead] === undefined) {
    return 'unknown'
  }

  return index < 0
    ? undefined
    : {
        index,
        offset: at.starts[lead] + at.pad - now.offset,
      }
}

/** The first item in view, and where on screen it starts: nothing when it is too close to call which it is. */
function head(world: World, at: Truth, offset: number) {
  const passed = at.ends.map((end) => under(offset - at.pad, end))
  const index = passed.findIndex((edge) => edge !== false)

  return index < 0 || passed[index] === undefined
    ? undefined
    : {
        screen: at.starts[index] + at.pad - offset,
        tag: world.data[index].tag,
      }
}

type State = ReturnType<typeof verify>
type Keeps = 'head' | 'nothing' | 'offset' | 'open'

class Run {
  world: World
  state!: State
  /** What the list should be staying on. "unknown" when it was too close to call. */
  aim?: Aim | 'unknown'
  /** Whether the list has been drawn with items in it. */
  opened = false
  /** Whether React renders everything twice, as it does in development. */
  strict = false
  /** How the items are made: with ids, unless the run is about other keys. */
  make = items

  constructor(run: World) {
    const { initialScrollAtEnd, initialScrollIndex } = run.props

    this.world = run

    if (initialScrollAtEnd) {
      this.aim = {
        offset: 0,
      }
    } else if (initialScrollIndex !== undefined) {
      this.aim = {
        index: initialScrollIndex,
        offset: 0,
      }
    }
  }

  get single() {
    return !((this.world.props.masonryColumns ?? 1) > 1)
  }

  get exact() {
    return this.world.mode !== 'measured'
  }

  fail(step: string, what: string) {
    return `${this.world.name} › ${step}: ${what}`
  }

  at(step: string, { at, now }: State, want: number) {
    const to = clamp(want, at.max)

    assert.ok(
      close(now.offset, to, 0.75),
      this.fail(step, `at ${now.offset}, not ${to}`)
    )
  }

  /** The item that was first in view is where it was, unless the list is at one of its ends. */
  steady(step: string, before: ReturnType<typeof head>, { at, now }: State) {
    const index = this.world.data.findIndex((item) => item.tag === before?.tag)

    if (
      !before ||
      index < 0 ||
      now.offset <= 0.5 ||
      now.max - now.offset <= 0.5
    ) {
      return
    }

    const screen = at.starts[index] + at.pad - now.offset

    assert.ok(
      close(screen, before.screen, 1),
      this.fail(step, `item ${index} moved from ${before.screen} to ${screen}`)
    )
  }

  /** Where the list should be: on what it was sent to, or else keeping what `keeps` says. */
  expect(
    step: string,
    state: State,
    before: State,
    keeps: Keeps,
    first?: ReturnType<typeof head>
  ) {
    const { aim } = this
    const there = aim !== 'unknown' && state.at.starts[aim?.index ?? 0]

    if (aim === 'unknown') {
      this.aim = undefined
    } else if (aim && (aim.index === undefined || there !== undefined)) {
      const to = aimed(aim, state.at)

      this.at(step, state, to)
      // Somewhere the list cannot be put is nothing to stay on, once its items are measured.
      this.aim = known(
        under(Math.abs(to - clamp(to, state.at.max)), 1),
        aim,
        undefined
      )
    } else if (keeps === 'open' && this.exact) {
      this.at(step, state, this.world.props.initialScrollOffset ?? 0)
    } else if (keeps === 'offset' && this.exact) {
      this.at(step, state, before.now.offset)
    } else if (keeps === 'head' && this.single) {
      this.steady(step, first, state)
    }
  }

  /**
   * The frames go by, and the list is where it should be: on what it was sent to, or else
   * keeping what `keeps` says of how it was before.
   */
  async check(step: string, keeps: Keeps, first?: ReturnType<typeof head>) {
    const before = this.state

    await settle()

    if (process.env.TRACE) {
      console_(step, '→ at', host.offset, 'of', reach(), this.aim)
    }

    const state = verify(this.world, step)
    const { aim, world: run } = this
    const missing =
      aim &&
      aim !== 'unknown' &&
      aim.index !== undefined &&
      state.at.starts[aim.index] === undefined

    this.state = state

    // An item that is not there is nothing to stay on, once there are items.
    if (missing && (this.opened || run.data.length)) {
      this.aim = undefined
    }

    this.expect(step, state, before, keeps, first)
    this.opened ||= run.data.length > 0

    // With nothing else to stay on, a list that holds its end stays on it once it is there.
    if (run.props.maintainScrollAtEnd && this.opened && !this.aim) {
      this.aim = known(
        under(state.now.max - state.now.offset, 1),
        {
          offset: 0,
        },
        undefined
      )
    }

    return state
  }

  mount() {
    this.world.strict = this.strict
    show(this.world)

    return this.check('mount', 'open')
  }

  async wheel(by: number) {
    const step = `wheel ${by}`
    const before = this.state
    const want = Math.fround(clamp(before.now.offset + by, before.now.max))
    const move = Math.abs(want - before.now.offset)

    wheel(by)
    await idle()

    // Scrolled away from what it was on, if it has moved at all.
    if (move > 0.01) {
      this.aim = move >= 2 ? undefined : 'unknown'
    }

    const first = head(this.world, truth(this.world), host.offset)
    const settled = this.aim === undefined
    const state = await this.check(step, this.exact ? 'nothing' : 'head', first)

    if (this.exact && settled) {
      assert.ok(
        close(state.now.offset, want, 0.51),
        this.fail(step, `at ${state.now.offset}, not ${want}`)
      )
    }
  }

  toIndex(index: number, offset = 0, animated?: boolean) {
    handle.current?.scrollToIndex({
      animated,
      index,
      offset,
    })

    if (this.state.at.starts[index] !== undefined) {
      this.aim = {
        index,
        offset,
      }
    }

    return this.check(
      `scrollToIndex ${index} ${offset} ${animated ? 'animated' : ''}`,
      'offset'
    )
  }

  toOffset(offset: number, animated?: boolean) {
    const step = `scrollToOffset ${offset} ${animated ? 'animated' : ''}`

    handle.current?.scrollToOffset({
      animated,
      offset,
    })
    this.aim = undefined

    return this.check(step, 'nothing').then((state) => {
      if (this.exact && this.opened) {
        this.at(step, state, offset)
      }
    })
  }

  toEnd(offset = 0, animated?: boolean) {
    handle.current?.scrollToEnd({
      animated,
      offset,
    })
    this.aim = {
      offset,
    }

    return this.check(
      `scrollToEnd ${offset} ${animated ? 'animated' : ''}`,
      'nothing'
    )
  }

  intoView(index: number, margin = 0, animated?: boolean) {
    const { at, now } = this.state
    const [start, size] = [at.starts[index] + at.pad, at.sizes[index]]

    handle.current?.scrollIndexIntoView({
      animated,
      index,
      offset: margin,
    })

    if (at.starts[index] !== undefined) {
      const before = under(start - margin, now.offset)
      const after = under(now.offset + along(), start + size + margin)

      if (before || size + margin * 2 > along()) {
        this.aim = {
          index,
          offset: margin,
        }
      } else if (before === undefined || after === undefined) {
        this.aim = 'unknown'
      } else if (after) {
        this.aim = {
          index,
          offset: margin,
          trailing: true,
        }
      }
    }

    return this.check(
      `scrollIndexIntoView ${index} ${margin} ${animated ? 'animated' : ''}`,
      'offset'
    )
  }

  /** The data changes. A list that holds its end goes to the new one from near it, and another keeps its place. */
  data(step: string, next: Item[], keeps: Keeps) {
    const { now, at } = this.state
    const { maintainScrollAtEnd, maintainScrollAtEndThreshold = 0.1 } =
      this.world.props
    const first = head(this.world, at, now.offset)

    if (this.opened) {
      const near = maintainScrollAtEnd
        ? under(now.max - now.offset, maintainScrollAtEndThreshold * along(), 1)
        : false
      const stays = this.world.props.maintainVisibleContentPosition
        ? holding(this.world, this.state, next)
        : undefined

      this.aim = known(
        near,
        {
          offset: 0,
        },
        stays
      )

      if (stays && this.make === unkeyed) {
        this.aim = 'unknown'
      }
    }

    const kept = this.make === unkeyed ? 'nothing' : keeps

    this.world.data = next
    show(this.world)

    return this.check(step, this.opened ? kept : 'open', first)
  }

  /** Something other than the data changes: the list stays on what it was sent to, or keeps its place. */
  same(step: string, act: () => void, keeps: Keeps) {
    const { now, at } = this.state
    const first = head(this.world, at, now.offset)

    act()
    show(this.world)

    return this.check(step, this.opened ? keeps : 'open', first)
  }

  append(count: number) {
    return this.data(
      `append ${count}`,
      [...this.world.data, ...this.make(count)],
      this.exact ? 'offset' : 'head'
    )
  }

  prepend(count: number) {
    const keeps = this.world.props.maintainVisibleContentPosition
      ? 'head'
      : 'offset'

    return this.data(
      `prepend ${count}`,
      [...this.make(count), ...this.world.data],
      keeps
    )
  }

  remove(count: number) {
    const keeps = this.world.props.maintainVisibleContentPosition
      ? 'head'
      : 'offset'

    return this.data(`remove ${count}`, this.world.data.slice(count), keeps)
  }

  /** The items change size, the data being the same. */
  resize() {
    const { world: run } = this

    return this.same(
      'resize the items',
      () => {
        run.sizer = run.sizer === sizeA ? sizeB : sizeA

        if (run.mode === 'fixed') {
          run.props.itemSize = Number(run.props.itemSize) + 6
        } else if (run.mode === 'function') {
          run.props.itemSize = run.sizer
        } else {
          run.props.renderItem = renderWith(run, run.sizer)
        }
      },
      'head'
    )
  }

  box(width: number, height: number) {
    return this.same(
      `resize the list to ${width} by ${height}`,
      () => {
        host.box = {
          height,
          width,
        }
      },
      this.exact ? 'offset' : 'head'
    )
  }

  /** The wheel has gone quiet, and the host takes the list to the nearest snap offset. */
  async rest() {
    const from = host.offset

    rest()

    const to = host.glide?.to

    // The host moves it, so it is on nothing it was sent to.
    if (to !== undefined) {
      this.aim = undefined
    }

    const state = await this.check(
      'rest on a snap offset',
      this.exact && to === undefined ? 'offset' : 'nothing'
    )

    if (this.exact && to !== undefined) {
      this.at('rest on a snap offset', state, Math.min(to, state.now.max))
    }

    assert.ok(
      to !== undefined || state.now.offset === from || !this.exact,
      this.fail('rest', 'moved with nowhere to rest')
    )
  }
}

/** Everything a list goes through, in an order that puts each thing after what could upset it. */
async function exercise(run: Run) {
  const count = run.world.data.length

  await run.mount()
  await run.wheel(37)
  await run.wheel(413)
  await run.rest()
  await run.toIndex(20)
  await run.toIndex(5, 12)
  await run.toIndex(9999)
  await run.toIndex(-1)
  await run.toIndex(count - 1)
  await run.toOffset(123)
  await run.intoView(2)
  await run.intoView(count - 1, 8)
  await run.intoView(Math.floor(count / 2))
  await run.intoView(Math.floor(count / 2))
  await run.toEnd()

  for (let turn = 0; turn < 4; turn += 1) {
    await run.wheel(-3)
  }

  await run.append(3)
  await run.wheel(-350)
  await run.append(2)
  await run.prepend(4)
  await run.resize()
  await run.box(host.box.width - 40, host.box.height - 120)
  await run.wheel(-31)
  await run.box(host.box.width + 90, host.box.height + 200)
  await run.toEnd(0, true)
  await run.resize()
  await run.box(host.box.width - 50, host.box.height - 70)
  await run.append(1)
  await run.toIndex(8, 0, true)
  await run.remove(5)
  await run.toOffset(0, true)
  await run.prepend(2)
  await run.toEnd(15)
  await run.wheel(5000)
  await run.wheel(-11)
  await run.box(host.box.width, host.box.height - 90)
  await run.append(2)
  await run.intoView(3, 5, true)
  await run.data('replace', run.make(Math.max(count, 6)), 'offset')
  await run.data('empty', [], 'nothing')
  await run.data('fill', run.make(7), 'nothing')
  await run.wheel(60)
}

type Make = (count: number) => Item[]

/** Items the list tells apart by where they are, and ones with a `key` that wins over their `id`. */
const unkeyed: Make = (count) => items(count).map(({ id: _, ...item }) => item)
const named: Make = (count) =>
  items(count).map((item) => ({
    ...item,
    id: 7,
    key: `k${item.tag}`,
  }))
const owned: Make = (count) =>
  items(count).map(({ id: _, ...item }) => ({
    ...item,
    own: `o${item.tag}`,
  }))
/** A header, a footer and something for no items, each of a size of its own. */
const around = {
  empty: slot('empty', 60),
  footer: slot('footer', 55),
  header: slot('header', 35),
}

const choices = {
  alignItemsAtEnd: [false, true],
  count: [0, 3, 300],
  horizontal: [false, true],
  initial: [
    {},
    {
      initialScrollAtEnd: true,
    },
    {
      initialScrollIndex: 7,
    },
    {
      initialScrollOffset: 95,
    },
    {
      initialScrollAtEnd: true,
      initialScrollIndex: 7,
      initialScrollOffset: 95,
    },
  ],
  itemSize: [30, sizeA, undefined],
  maintainScrollAtEnd: [false, true],
  maintainVisibleContentPosition: [false, true],
  masonryColumns: [undefined, 3],
  sticky: [
    {},
    {
      stickyItemIndices: [5, 0, 41, -1, 6, 9999],
      stickyItemOffset: 10,
    },
  ],
  style: [plain, padded],
}

type Choice = { [K in keyof typeof choices]: (typeof choices)[K][number] }

/** One prop given a value the main combinations do not have, or the list put somewhere odd. */
interface Odd {
  box?: typeof host.box
  make?: Make
  props?: World['props']
  style?: Variant
}

const sides = (
  top: number,
  right = top,
  bottom = top,
  left = right
): Inset => ({
  bottom,
  left,
  right,
  top,
})
const odd: Record<string, Odd> = {
  'no columns': {
    props: {
      masonryColumns: 0,
    },
  },
  'one column': {
    props: {
      masonryColumns: 1,
    },
  },
  'two and a bit columns': {
    props: {
      masonryColumns: 2.7,
    },
  },
  'fewer than no columns': {
    props: {
      masonryColumns: -3,
    },
  },
  'columns that are not a number': {
    props: {
      masonryColumns: Number.NaN,
    },
  },
  'many columns': {
    props: {
      masonryColumns: 12,
    },
  },
  'holds its end from nowhere near': {
    props: {
      maintainScrollAtEndThreshold: 0,
    },
  },
  'holds its end from anywhere': {
    props: {
      maintainScrollAtEndThreshold: 5,
    },
  },
  'holds its end from half way': {
    props: {
      maintainScrollAtEndThreshold: 0.5,
    },
  },
  'sticky at the start': {
    props: {
      stickyItemIndices: [0],
    },
  },
  'sticky one after another': {
    props: {
      stickyItemIndices: [0, 1, 2, 3],
      stickyItemOffset: 0,
    },
  },
  'sticky far down': {
    props: {
      stickyItemIndices: [12, 12, 290],
      stickyItemOffset: 25,
    },
  },
  'sticky held above the list': {
    props: {
      stickyItemIndices: [4, 20],
      stickyItemOffset: -15,
    },
  },
  'sticky in columns': {
    props: {
      masonryColumns: 2,
      stickyItemIndices: [0, 9, 30],
    },
  },
  'no snapping': {
    props: {
      snapToIndices: undefined,
      snapToOffsets: undefined,
    },
  },
  'snaps to items': {
    props: {
      snapToIndices: [4, 2, 2, 60],
      snapToOffsets: undefined,
    },
  },
  'snaps to places': {
    props: {
      snapToIndices: undefined,
      snapToOffsets: [300, 10, 10],
    },
  },
  'snaps nowhere': {
    props: {
      snapToIndices: [],
      snapToOffsets: [],
    },
  },
  'padding all round': {
    style: {
      gaps: {
        column: 0,
        row: 0,
      },
      inset: sides(10),
      style: {
        padding: 10,
      },
    },
  },
  'padding each way': {
    style: {
      gaps: {
        column: 5,
        row: 5,
      },
      inset: sides(6, 12),
      style: {
        gap: 5,
        paddingY: 6,
        paddingX: 12,
      },
    },
  },
  'a border and a gap': {
    style: {
      gaps: {
        column: 0,
        row: 3,
      },
      inset: sides(2, 2, 9, 2),
      style: {
        borderBottomWidth: 9,
        borderWidth: 2,
        rowGap: 3,
      },
    },
  },
  'one side over the others': {
    style: {
      gaps: {
        column: 9,
        row: 2,
      },
      inset: sides(1, 5, 1, 20),
      style: {
        columnGap: 9,
        gap: 2,
        padding: 5,
        paddingY: 1,
        paddingLeft: 20,
      },
    },
  },
  'items of no size': {
    props: {
      itemSize: 0,
    },
  },
  'items longer than the list': {
    props: {
      itemSize: 1000,
    },
  },
  'items a pixel long': {
    props: {
      itemSize: 1,
    },
  },
  'items without keys': {
    make: unkeyed,
  },
  'items with a key and an id': {
    make: named,
  },
  'items keyed by a function': {
    make: owned,
    props: {
      keyExtractor: (item: Item) => item.own,
    },
  },
  'a header': {
    props: {
      header: around.header,
    },
  },
  'a footer': {
    props: {
      footer: around.footer,
    },
  },
  'a header, a footer and something for no items': {
    props: around,
  },
  'a header and a footer around items at the end': {
    props: {
      ...around,
      alignItemsAtEnd: true,
    },
  },
  'a header and a footer inside padding': {
    props: around,
    style: padded,
  },
  'a header over sticky items in columns': {
    props: {
      ...around,
      masonryColumns: 2,
      stickyItemIndices: [0, 9, 30],
    },
  },
  'something long for no items': {
    props: {
      empty: slot('empty', 900),
    },
  },
  'a tiny list': {
    box: {
      height: 40,
      width: 40,
    },
  },
  'a list of no size': {
    box: {
      height: 0,
      width: 0,
    },
  },
  'a huge list': {
    box: {
      height: 3000,
      width: 2000,
    },
  },
  'opens on an item that is not there': {
    props: {
      initialScrollIndex: 999,
    },
  },
  'opens on half an item': {
    props: {
      initialScrollIndex: 2.5,
    },
  },
  'opens before the start': {
    props: {
      initialScrollIndex: -4,
      initialScrollOffset: -50,
    },
  },
  'opens past the end': {
    props: {
      initialScrollOffset: 1e7,
    },
  },
  'opens on the last item': {
    props: {
      initialScrollIndex: 299,
    },
  },
}
/** What each odd thing is tried with. */
const basics = {
  count: [2, 300],
  horizontal: [false, true],
  initial: [
    {},
    {
      initialScrollAtEnd: true,
    },
  ],
  itemSize: [30, sizeA, undefined],
  maintainScrollAtEnd: [false, true],
  maintainVisibleContentPosition: [false, true],
}

/** Every combination of some choices, in a fixed order. */
function combinations<T extends Record<string, unknown[]>>(of: T) {
  let out: Record<string, unknown>[] = [{}]

  for (const [name, values] of Object.entries(of)) {
    out = out.flatMap((combo) =>
      values.map((value) => ({
        ...combo,
        [name]: value,
      }))
    )
  }

  return out as { [K in keyof T]: T[K][number] }[]
}

function describe(choice: Partial<Choice>) {
  const { initial, itemSize, sticky, style, ...others } = choice

  return JSON.stringify({
    ...others,
    ...initial,
    itemSize:
      typeof itemSize === 'function' ? 'function' : (itemSize ?? 'measured'),
    sticky: sticky && 'stickyItemIndices' in sticky,
    style: Boolean(style),
  })
}

/** How many device pixels to a pixel the stand-in host has, and whether React renders twice: each in turn. */
const scales = [2, 1, 1.25, 3]

async function combination(
  choice: Partial<Choice>,
  order: number,
  [label, extra]: [string, Odd] = ['', {}]
) {
  const { count = 0, initial, sticky, style, ...props } = choice

  await clear()
  host.scale = scales[order % scales.length]
  host.box = extra.box ?? host.box

  const run = new Run(
    worldOf(
      `#${order} ${label} ${describe(choice)}`,
      {
        ...props,
        ...initial,
        ...sticky,
        snapToIndices: [0, 3, 10, 999],
        snapToOffsets: [0, 100, 250],
        ...extra.props,
      },
      (extra.make ?? items)(count),
      extra.style ?? style
    )
  )

  run.strict = order % 5 === 0
  run.make = extra.make ?? items
  await exercise(run)
}

// --- What the combinations do not reach: the finer points of each prop, one at a time ---

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const span = (from: number, to: number) =>
  Array.from(
    {
      length: to - from + 1,
    },
    (_, index) => from + index
  )
const viewable = (run: Run) =>
  [...run.world.log.viewable.values()]
    .map((token) => token.index)
    .sort((a, b) => a - b)

/** A list of a hundred items 50 long, in a box 400 long, unless it is said otherwise. */
async function scene(label: string, props: World['props'] = {}, count = 100) {
  await clear()

  const run = new Run(
    worldOf(
      label,
      {
        itemSize: 50,
        ...props,
      },
      items(count)
    )
  )

  await run.mount()

  return run
}

async function viewability() {
  let run = await scene('viewable by a pixel')

  await run.wheel(25)
  assert.deepEqual(viewable(run), span(0, 8))

  run = await scene('viewable by half', {
    viewabilityConfig: {
      itemVisiblePercentThreshold: 50,
    },
  })
  await run.wheel(25)
  assert.deepEqual(viewable(run), span(0, 8))
  await run.wheel(1)
  assert.deepEqual(viewable(run), span(1, 8))

  run = await scene('viewable in full', {
    viewabilityConfig: {
      itemVisiblePercentThreshold: 100,
    },
  })
  await run.wheel(25)
  assert.deepEqual(viewable(run), span(1, 7))

  run = await scene('viewable by how much of the list it covers', {
    viewabilityConfig: {
      viewAreaCoveragePercentThreshold: 10,
    },
  })
  await run.wheel(25)
  assert.deepEqual(viewable(run), span(1, 7))
  await run.wheel(-15)
  assert.deepEqual(viewable(run), span(0, 7))

  run = await scene('an item longer than the list', {
    itemSize: 1000,
  })
  assert.deepEqual(viewable(run), [0])
  run = await scene('an item longer than the list, in full', {
    itemSize: 1000,
    viewabilityConfig: {
      itemVisiblePercentThreshold: 100,
    },
  })
  assert.deepEqual(viewable(run), [])

  // The list scrolling itself is not the list being scrolled.
  run = await scene('waits to be scrolled', {
    viewabilityConfig: {
      waitForInteraction: true,
    },
  })
  await run.toOffset(100)
  await run.toOffset(300, true)
  await run.toIndex(4)
  assert.deepEqual(viewable(run), [])
  await run.wheel(110)
  assert.deepEqual(viewable(run), span(6, 14))

  const ever = new Set<number>()

  run = await scene('viewable after a while', {
    onViewableItemsChanged: (info: Parameters<World['heard']>[0]) => {
      for (const token of info.changed) {
        ever.add(token.index)
      }

      run.world.heard(info)
    },
    viewabilityConfig: {
      minimumViewTime: 150,
    },
  })
  assert.deepEqual(viewable(run), [])
  await sleep(220)
  assert.deepEqual(viewable(run), span(0, 7))
  // Items that go by in less time than that are never told of.
  await run.wheel(400)
  await run.wheel(400)
  await sleep(220)
  assert.deepEqual(viewable(run), span(16, 23))
  assert.deepEqual(
    [...ever].sort((a, b) => a - b),
    [...span(0, 7), ...span(16, 23)]
  )

  // A list that goes away takes what it was waiting to tell with it.
  run = await scene('gone before a while', {
    viewabilityConfig: {
      minimumViewTime: 150,
    },
  })
  render(null)
  await settle()
  await sleep(220)
  assert.deepEqual(viewable(run), [])
  assert.deepEqual(errors, [])
}

async function reaching() {
  const far: number[] = []
  let run = await scene('edges')
  const { end, start } = run.world.log

  assert.deepEqual([start, end], [[100], []])
  await run.wheel(100)
  assert.deepEqual(start, [100], 'told again without having left')
  await run.wheel(200)
  await run.wheel(-150)
  assert.deepEqual(start, [100, 100], 'not told on coming back')
  await run.toEnd()
  await run.wheel(-100)
  assert.deepEqual(end, [100])
  // More items put the end out of reach, and it is told again when it is back in it.
  await run.append(5)
  assert.deepEqual(end, [100])
  await run.wheel(200)
  assert.deepEqual(end, [100, 105])
  // Other items, as many: nothing new to tell.
  await run.data('replace', items(105), 'nothing')
  assert.deepEqual(end, [100, 105])

  run = await scene('edges, only at them', {
    onEndReached: (info: { distanceFromEnd: number }) =>
      far.push(info.distanceFromEnd),
    onEndThreshold: 0,
    onStartThreshold: 0,
  })
  assert.deepEqual(run.world.log.start, [100])
  await run.wheel(4599)
  assert.deepEqual(far, [])
  await run.wheel(1)
  assert.deepEqual(far, [0])
  await run.wheel(-4599)
  assert.deepEqual(run.world.log.start, [100])
  await run.wheel(-1)
  assert.deepEqual(run.world.log.start, [100, 100])

  far.length = 0
  run = await scene('edges, from two lists away', {
    onEndReached: (info: { distanceFromEnd: number }) =>
      far.push(info.distanceFromEnd),
    onEndThreshold: 2,
  })
  await run.wheel(3799)
  assert.deepEqual(far, [])
  await run.wheel(1)
  assert.deepEqual(far, [800])

  run = await scene('edges of a short list', {}, 3)
  assert.deepEqual([run.world.log.start, run.world.log.end], [[3], [3]])

  // A list with nothing in it has reached nothing.
  run = await scene('edges of an empty list', {}, 0)
  assert.deepEqual([run.world.log.start, run.world.log.end], [[], []])
  await run.append(2)
  assert.deepEqual([run.world.log.start, run.world.log.end], [[2], [2]])
}

/** Scrolls from the ref at awkward moments. */
async function timing() {
  for (const itemSize of [50, undefined]) {
    // Before the list knows its own size.
    await clear()

    let run = new Run(
      worldOf(
        'sent before it is laid out',
        {
          itemSize,
        },
        items(100)
      )
    )

    show(run.world)
    await idle()
    handle.current?.scrollToIndex({
      index: 50,
      offset: 5,
    })
    run.aim = {
      index: 50,
      offset: 5,
    }
    await run.check('scrollToIndex', 'nothing')

    // In the same breath as new data: it is the new data the scroll is for.
    run = await scene('sent as the data changes', {
      itemSize,
    })
    run.world.data = [...run.world.data, ...items(10)]
    show(run.world)
    handle.current?.scrollToEnd()
    run.aim = {
      offset: 0,
    }
    await run.check('append and scrollToEnd', 'nothing')
    run.world.data = [...run.world.data, ...items(10)]
    show(run.world)
    handle.current?.scrollToIndex({
      index: 115,
    })
    run.aim = {
      index: 115,
      offset: 0,
    }
    await run.check('append and scrollToIndex', 'nothing')

    // New data while the list is on its way somewhere.
    for (const maintainScrollAtEnd of [false, true]) {
      run = await scene('data changes on the way', {
        itemSize,
        maintainScrollAtEnd,
      })
      handle.current?.scrollToIndex({
        animated: true,
        index: 60,
      })
      await idle()
      dispatch(frame())
      await idle()
      advance()
      await idle()
      run.world.data = [...items(3), ...run.world.data, ...items(3)]
      show(run.world)
      run.aim = 'unknown'
      await run.check('prepend and append on the way', 'nothing')
      await run.toIndex(60, 0, true)
      wheel(-40)
      run.aim = undefined
      await run.check('the wheel on the way', 'nothing')
    }
  }
}

/** Every prop that says how the list is laid out, changed while the list is up. */
/** An animated move says when it is over: one last event, where it stopped, not animated. */
async function ending() {
  const told: {
    animated: boolean
    y: number
  }[] = []
  const run = await scene('an animated move ends', {
    onScroll: (event: { animated: boolean; y: number }) => told.push(event),
    snapToOffsets: [1000],
  })
  const ended = (step: string) => {
    const [before, last] = told.slice(-2)

    assert.ok(
      told.length > 2 && told.slice(0, -1).every((event) => event.animated),
      run.fail(step, 'was not animated all the way')
    )
    assert.ok(
      !last.animated && last.y === before.y,
      run.fail(step, 'did not say it was over, where it stopped')
    )
    told.length = 0
  }

  await run.toIndex(60, 0, true)
  ended('scrollToIndex')
  await run.wheel(40)
  told.length = 0
  await run.rest()
  ended('rest on a snap offset')
}

/** What goes around the items: where the list opens with it, and what it stays on as it changes. */
async function surroundings() {
  const header = (size: number) => slot('header', size)

  for (const itemSize of [50, undefined]) {
    // It opens where it was asked to, the header counted.
    await scene('opens past a header', {
      header: header(35),
      initialScrollOffset: 300,
      itemSize,
    })
    // Measured items move it as they turn out not to be as long as they were taken to be.
    assert.ok(
      host.offset === 300 || !itemSize,
      `opened at ${host.offset} past a header`
    )

    // A header that grows stays in view while any of it shows.
    const run = await scene('a header grows', {
      header: header(35),
      itemSize,
    })
    const becomes = async (step: string, to?: ReturnType<typeof slot>) => {
      run.world.props.header = to
      show(run.world)
      await settle()

      return verify(run.world, step)
    }

    await becomes('grows at the start', header(80))
    assert.equal(host.offset, 0, 'left the start as its header grew')
    await run.wheel(20)
    await becomes('grows part in view', header(100))
    assert.equal(host.offset, 20, 'moved as the header it shows grew')

    // Out of view, it is the items that stay: the first one in view is where it was.
    await run.wheel(400)

    const before = host.offset

    await becomes('grows out of view', header(140))
    assert.equal(host.offset, before + 40, 'its items moved with its header')
    await becomes('goes', undefined)
    assert.equal(
      host.offset,
      before - 100,
      'its items moved as its header went'
    )

    // One that comes later is seen from the start, and not from further on.
    await run.toOffset(0)
    await becomes('comes at the start', header(35))
    assert.equal(host.offset, 0, 'left the start as a header came')
    await run.wheel(300)
    await becomes('goes again', undefined)
    await becomes('comes out of view', header(35))
    assert.equal(host.offset, 300, 'its items moved as a header came')
  }

  await scene('opens on an item under a header', {
    header: header(35),
    initialScrollIndex: 5,
  })
  assert.equal(host.offset, 285, 'opened off the item under a header')
  await scene('opens at the end of a footer', {
    footer: slot('footer', 55),
    initialScrollAtEnd: true,
  })
  assert.equal(host.offset, 4655, 'opened short of the end of a footer')
}

async function changes() {
  for (const itemSize of [50, sizeA, undefined]) {
    const run = await scene('props change', {
      itemSize,
      snapToIndices: [3, 30],
    })
    const change = async (
      step: string,
      props: World['props'],
      style?: Variant
    ) => {
      Object.assign(run.world.props, props, {
        contentStyle: style?.style,
      })
      run.world.inset = style?.inset ?? sides(0)
      run.world.gaps = style?.gaps ?? {
        column: 0,
        row: 0,
      }
      show(run.world)
      // Where it should be after that is not laid down: that everything is in its place is.
      run.aim = 'unknown'
      await run.check(step, 'nothing')
      await run.wheel(-45)
      await run.wheel(90)
    }

    await run.wheel(730)
    await change('columns', {
      masonryColumns: 3,
    })
    await change('one column', {
      masonryColumns: undefined,
    })
    await change('sideways', {
      horizontal: true,
    })
    await change(
      'sideways in rows',
      {
        masonryColumns: 2,
      },
      padded
    )
    await change('upright', {
      horizontal: false,
      masonryColumns: undefined,
    })
    await change('items at the end', {
      alignItemsAtEnd: true,
    })
    await change('sticky', {
      stickyItemIndices: [0, 10, 20, 30],
      stickyItemOffset: 4,
    })
    await change('not sticky', {
      stickyItemIndices: undefined,
      stickyItemOffset: undefined,
    })
    await change('padded', {}, padded)
    await change('other snaps', {
      snapToIndices: undefined,
      snapToOffsets: [5, 500],
    })
    await change('holds its end', {
      maintainScrollAtEnd: true,
      maintainVisibleContentPosition: true,
    })
    await run.toEnd()
    await run.append(4)
    await change('lets go of its end', {
      maintainScrollAtEnd: false,
    })
    await run.append(4)

    // From one way of sizing the items to each of the others.
    for (const next of [undefined, sizeB, 44, undefined, 50, sizeA]) {
      run.world.sizer = typeof next === 'function' ? next : run.world.sizer
      run.world.mode = modeOf(next)
      await change(
        `items sized by ${typeof next === 'function' ? 'a function' : next}`,
        {
          itemSize: next,
        }
      )
    }
  }
}

/** An app that makes its data, its callbacks and its styles anew on every render. */
function Remade({ base, told }: { base: Item[]; told: number[] }) {
  const [count, recount] = useState(0)
  const again = () => recount((before) => before + 1)

  told.push(count)

  return createElement(List as never, {
    contentStyle: {
      gap: 2,
      padding: 4,
    },
    data: base.filter(() => true),
    maintainScrollAtEnd: true,
    onEndReached: again,
    onScroll: again,
    onViewableItemsChanged: again,
    renderItem: ({ item }: { item: Item }) =>
      createElement('view', {
        style: {
          height: item.size,
        },
        tag: item.tag,
      }),
    stickyItemIndices: [0, 20],
  })
}

/** Such an app still comes to rest. */
async function inline() {
  const told: number[] = []

  await clear()
  render(
    createElement(Remade, {
      base: items(200),
      told,
    })
  )
  await settle()
  wheel(700)
  await settle()
  wheel(1e6)
  await settle()
  assert.deepEqual(errors, [])
  assert.ok(told.length < 60, `rendered ${told.length} times for two scrolls`)
  assert.ok(host.offset > 0 && reach() - host.offset <= 0.5, 'not at the end')
}

const [only] = process.argv.slice(2)

if (!(Number(only) >= 0)) {
  await viewability()
  await reaching()
  await timing()
  await ending()
  await surroundings()
  await changes()
  await inline()
}

const all: [Partial<Choice>, [string, Odd]?][] = [
  ...combinations(choices).map((choice): [Choice] => [choice]),
  ...Object.entries(odd).flatMap((extra) =>
    combinations(basics).map((choice): [Partial<Choice>, [string, Odd]] => [
      choice,
      extra,
    ])
  ),
]
/** One in so many when run with the rest of the checks: every value of every prop, in a few seconds. */
const EVERY = 41
const failures: string[] = []
let ran = 0

for (const [order, [choice, extra]] of all.entries()) {
  const wanted =
    only === 'all' || (only ? Number(only) === order : order % EVERY === 0)

  if (wanted) {
    ran += 1

    try {
      await combination(choice, order, extra)
    } catch (error) {
      failures.push(String((error as Error).message ?? error).split('\n')[0])

      if (only !== 'all') {
        throw error
      }
    }
  }
}

console_(
  `list: ${ran} of ${all.length} combinations, ${failures.length} failed, slowest to settle ${slowest} frames`
)

if (failures.length) {
  // The same step fails in many combinations: the steps, with how many and the first of each.
  const steps = new Map<string, string[]>()

  for (const failure of failures) {
    const step = failure.replace(/^.*› /u, '').replace(/-?\d+(?:\.\d+)?/gu, 'N')

    steps.set(step, [...(steps.get(step) ?? []), failure])
  }

  for (const [step, those] of [...steps].sort(
    (a, b) => b[1].length - a[1].length
  )) {
    console_(`${those.length}× ${step}\n   ${those[0]}`)
  }

  process.exit(1)
}

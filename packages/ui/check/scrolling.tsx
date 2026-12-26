// Which items a list of known sizes makes, where it scrolls to, and what a scrollbar is told.

import assert from 'node:assert/strict'
import type { VirtualListHandle } from '../src/index'
import { dispatch, find, nodes, props, render, send, settle, ui } from './host'

const { Window } = await import('@react-gpui/core')

const sent: unknown[] = []
const world = globalThis as unknown as {
  __host: (op: string, payload?: string) => unknown
}
const host = world.__host

world.__host = (op, payload) => {
  if (op === 'scroll') {
    sent.push(JSON.parse(payload ?? ''))
  }

  return host(op, payload)
}

const list: { current: VirtualListHandle | null } = { current: null }
/** Every other one is twice as wide: 75 each, taken together. */
const widths = (index: number) => (index % 2 ? 100 : 50)

function Strip({ count }: { count: number }) {
  return (
    <Window height={300} width={400}>
      <ui.Scrollbar.Root
        aria-label="bar"
        mode="hover"
        orientation="horizontal"
        style={{ background: '#ff0000' }}
        target={list}
      >
        <ui.Scrollbar.Thumb aria-label="thumb" />
      </ui.Scrollbar.Root>
      <ui.VirtualList
        aria-label="strip"
        count={count}
        itemKey={(index) => `item ${index}`}
        itemSize={widths}
        orientation="horizontal"
        ref={list}
        renderItem={(index) => <ui.Button aria-label={`item ${index}`} />}
      />
    </Window>
  )
}

render(<Strip count={1000} />)
await settle()

/** The first and the last of the items that are there, and how many. */
const made = () => {
  const all = [...nodes.values()]
    .map((node) => String(node.props['aria-label']))
    .filter((label) => label.startsWith('item ') && find(label))
    .map((label) => Number(label.slice(5)))
    .sort((a, b) => a - b)

  return [all[0], all.at(-1), all.length]
}
const tell = async (type: string, event: object) => {
  dispatch('event', { id: find('strip')?.id, type, ...event })
  await settle()
}

// It is taken to be as long as the window until it is known, and has half of that made before it
// and as much after it as shows whatever the next half brings.
assert.deepEqual(made(), [0, 11, 12])
await tell('layout', { height: 50, width: 300 })
assert.deepEqual(made(), [0, 8, 9])
await tell('scroll', { x: 30_000, y: 0 })
assert.deepEqual(made(), [398, 408, 11])
// A little further on it is as it was, and further it is not.
await tell('scroll', { x: 30_100, y: 0 })
assert.deepEqual(made(), [398, 408, 11])
await tell('scroll', { x: 30_200, y: 0 })
assert.deepEqual(made(), [400, 410, 11])
await tell('scroll', { x: 74_700, y: 0 })
assert.equal(made()[1], 999)

// Where an item is, in the middle, at either end, and as little as shows it.
const go = (index: number, place?: 'start' | 'center' | 'end') => {
  list.current?.scrollToItem(index, place)

  return (sent.at(-1) as { x: number }).x
}

assert.equal(go(100, 'start'), 7500)
assert.equal(go(100, 'center'), 7375)
assert.equal(go(100, 'end'), 7250)
await tell('scroll', { x: 7000, y: 0 })
assert.equal(go(100), 7250)
assert.equal(go(95), 7000)
assert.equal(go(80), 6000)
assert.equal(go(0, 'center'), 0)
assert.equal(typeof list.current?.focus, 'function')

// What is as long as all of them does not make what the list is in as long.
const [all] = find('strip')?.children ?? []

assert.deepEqual(nodes.get(all)?.props.style, [
  {
    d: {
      inset: { bottom: '0px', left: '0px', top: '0px' },
      position: 'Absolute',
      size: { width: '75000px' },
    },
  },
])

// With fewer of them it is no further than its end.
render(<Strip count={20} />)
await settle()
assert.equal(made()[1], 19)
render(<Strip count={0} />)
await settle()
assert.equal(made()[2], 0)

// The scrollbar knows what it scrolls though that comes after it, and Rust says when it shows
// and whether it is dragged.
const styles = () => JSON.stringify(props('bar')?.style)

assert.equal(props('bar')?.target, find('strip')?.id)
assert.match(styles(), /"opacity":0/u)
await send('bar', 'state', { dragging: true, shown: true })
assert.doesNotMatch(styles(), /"opacity":0/u)
assert.equal(props('bar')?.dragging, true)
assert.equal(props('thumb')?.dragging, true)

world.__host = host

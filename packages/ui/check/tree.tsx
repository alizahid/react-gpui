// Which rows a tree has, where the keys go in it, and which row they are at as the rows change.

import assert from 'node:assert/strict'
import type { TreeHandle, TreeRootProps } from '../src/index'
import {
  dispatch,
  find,
  heard,
  props,
  render,
  send,
  settle,
  tell,
  ui,
  useState,
} from './host'

const { Window } = await import('@react-gpui/core')
const { flatten, kept, pathTo } = await import('../src/tree-rows')

interface File {
  children?: File[]
  disabled?: boolean
  id: string
}

/** `a(b c(d) !e)` is a file with three in it, of which `c` has one and `e` is turned off. */
const files = (text: string) => {
  const parse = (at: { index: number }): File[] => {
    const list: File[] = []

    for (; at.index < text.length; at.index += 1) {
      const letter = text[at.index]

      if (letter === ')') {
        return list
      }
      if (letter === '(') {
        at.index += 1
        ;(list.at(-1) as File).children = parse(at)
      } else if (letter === '!') {
        at.index += 1
        list.push({ disabled: true, id: text[at.index] })
      } else if (letter !== ' ') {
        list.push({ id: letter })
      }
    }

    return list
  }

  return parse({ index: 0 })
}

const rows = (text: string, open: string) => flatten(files(text), new Set(open))
const names = (list: { item: File }[]) =>
  list.map(({ item }) => item.id).join('')

assert.equal(names(rows('a(b c(d) e) f() g', '')), 'afg')
assert.equal(names(rows('a(b c(d) e) f() g', 'acf')), 'abcdefg')
// JSON has a null for none.
assert.equal(
  flatten([{ children: null as never, id: 'a' }], new Set('a'))[0].branch,
  false
)
// What is open in one that is closed waits for it.
assert.equal(names(rows('a(b c(d) e) f() g', 'c')), 'afg')
assert.deepEqual(
  rows('a(b c(d) e) f() g', 'ac').map((row) => [
    row.depth,
    row.position,
    row.count,
    row.branch,
    row.open,
  ]),
  [
    [0, 1, 3, true, true],
    [1, 1, 3, false, false],
    [1, 2, 3, true, true],
    [2, 1, 1, false, false],
    [1, 3, 3, false, false],
    [0, 2, 3, true, false],
    [0, 3, 3, false, false],
  ]
)
assert.deepEqual(pathTo(files('a(b c(d) e) f'), 'd'), ['a', 'c'])
assert.equal(pathTo(files('a(b c(d) e) f'), 'x'), undefined)

// The row the keys are at, `d`, when it has moved, is hidden in something, or is gone.
const from = rows('a(b c(d) e) f', 'ac')

for (const [text, open, wanted] of [
  ['f a(e c(d) b)', 'ac', 'd'],
  ['a(b c(d) e) f', 'a', 'c'],
  ['a(b c(d) e) f', '', 'a'],
  ['a(b c() e) f', 'ac', 'e'],
  ['a(b c() !e) f', 'ac', 'f'],
  ['a(b c())', 'ac', 'c'],
  ['x y', '', 'x'],
] as const) {
  const now = rows(text, open)

  assert.equal(now[kept(from, 3, now)].item.id, wanted, `${text} ${open}`)
}

assert.equal(kept(from, 3, []), -1)

const scrolled: unknown[] = []
const world = globalThis as unknown as {
  __host: (op: string, payload?: string) => unknown
}
const host = world.__host

world.__host = (op, payload) => {
  if (op === 'rows') {
    const { index, to } = JSON.parse(payload ?? '')

    scrolled.push(to === 'nearest' ? index : [index, to])
  }

  return host(op, payload)
}

const tree: { current: TreeHandle | null } = { current: null }
const drawn: string[] = []
let set: (props: Partial<TreeRootProps<File>>) => void
const first = files('a(b c(d) !e) f(g h) !i k')

function Files() {
  const [given, setGiven] = useState<Partial<TreeRootProps<File>>>({})

  set = setGiven

  return (
    <Window height={300} width={400}>
      <ui.Tree.Root
        aria-label="tree"
        items={first}
        onExpandedChange={tell}
        onSelect={tell}
        ref={tree}
        renderItem={renderItem}
        {...given}
      />
    </Window>
  )
}

const renderItem = ({ item }: { item: File }) => {
  drawn.push(item.id)

  return (
    <ui.Tree.Item aria-label={item.id}>
      <ui.Tree.ItemTrigger aria-label={`open ${item.id}`} />
    </ui.Tree.Item>
  )
}

render(<Files />)
await settle()

const change = async (given: Partial<TreeRootProps<File>>) => {
  set(given)
  await settle()
}
/** Each row there is, with `>` before the one the keys are at and `*` after one that is selected. */
const shown = () =>
  ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'k']
    .map((id) => {
      const row = props(id)

      return (
        row &&
        `${row.highlighted ? '>' : ''}${id}${row.selected === true ? '*' : ''}`
      )
    })
    .filter(Boolean)
    .join(' ')
const keys = async (...pressed: string[]) => {
  for (const key of pressed) {
    const plain = key.replace('shift-', '')
    const letter = plain.length === 1

    // biome-ignore lint/performance/noAwaitInLoops: one key is after the other
    await send('tree', 'key', {
      key: letter ? 'text' : plain,
      shift: plain !== key,
      text: letter ? plain : null,
    })
  }

  return shown()
}
const press = async (label: string, held = {}) => {
  await send(label, 'press', held)

  return shown()
}
const last = () => heard().at(-1)

assert.equal(shown(), 'a f i k')
assert.equal(props('a')?.['aria-expanded'], false)
assert.equal(props('k')?.['aria-expanded'], undefined)
assert.equal(props('f')?.['aria-level'], 1)
assert.equal(props('f')?.position, 2)
assert.equal(props('f')?.count, 4)
assert.equal(props('open k')?.disabled, true)
assert.equal(props('open k')?.['aria-hidden'], true)

// The keyboard comes to the first, and is scrolled to.
await send('tree', 'keyboard', { has: true, shown: true })
assert.equal(shown(), '>a f i k')
assert.deepEqual(scrolled.splice(0), [0])
// It goes round, past what is turned off.
assert.equal(await keys('up'), 'a f i >k')
assert.equal(await keys('up'), 'a >f i k')
assert.equal(await keys('home', 'left'), '>a f i k')
// Only the two rows that it goes from and to are drawn again.
drawn.length = 0
await keys('down')
assert.deepEqual(drawn.splice(0).sort(), ['a', 'f'])

// Right opens and goes in, and Left goes out and closes.
assert.equal(await keys('home', 'right'), '>a b c e f i k')
assert.deepEqual(last(), {
  expanded: ['a'],
  opened: ['a'],
  type: 'expandedChange',
})
assert.equal(await keys('right', 'down', 'right', 'right'), 'a b c >d e f i k')
assert.equal(props('d')?.['aria-level'], 3)
assert.equal(await keys('left', 'left', 'left'), '>a b c e f i k')
assert.equal(await keys('left'), '>a f i k')
assert.deepEqual(last(), { expanded: [], opened: [], type: 'expandedChange' })
// It opens each that is beside it.
assert.equal(await keys('*'), '>a b c e f g h i k')
assert.equal(await keys('end'), 'a b c e f g h i >k')

// Return selects one and opens it, or closes it.
assert.equal(await keys('home', 'enter'), '>a* f g h i k')
assert.deepEqual(heard().slice(-2), [
  { selected: ['a'], type: 'select' },
  { expanded: ['f'], opened: [], type: 'expandedChange' },
])
assert.equal(await press('g'), 'a f >g* h i k')
assert.deepEqual(heard(), [{ selected: ['g'], type: 'select' }])
// The arrow opens and selects nothing.
await send('open a', 'click')
assert.equal(shown(), 'a b c e f >g* h i k')
assert.equal(last() !== undefined, true)
// As a screen reader does on Windows.
await send('a', 'turn')
assert.equal(shown(), 'a f >g* h i k')
heard()
// It is gone into what is closed over it.
await send('open f', 'click')
assert.equal(shown(), 'a >f i k')
heard()

// Without the keyboard, or while the mouse is used, none is shown as the one the keys are at.
await send('tree', 'keyboard', { has: true, shown: false })
assert.equal(shown(), 'a f i k')
assert.equal(props('f')?.active, true)
await send('tree', 'keyboard', { has: false, shown: false })
// It comes back to where it was, as after a dialog, or to what the app has selected since.
const back = async () => {
  await send('tree', 'keyboard', { has: false, shown: false })
  await send('tree', 'keyboard', { has: true, shown: true })

  return shown()
}

await press('a')
await press('k')
await keys('up')
assert.equal(await back(), 'a b c e >f i k*')
await change({ selected: ['b'] })
assert.equal(await back(), 'a >b* c e f i k')
await change({})
await keys('end')
heard()

// Several, by what is held down.
assert.equal(props('tree')?.['aria-multiselectable'], false)
await change({ multiple: true })
assert.equal(props('tree')?.['aria-multiselectable'], true)
await press('b')
assert.equal(await press('k', { secondary: true }), 'a b* c e f i >k*')
assert.equal(await press('b', { secondary: true }), 'a >b c e f i k*')
assert.equal(await press('f', { shift: true }), 'a b* c* e >f* i k')
assert.equal(await press('a', { shift: true }), '>a* b* c e f i k')
assert.equal(await keys('shift-down', 'shift-down'), 'a b* >c* e f i k')
assert.equal(await keys('down', 'shift-down'), 'a b c e f* i >k*')
// A range stops at the end.
assert.equal(await keys('shift-down'), 'a b c e f* i >k*')
assert.equal(await keys('space'), 'a b c e f* i >k')
assert.equal(await keys('all'), 'a* b* c* e f* i >k*')
heard()

// By what they are called.
const called: Record<string, string> = { a: 'Read', b: 'red one', k: 'red two' }

await change({ itemText: ({ id }) => called[id] ?? id, selected: [] })
assert.equal(await keys('home', 'r'), 'a >b c e f i k')
// The same letter again is the next one with it, round to the first.
assert.equal(await keys('r', 'r'), '>a b c e f i k')

const { now } = Date
let time = now()

Date.now = () => time
time += 5000
assert.equal(await keys('r', 'e', 'd', 'space', 't'), 'a b c e f i >k')
assert.equal(last(), undefined)
time += 5000
assert.equal(await keys('space'), 'a b c e f i >k')
assert.deepEqual(last(), { selected: ['k'], type: 'select' })
Date.now = now

// The app says what is open and what is selected, and the row stays the same as others change.
await change({ expanded: ['f'], selected: ['h'] })
assert.equal(shown(), 'a f g h* i >k')
await keys('up')
assert.equal(shown(), 'a f g >h* i k')
await keys('left', 'left')
assert.equal(shown(), 'a >f g h* i k')
await keys('down')
scrolled.length = 0
await change({ expanded: ['f'], items: files('k f(h g b) a'), selected: [] })
assert.equal(shown(), 'a b f >g h k')
await change({ expanded: ['f'], items: files('k f(h b) a'), selected: [] })
assert.equal(shown(), 'a >b f h k')
heard()

// One that is loaded when it is opened.
await change({ expanded: ['a'], items: files('a() k') })
assert.equal(props('a')?.['aria-expanded'], true)
await change({ expanded: ['a'], items: files('a(b) k'), selected: [] })
assert.equal(shown().replace('>', ''), 'a b k')

// One that the app does not open is not among those of the next.
await change({ expanded: [], items: first, selected: [] })
await send('open a', 'click')
await send('open f', 'click')
assert.deepEqual((last() as { expanded: string[] }).expanded, ['f'])

// It opens what an item is in, and scrolls there when that is drawn.
await change({ items: files('a(b c(d)) f'), selected: [] })
assert.equal(shown().replace('>', ''), 'a f')
scrolled.length = 0
tree.current?.reveal('d', 'center')
await settle()
assert.equal(shown().replace('>', ''), 'a b c d f')
assert.deepEqual((last() as { opened: string[] }).opened.sort(), ['a', 'c'])
assert.deepEqual(scrolled, [[3, 'center']])
tree.current?.reveal('b')
tree.current?.reveal('none')
assert.deepEqual(scrolled, [[3, 'center'], 1])
// More than one at once, and what both are in is opened once.
await change({ items: files('p(q(r) s(t))'), selected: [] })
heard()
tree.current?.reveal('r')
tree.current?.reveal('t')
await settle()
assert.deepEqual(
  heard().map((event) => (event as { opened: string[] }).opened),
  [['p', 'q'], ['s']]
)
assert.deepEqual(find('t')?.props['aria-level'], 3)

// A page is as many as show, less one.
const long = Array.from({ length: 500 }, (_, id) => ({ id: `${id}` }))

await change({ items: long })
dispatch('event', {
  before: 0,
  count: 500,
  end: 10,
  height: 300,
  id: tree.current?.id,
  start: 0,
  type: 'rows',
})
await settle()
await keys('home', 'pagedown')
assert.equal(props('9')?.highlighted, true)
await keys('pagedown', 'pageup', 'pageup')
assert.equal(props('0')?.highlighted, true)

// One that is turned off does nothing and none is at the keys.
await change({ disabled: true, items: long })
assert.equal(props('0')?.highlighted, false)
assert.equal(props('0')?.disabled, true)
assert.equal(find('tree')?.props.disabled, true)
heard()

// A key the tree has no use for comes with the row the keys are at, and not one for a field in it.
const f2 = async () => {
  dispatch('event', { id: find('tree')?.id, key: 'f2', type: 'keyDown' })
  await settle()

  return heard().map((event) => (event as { id?: string }).id)
}

await change({ onKeyDown: tell })
assert.deepEqual(await f2(), ['a'])
await send('tree', 'keyboard', { has: false, shown: false })
assert.deepEqual(await f2(), [])

world.__host = host

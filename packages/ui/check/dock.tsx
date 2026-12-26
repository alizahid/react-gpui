// What becomes of a layout, who keeps it, and that no panel is drawn again for it.

import assert from 'node:assert/strict'
import type { DockLayout, DockPlace } from '../src/index'
import {
  dispatch,
  find,
  heard,
  nodes,
  props,
  render,
  send,
  settle,
  tell,
  told,
  ui,
  useState,
} from './host'

const { App, Window } = await import('@react-gpui/core')
const { fit } = await import('../src/dock-layout')

/** As it is stored: JSON has nothing that is `undefined`. */
const same = (layout: unknown, wanted: object) =>
  assert.deepEqual(JSON.parse(JSON.stringify(layout)), wanted)

const row: DockLayout = {
  center: {
    children: [{ panels: ['a', 'b', 'c'], selected: 'b' }, { panels: ['d'] }],
    orientation: 'horizontal',
  },
  left: { panels: ['e'], size: 200 },
}
const moved = (id: string, to?: DockPlace) => ui.moveDockPanel(row, id, to)

// One that has just what there is stays the same object.
assert.equal(fit(row, ['a', 'b', 'c', 'd', 'e']), row)
// The next one shows in place of one that is gone, a group with none goes, and what is left alone
// in a split takes its place. One that is new goes to the first group in the middle.
same(fit(row, ['a', 'c', 'new']), {
  center: { panels: ['a', 'c', 'new'], selected: 'new' },
})
same(fit(row, ['a', 'c', 'd', 'e']).center, {
  children: [{ panels: ['a', 'c'], selected: 'c' }, { panels: ['d'] }],
  orientation: 'horizontal',
})
same(fit(row, []), {})
same(fit({}, ['a', 'b']), { center: { panels: ['a', 'b'] } })
// One that is in two places is in the first.
same(
  fit({ center: { panels: ['a'] }, left: { panels: ['a'], size: 9 } }, ['a']),
  { center: { panels: ['a'] } }
)

// Among the tabs of its own group, where `index` counts it too.
for (const [index, wanted] of [
  [0, 'abc'],
  [2, 'bac'],
  [3, 'bca'],
  [undefined, 'bca'],
] as const) {
  const { center } = moved('a', { index, panel: 'b' })

  assert.ok(center && 'children' in center)
  same(center.children[0], {
    panels: [...wanted],
    selected: 'a',
  })
}

// Beside a group in a split that goes the same way it is one more there, and halves its place.
same(moved('b', { panel: 'd', side: 'left' }).center, {
  children: [
    { panels: ['a', 'c'], selected: 'c' },
    { panels: ['b'], selected: 'b', weight: 0.5 },
    { panels: ['d'], weight: 0.5 },
  ],
  orientation: 'horizontal',
})
// Across that, the two are a split of their own.
same(moved('b', { panel: 'd', side: 'bottom' }).center, {
  children: [
    { panels: ['a', 'c'], selected: 'c' },
    {
      children: [{ panels: ['d'] }, { panels: ['b'], selected: 'b' }],
      orientation: 'vertical',
    },
  ],
  orientation: 'horizontal',
})
// Its own group splits, a side does too and stays as wide, and one that has none left is gone.
same(moved('d', { panel: 'e', side: 'top' }), {
  center: {
    panels: ['a', 'b', 'c'],
    selected: 'b',
  },
  left: {
    children: [{ panels: ['d'], selected: 'd' }, { panels: ['e'] }],
    orientation: 'vertical',
    size: 200,
  },
})
assert.equal(moved('e', { panel: 'd' }).left, undefined)
assert.equal(moved('a', { panel: 'a' }), row)
// Without a place, and with one that is not there, it goes to the middle.
assert.deepEqual(moved('e'), moved('e', { panel: 'gone' }))
same(ui.moveDockPanel({}, 'a'), { center: { panels: ['a'] } })
// A side opens for one that is shown.
same(
  ui.selectDockPanel({ left: { open: false, panels: ['e'], size: 9 } }, 'e'),
  { left: { open: true, panels: ['e'], selected: 'e', size: 9 } }
)
assert.equal(ui.selectDockPanel(row, 'gone'), row)

let drawn = 0

function Content() {
  drawn += 1

  return null
}

let set: (state: { layout?: DockLayout; open: string[] }) => void = () =>
  undefined

function Editor({ refuses }: { refuses?: boolean }) {
  const [state, change] = useState<{ layout?: DockLayout; open: string[] }>({
    layout: row,
    open: ['a', 'b', 'c', 'd', 'e'],
  })
  set = change

  const { layout, open } = state

  return (
    <ui.Dock.Root
      aria-label="dock"
      empty={<ui.Button aria-label="nothing" />}
      layout={layout}
      onChange={(event, app) => {
        tell(event, app)

        if (!refuses) {
          change({ ...state, layout: event.layout })
        }
      }}
      renderGroup={({ panels }) => (
        <>
          <ui.Dock.TabList>
            {panels.map(({ id, title }) => (
              <ui.Dock.Tab aria-label={`tab ${id}`} key={id} panel={id}>
                <ui.Dock.TabClose aria-label={`close ${title}`} />
              </ui.Dock.Tab>
            ))}
          </ui.Dock.TabList>
          <ui.Dock.Content aria-label={`with ${panels[0].id}`} />
        </>
      )}
      renderHandle={(orientation) => (
        <ui.Dock.Handle aria-label={`handle ${orientation}`} />
      )}
    >
      {open.map((id) => (
        <ui.Dock.Panel
          id={id}
          key={id}
          onClose={
            id === 'e'
              ? undefined
              : (event) =>
                  change({
                    ...state,
                    open: open.filter((other) => other !== event.panel),
                  })
          }
          title={`panel ${id}`}
        >
          <Content />
        </ui.Dock.Panel>
      ))}
    </ui.Dock.Root>
  )
}

const show = async (dock: React.ReactNode) => {
  render(
    <App>
      <Window title="check">{dock}</Window>
    </App>
  )
  await settle()
}

/** The nodes that were given the keyboard. */
const focused: unknown[] = []
const global = globalThis as unknown as {
  __host: (op: string, payload?: string) => unknown
}
const host = global.__host

global.__host = (op, payload) => {
  if (op === 'focus') {
    focused.push(JSON.parse(payload ?? '').id)
  }

  return host(op, payload)
}

const layoutOf = () => {
  const event = heard().at(-1) as { layout: DockLayout; type: string }

  assert.equal(event?.type, 'change')

  return event.layout
}

await show(<Editor />)
assert.deepEqual(told, [])
assert.equal(drawn, 5)

// Each panel is directly in the dock, and what draws it is told which.
assert.equal(props('panel b')?.role, 'TabPanel')
assert.equal(find('panel b')?.parent, find('dock')?.id)
assert.equal(props('with a')?.shown, 'b')
assert.equal(props('tab b')?.selected, true)
assert.equal(props('tab a')?.selected, false)
assert.equal(find('close panel e'), undefined)

const kept = find('panel d')?.id

// A drag draws no panel again. That the app renders, to store what comes of it, is the app's.
await send('tab d', 'dragStart')
assert.equal(drawn, 5)
assert.equal(props('tab d')?.dragging, true)
assert.equal(props('dock')?.dragging, 'd')
await send('dock', 'release', { to: { index: 1, panel: 'a' } })
assert.equal(props('dock')?.dragging, undefined)
same(layoutOf().center, {
  panels: ['a', 'd', 'b', 'c'],
  selected: 'd',
})
assert.equal(props('with a')?.shown, 'd')
assert.equal(find('panel d')?.id, kept)

// Let go where nothing would come of it.
await send('tab d', 'dragStart')
await send('dock', 'release', { to: null })
assert.equal(props('tab d')?.dragging, false)
assert.deepEqual(told, [])

// One that shows is not shown again.
await send('tab d', 'change')
assert.deepEqual(told, [])
await send('tab b', 'change')
assert.equal(props('with a')?.shown, 'b')
layoutOf()

// It closes once the app has taken it away, by its button and by its tab. The next is shown.
await send('close panel b', 'click')
assert.equal(find('panel b'), undefined)
assert.equal(props('with a')?.shown, 'c')
same(layoutOf().center, {
  panels: ['a', 'd', 'c'],
  selected: 'c',
})
await send('tab c', 'close')
assert.equal(props('with a')?.shown, 'd')
layoutOf()

// A side is as many pixels as it is given, and what is in a split shares that.
await send('handle horizontal', 'change', { sizes: [150, 1] })
assert.equal(layoutOf().left?.size, 150)
set({ layout: row, open: ['a', 'b', 'c', 'd', 'e'] })
await settle()

const inner = [...nodes].filter(
  ([, node]) => node.props['aria-label'] === 'handle horizontal'
)
const [between] = inner.at(-1) ?? []

heard()
dispatch('event', {
  id: between,
  sent: { sizes: [1.5, 0.5] },
  type: 'change',
})
await settle()

const split = layoutOf().center

assert.ok(split && 'children' in split)
assert.deepEqual(
  split.children.map(({ weight }) => weight),
  [1.5, 0.5]
)

// What is put away is not drawn, and has its place still. One opened by the app is shown.
set({
  layout: { ...row, left: { open: false, panels: ['e'], size: 200 } },
  open: ['a', 'b', 'c', 'd', 'e', 'new'],
})
await settle()
assert.equal(find('tab e'), undefined)
assert.ok(find('panel e'))
assert.equal(props('with a')?.shown, 'new')
assert.equal(layoutOf().left?.open, false)

// The keyboard goes from a tab that is closed to the one in its place, and with one that is moved.
// It does not come back to one that was put away.
set({ layout: row, open: ['a', 'b', 'c', 'd', 'e'] })
await settle()
await send('tab b', 'focus')
await send('tab b', 'close')
assert.deepEqual(focused.splice(0), [find('tab c')?.id])
await send('tab c', 'focus')
await send('tab c', 'dragStart')
await send('dock', 'release', { to: { panel: 'd', side: 'bottom' } })
assert.deepEqual(focused.splice(0), [find('tab c')?.id])
// The button that closes one has it by then, if that was pressed.
set({ layout: row, open: ['a', 'b', 'c', 'd', 'e'] })
await settle()
await send('tab b', 'focus')
await send('tab b', 'blur')
await send('close panel b', 'focus')
await send('close panel b', 'click')
assert.deepEqual(focused.splice(0), [find('tab c')?.id])
set({ layout: row, open: ['a', 'b', 'c', 'd', 'e'] })
await settle()
await send('tab e', 'focus')

for (const shown of [false, true]) {
  set({
    layout: { ...row, left: { open: shown, panels: ['e'], size: 200 } },
    open: ['a', 'b', 'c', 'd', 'e'],
  })
  // biome-ignore lint/performance/noAwaitInLoops: one after the other
  await settle()
}

assert.ok(find('tab e'))
assert.deepEqual(focused, [])

// One that is closed while it is dragged is not put anywhere.
await send('tab b', 'dragStart')
set({ layout: row, open: ['a', 'c', 'd', 'e'] })
await settle()
heard()
await send('dock', 'release', { to: { panel: 'd' } })
assert.deepEqual(told, [])
assert.equal(props('dock')?.dragging, undefined)

// With none of them there is what the app has for that.
set({ layout: row, open: [] })
await settle()
assert.ok(find('nothing'))
assert.equal(layoutOf().center, undefined)

// What the app does not store does not happen.
await show(<Editor key="another" refuses />)
await send('tab a', 'change')
assert.equal(told.length, 1)
assert.equal(props('with a')?.shown, 'b')
heard()

// It is told once what a layout comes to, though each render makes that again.
function Inline() {
  const [times, setTimes] = useState(0)

  return (
    <ui.Dock.Root
      aria-label={`told ${times}`}
      layout={{ center: { panels: ['one', 'gone'] } }}
      onChange={() => setTimes(times + 1)}
      renderGroup={() => <ui.Dock.Content />}
    >
      <ui.Dock.Panel id="one" title="One" />
    </ui.Dock.Root>
  )
}

await show(<Inline />)
assert.ok(find('told 1'))

// A handle that is turned off while it is held is not held, then or later.
let turn: (disabled: boolean) => void = () => undefined
let refs = 0
const ref = () => {
  refs += 1
}

function Off() {
  const [disabled, setDisabled] = useState(false)
  turn = setDisabled

  return (
    <ui.Dock.Root
      defaultLayout={row}
      renderGroup={({ selected }) => <ui.Dock.Tab panel={selected} ref={ref} />}
      renderHandle={(way) => (
        <ui.Dock.Handle aria-label={way} disabled={disabled} />
      )}
    >
      {['a', 'b', 'c', 'd', 'e'].map((id) => (
        <ui.Dock.Panel id={id} key={id} title={id} />
      ))}
    </ui.Dock.Root>
  )
}

await show(<Off />)
assert.equal(refs, 3)

// A tab is called what its panel is, and not that and the name of what closes it.
assert.deepEqual(
  [...nodes.values()]
    .filter(({ kind }) => kind === 'ui.dock-tab')
    .slice(-3)
    .map((tab) => tab.props['aria-label']),
  ['e', 'b', 'd']
)
await send('horizontal', 'drag', { dragging: true })
assert.equal(props('horizontal')?.dragging, true)

for (const disabled of [true, false]) {
  turn(disabled)
  // biome-ignore lint/performance/noAwaitInLoops: one after the other
  await settle()
  assert.equal(props('horizontal')?.dragging, false)
}

// A tab gives its ref its handle once, and not each time it renders.
assert.equal(refs, 3)

// Without a `layout` it keeps its own, and no panel is drawn again whatever becomes of it.
drawn = 0
await show(
  <ui.Dock.Root
    aria-label="own"
    onChange={tell}
    renderGroup={({ panels, selected }) => (
      <ui.Dock.Tab
        aria-label={`${panels.map(({ id }) => id)} ${selected}`}
        panel={selected}
      />
    )}
  >
    <ui.Dock.Panel id="one" title="One">
      <Content />
    </ui.Dock.Panel>
    {[<ui.Dock.Panel id="two" key="two" title="Two" />]}
  </ui.Dock.Root>
)
assert.ok(find('one,two one'))
same(layoutOf(), { center: { panels: ['one', 'two'] } })
await send('one,two one', 'dragStart')
await send('own', 'release', { to: { index: 2, panel: 'two' } })
assert.ok(find('two,one one'))
layoutOf()
assert.equal(drawn, 1)

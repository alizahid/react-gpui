// `bun check.tsx` runs the components in the real reconciler, against a stand-in for the host: who
// keeps the value, what each part is told of it, and the sums.

import assert from 'node:assert/strict'

interface Node {
  children: number[]
  kind: string
  parent?: number
  props: Record<string, unknown>
}

const nodes = new Map<number, Node>()
const later = globalThis.setTimeout

const take = (id: number) => {
  const { parent } = nodes.get(id) ?? {}
  const around = parent === undefined ? undefined : nodes.get(parent)

  if (around) {
    around.children = around.children.filter((child) => child !== id)
  }
}

const put = (parent: number, id: number, before?: number) => {
  take(id)

  const around = nodes.get(parent) ?? { children: [], kind: '', props: {} }
  const at =
    before === undefined
      ? around.children.length
      : around.children.indexOf(before)

  around.children.splice(at, 0, id)
  nodes.set(parent, around)
  Object.assign(nodes.get(id) as Node, { parent })
}

const change = ([command, id, given, before]: [
  string,
  number,
  // biome-ignore lint/suspicious/noExplicitAny: what it is depends on the command
  any,
  number | undefined,
]) => {
  if (command === 'create') {
    nodes.set(id, { children: [], kind: given, props: {} })
  } else if (command === 'props') {
    Object.assign(nodes.get(id) as Node, { props: given })
  } else if (command === 'append' || command === 'insert') {
    put(id, given, before)
  } else if (command === 'remove') {
    take(given)
  }
}

;(globalThis as Record<string, unknown>).__host = (
  op: string,
  payload?: string
) => {
  const data = payload === undefined ? undefined : JSON.parse(payload)

  if (op === 'runtime') {
    return JSON.stringify({ platform: 'macos', theme: 'dark' })
  }
  if (op === 'draws') {
    return 'true'
  }
  if (
    op === 'log' &&
    data.level === 'error' &&
    !data.message.startsWith('Error: not this')
  ) {
    throw new Error(data.message)
  }
  if (op === 'timer') {
    later(() => dispatch('timer', data.id), data.ms)
  }
  if (op === 'openUrl') {
    opened.push(data)
  }
  if (op === 'commit') {
    data.forEach(change)
  }
}

const opened: unknown[] = []

const dispatch = (kind: string, payload: unknown) =>
  (
    globalThis as unknown as {
      __dispatch: (kind: string, payload: string) => void
    }
  ).__dispatch(kind, JSON.stringify(payload))

const { render, Text } = await import('@react-gpui/core')
const { useState } = await import('react')
const ui = await import('./src/index')

const settle = () => new Promise((resolve) => later(resolve, 10))

/** The one node with this `aria-label` that is there now. */
const find = (label: string) => {
  const there = (id: number, node: Node): boolean =>
    node.parent === undefined ||
    ((nodes.get(node.parent)?.children.includes(id) ?? false) &&
      (node.parent === 1 || there(node.parent, nodes.get(node.parent) as Node)))

  for (const [id, node] of nodes) {
    if (node.props['aria-label'] === label && there(id, node)) {
      return { id, ...node }
    }
  }
}

const props = (label: string) => find(label)?.props

/** What Rust sends when something is done to a control. */
const send = async (label: string, type: string, sent?: object) => {
  dispatch('event', { id: find(label)?.id, sent, type })
  await settle()
}

const told: unknown[] = []
const tell = (event: object, app: { openUrl?: unknown }) => {
  assert.equal(typeof app.openUrl, 'function')
  told.push(event)
}
const heard = () => told.splice(0)

function Kept() {
  const [on, setOn] = useState(false)

  return (
    <>
      <ui.Checkbox
        aria-label="refused"
        checked={false}
        onChange={(event, app) => tell(event, app)}
      />
      <ui.Checkbox
        aria-label="stored"
        checked={on}
        indeterminate={!on}
        onChange={(event) => setOn(event.checked)}
      >
        <ui.CheckboxIndicator aria-label="mark" />
      </ui.Checkbox>
    </>
  )
}

/** A slider that goes no further than half way. */
function Half() {
  const [value, setValue] = useState(0.5)

  return (
    <ui.Slider
      max={1}
      onChange={(event) => setValue(Math.min(event.value, 0.5))}
      onRelease={tell}
      step={0.1}
      value={value}
    >
      <ui.SliderThumb aria-label="half" />
    </ui.Slider>
  )
}

let show: (src: string | undefined) => void = () => undefined

function Picture() {
  const [src, setSrc] = useState<string | undefined>('one.png')
  show = setSrc

  return (
    <ui.Avatar>
      {src ? <ui.AvatarImage aria-label="picture" src={src} /> : null}
      <ui.AvatarFallback aria-label="initials" />
    </ui.Avatar>
  )
}

const all = (
  <>
    <Kept />
    <ui.Switch aria-label="switch" defaultChecked onChange={tell}>
      <ui.SwitchTrack aria-label="track">
        <ui.SwitchThumb aria-label="thumb" />
      </ui.SwitchTrack>
    </ui.Switch>
    <ui.Toggle aria-label="alone" value="alone" />
    <ui.ToggleGroup defaultValue={['left']} onChange={tell}>
      <ui.Toggle aria-label="left" value="left" />
      <ui.Toggle aria-label="right" value="right" />
    </ui.ToggleGroup>
    <ui.ToggleGroup disabled multiple onChange={tell}>
      <ui.Toggle
        aria-label="bold"
        onChange={() => {
          throw new Error('not this')
        }}
        value="bold"
      />
      <ui.Toggle aria-label="italic" disabled={false} value="italic" />
    </ui.ToggleGroup>
    <ui.ToggleGroup aria-label="toggles off" disabled>
      <ui.ToggleGroup>
        <ui.Toggle aria-label="toggle in two" value="x" />
      </ui.ToggleGroup>
    </ui.ToggleGroup>
    <ui.RadioGroup disabled>
      <ui.RadioGroup>
        <ui.Radio aria-label="radio in two" value="x" />
      </ui.RadioGroup>
    </ui.RadioGroup>
    <ui.RadioGroup defaultValue="a" onChange={tell}>
      <ui.Radio aria-label="a" value="a">
        <ui.RadioIndicator aria-label="dot" />
      </ui.Radio>
      <ui.Radio aria-label="b" value="b" />
    </ui.RadioGroup>
    <ui.Tabs defaultValue="one" onChange={tell}>
      <ui.TabList>
        <ui.Tab aria-label="tab one" value="one" />
        <ui.Tab aria-label="tab two" value="two" />
      </ui.TabList>
      <ui.TabPanel aria-label="panel one" value="one" />
      <ui.TabPanel aria-label="panel two" value="two" />
    </ui.Tabs>
    <ui.Collapsible defaultOpen onChange={tell}>
      <ui.CollapsibleTrigger aria-label="less" />
      <ui.CollapsiblePanel aria-label="more" />
    </ui.Collapsible>
    {[false, true].map((multiple) => (
      <ui.Accordion key={`${multiple}`} multiple={multiple} onChange={tell}>
        {['x', 'y'].map((value) => (
          <ui.AccordionItem
            aria-label={`${value} ${multiple}`}
            key={value}
            value={value}
          >
            <ui.AccordionHeader aria-label={`header ${value} ${multiple}`}>
              <ui.AccordionTrigger aria-label={`open ${value} ${multiple}`} />
            </ui.AccordionHeader>
            <ui.AccordionPanel aria-label={`panel ${value} ${multiple}`} />
          </ui.AccordionItem>
        ))}
      </ui.Accordion>
    ))}
    <ui.Accordion defaultValue={['x']} onChange={tell}>
      <ui.AccordionItem aria-label="kept" value="x" />
      <ui.AccordionTrigger aria-label="stray" />
    </ui.Accordion>
    <ui.Link
      aria-label="broken"
      href="https://example.com"
      onClick={() => {
        throw new Error('not this')
      }}
    />
    <ui.Link
      aria-label="link"
      href="https://example.com"
      onClick={(event) => told.push(event.type)}
    >
      <Text>Read</Text>
    </ui.Link>
    <ui.Slider
      defaultValue={0.3}
      max={1}
      onChange={tell}
      onRelease={tell}
      step={0.1}
    >
      <ui.SliderTrack aria-label="line">
        <ui.SliderIndicator aria-label="filled" />
      </ui.SliderTrack>
      <ui.SliderThumb aria-label="volume" />
    </ui.Slider>
    <Half />
    <ui.Slider aria-label="price" defaultValue={[2, 8]} onChange={tell}>
      <ui.SliderThumb />
      <ui.SliderThumb aria-label="most" />
    </ui.Slider>
    {[undefined, 5, -1, 40, Number.NaN].map((value) => (
      <ui.Progress
        aria-label={`done ${value}`}
        key={`${value}`}
        max={20}
        value={value}
      >
        <ui.ProgressIndicator
          aria-label={`bar ${value}`}
          style={{ width: { ':indeterminate': '30%' } }}
        />
      </ui.Progress>
    ))}
    <ui.Progress aria-label="of nobody knows" max={Number.NaN} value={5}>
      <ui.ProgressIndicator aria-label="none" />
    </ui.Progress>
    <Picture />
    <ui.Table aria-label="table">
      <ui.TableRow aria-label="row" />
    </ui.Table>
  </>
)

render(all)
await settle()

// The app has the value, and what it does not store is not kept.
await send('refused', 'change', { checked: true })
assert.deepEqual(heard(), [{ checked: true, type: 'change' }])
assert.equal(props('refused')?.checked, false)
assert.equal(props('mark')?.indeterminate, true)
assert.equal(props('stored')?.checked, false)
await send('stored', 'change', { checked: true })
assert.equal(props('mark')?.indeterminate, false)
assert.equal(props('mark')?.checked, true)

// The control has it, and each part of it is told.
assert.equal(props('thumb')?.checked, true)
await send('switch', 'change', { checked: false })
assert.deepEqual(heard(), [{ checked: false, type: 'change' }])
for (const part of ['switch', 'track', 'thumb']) {
  assert.equal(props(part)?.checked, false)
}

await send('alone', 'change', { pressed: true })
assert.equal(props('alone')?.pressed, true)

// Pressing one lets go of the other, and pressing it again of that.
await send('right', 'change', { pressed: true })
assert.deepEqual(heard(), [{ type: 'change', value: ['right'] }])
assert.deepEqual(
  [props('left')?.pressed, props('right')?.pressed],
  [false, true]
)
await send('right', 'change', { pressed: false })
assert.deepEqual(heard(), [{ type: 'change', value: [] }])
assert.deepEqual(
  [props('bold')?.disabled, props('italic')?.disabled],
  [true, true]
)
assert.equal(props('toggles off')?.disabled, true)
assert.equal(props('toggle in two')?.disabled, true)
assert.equal(props('radio in two')?.disabled, true)
await send('bold', 'change', { pressed: true })
await send('italic', 'change', { pressed: true })
assert.deepEqual(heard()[1], { type: 'change', value: ['bold', 'italic'] })

assert.equal(props('dot')?.checked, true)
await send('b', 'change', { checked: true })
assert.deepEqual(heard(), [{ type: 'change', value: 'b' }])
assert.deepEqual([props('a')?.checked, props('b')?.checked], [false, true])
assert.equal(props('dot')?.checked, false)

assert.equal(props('panel one')?.role, 'TabPanel')
await send('tab two', 'change', { selected: true })
await send('tab two', 'change', { selected: true })
assert.deepEqual(heard(), [{ type: 'change', value: 'two' }])
assert.equal(props('panel one'), undefined)
assert.ok(props('panel two'))

assert.equal(props('less')?.open, true)
await send('less', 'change', { open: false })
assert.deepEqual(heard(), [{ open: false, type: 'change' }])
assert.equal(props('more'), undefined)

async function opens(multiple: boolean) {
  await send(`open x ${multiple}`, 'change', { open: true })
  await send(`open y ${multiple}`, 'change', { open: true })
  assert.deepEqual(
    heard().map((event) => (event as { value: string[] }).value),
    [['x'], multiple ? ['x', 'y'] : ['y']]
  )
  assert.equal(props(`x ${multiple}`)?.open, multiple)
  assert.equal(Boolean(props(`panel x ${multiple}`)), multiple)
  assert.equal(props(`header y ${multiple}`)?.role, 'Heading')
  await send(`open y ${multiple}`, 'change', { open: false })
  assert.equal(props(`panel y ${multiple}`), undefined)
  heard()
}

await opens(false)
await opens(true)

// One that is in no item opens and closes none.
await send('stray', 'change', { open: true })
assert.deepEqual(heard(), [])
assert.equal(props('kept')?.open, true)

await send('link', 'click')
assert.deepEqual(heard(), ['click'])
assert.equal(opened.length, 1)

// It goes there though the app's own handler fails, as in a browser.
await send('broken', 'click')
assert.equal(opened.length, 2)

const volume = find('volume')?.parent as number
dispatch('event', { id: volume, sent: { value: [0.4] }, type: 'change' })
await settle()
assert.deepEqual(heard(), [{ type: 'change', value: 0.4 }])
assert.equal(nodes.get(volume)?.props.value, 0.4)
assert.equal(props('volume')?.role, 'Slider')

// The host names a switch and a tab by the text in them if it is told that they are.
assert.equal(props('switch')?.role, 'Switch')
assert.equal(props('tab one')?.role, 'Tab')

// What it is let go at is what the app stored, and not what it was told of.
const half = find('half')?.parent as number
dispatch('event', { id: half, sent: { value: [0.6] }, type: 'change' })
await Promise.resolve()
dispatch('event', { id: half, sent: { value: [0.6] }, type: 'release' })
await settle()
assert.deepEqual(heard(), [{ type: 'release', value: 0.5 }])
assert.equal(props('price')?.role, 'Slider')
assert.ok(props('most'))

assert.deepEqual(
  [undefined, 5, -1, 40, Number.NaN].map((value) => {
    const { indeterminate, 'aria-numeric-value': done } =
      props(`done ${value}`) ?? {}

    return [indeterminate, done]
  }),
  [
    [true, undefined],
    [false, 5],
    [false, 0],
    [false, 20],
    [false, 0],
  ]
)
assert.match(JSON.stringify(props('bar 5')?.style), /25%/u)
assert.match(JSON.stringify(props('bar undefined')?.style), /30%/u)
assert.equal(props('of nobody knows')?.['aria-numeric-value'], 0)
assert.match(JSON.stringify(props('none')?.style), /"0%"/u)

// What stands in for the picture is there until it is loaded, and again for the next.
assert.ok(props('initials'))
await send('picture', 'load')
assert.equal(props('initials'), undefined)
show('two.png')
await settle()
assert.ok(props('initials'))
await send('picture', 'load')
await send('picture', 'error', {})
assert.ok(props('initials'))
await send('picture', 'load')
show(undefined)
await settle()
assert.ok(props('initials'))

// One that is back before the next was there is still loaded.
show('one.png')
await settle()
await send('picture', 'load')
show('two.png')
await settle()
show('one.png')
await settle()
assert.equal(props('initials'), undefined)

const pages = (page: number, total: number, visible?: number) =>
  ui
    .paginate({ page, total, visible })
    .items.map((item) =>
      item.type === 'page' ? item.page : `${item.from}-${item.to}`
    )
    .join(' ')

assert.equal(pages(1, 1), '')
assert.equal(pages(1, 7), '1 2 3 4 5 6 7')
assert.equal(pages(1, 10), '1 2 3 4 5 6-9 10')
assert.equal(pages(4, 10), '1 2 3 4 5 6-9 10')
assert.equal(pages(5, 10), '1 2-3 4 5 6 7-9 10')
assert.equal(pages(10, 10), '1 2-5 6 7 8 9 10')

const upTo = (last: number) => Array.from({ length: last }, (_, at) => at + 1)

for (const visible of [5, 5.5, 6, 7, 8.9, 12]) {
  for (const total of upTo(30)) {
    for (const page of upTo(total)) {
      const { items, next, previous } = ui.paginate({ page, total, visible })
      const named = items.flatMap((item) =>
        item.type === 'page'
          ? [item.page]
          : upTo(item.to).filter((other) => other >= item.from)
      )

      // Each page once and in order, no more than were asked for, and this one among them.
      assert.deepEqual(named, total > 1 ? upTo(total) : [])
      assert.ok(items.length <= visible, `${page} of ${total}: ${items.length}`)
      assert.ok(
        total === 1 ||
          items.some((item) => item.type === 'page' && item.page === page)
      )
      assert.deepEqual(
        [previous, next],
        [page > 1 ? page - 1 : undefined, page < total ? page + 1 : undefined]
      )
    }
  }
}

process.stdout.write('ui is right\n')
process.exit(0)

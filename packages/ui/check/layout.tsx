// What is laid out: panels, a grid, and what comes and goes.

import assert from 'node:assert/strict'
import {
  find,
  frame,
  heard,
  nodes,
  props,
  render,
  send,
  settle,
  Text,
  tell,
  ui,
  useState,
} from './host'

const {
  GridItem,
  GridLayout,
  NavPage,
  NavStack,
  Presence,
  Resizable,
  ResizableHandle,
  ResizablePanel,
} = ui

const later = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

{
  let rendered = 0
  let off: (off: boolean) => void = () => undefined

  function Heavy() {
    rendered += 1

    return <Text>Heavy</Text>
  }

  function Panels() {
    const [disabled, setDisabled] = useState(false)

    off = setDisabled

    return (
      <Resizable>
        <ResizablePanel aria-label="Files" defaultSize="25%" onResize={tell}>
          <Heavy />
        </ResizablePanel>
        <ResizableHandle aria-label="Width" disabled={disabled} />
        <ResizablePanel>
          <Heavy />
        </ResizablePanel>
      </Resizable>
    )
  }

  render(<Panels />)
  await settle()
  assert.equal(rendered, 2)
  await send('Width', 'drag', { dragging: true })
  assert.equal(props('Width')?.dragging, true)
  await send('Files', 'resize', { size: 200, share: '20%' })
  assert.deepEqual(heard(), [{ type: 'resize', size: 200, share: '20%' }])
  assert.equal(rendered, 2)
  await send('Width', 'drag', { dragging: false })
  assert.equal(props('Width')?.dragging, false)
  // One that is turned off while it is held hears of nothing more.
  await send('Width', 'drag', { dragging: true })
  off(true)
  await settle()
  off(false)
  await settle()
  assert.equal(props('Width')?.dragging, false)
}

for (const controlled of [false, true]) {
  const start = [
    { id: 'a', col: 0, row: 0, icon: <Text>O</Text> },
    { id: 'b', col: 1, row: 0, minColSpan: 2 },
  ]
  // The host is told what it knows of, and an element cannot be sent to it.
  const known = ([{ icon: _, ...first }, ...others]: typeof start) => [
    first,
    ...others,
  ]
  const sent = [
    { id: 'a', col: 0, row: 1, colSpan: 1, rowSpan: 1 },
    { id: 'b', col: 1, row: 0, colSpan: 2, rowSpan: 1 },
  ]
  // What the app had in an area of its own is still there.
  const moved = start.map((area, at) => ({ ...area, ...sent[at] }))

  render(
    <GridLayout
      aria-label="Boxes"
      onChange={tell}
      {...(controlled ? { areas: start } : { defaultAreas: start })}
    >
      <GridItem aria-label="Orders" id="a" />
      <GridItem id="b" />
    </GridLayout>
  )
  // biome-ignore lint/performance/noAwaitInLoops: one is done before the next
  await settle()
  assert.deepEqual(props('Boxes')?.areas, known(start))
  await send('Boxes', 'change', { areas: sent })
  assert.deepEqual(heard(), [{ type: 'change', areas: moved }])
  // One that is controlled goes nowhere unless the app stores it.
  assert.deepEqual(props('Boxes')?.areas, known(controlled ? start : moved))
  await send('Orders', 'drag', { dragging: true })
  assert.equal(props('Orders')?.dragging, true)
}

{
  const how = { damping: 20, from: { opacity: 0 }, stiffness: 200 }
  const state = (label: string) => {
    const { entering, exiting, spring } = props(label) ?? {}

    return { entering, exiting, phase: (spring as { phase?: unknown })?.phase }
  }
  const still = { entering: false, exiting: false, phase: 1 }
  const comes = { entering: true, exiting: false, phase: 0 }
  const goes = { entering: false, exiting: true, phase: 0 }
  const show = (item?: string) =>
    render(
      <Presence
        aria-label="Item"
        duration={30}
        present={item !== undefined}
        spring={how}
        style={{ opacity: 1 }}
      >
        <Text aria-label="Its name">{item}</Text>
      </Presence>
    )

  show()
  await settle()
  assert.equal(props('Item'), undefined)
  show('Orders')
  await settle()
  await frame()
  // It has been drawn once by now, at the end it comes from.
  assert.deepEqual(state('Item'), comes)
  await frame()
  assert.deepEqual(state('Item'), still)
  show()
  await settle()
  // It goes as it was, and turns round if it is to be there after all.
  assert.deepEqual(state('Item'), goes)
  assert.notEqual(props('Its name'), undefined)
  show('Visitors')
  await settle()
  assert.deepEqual(state('Item'), still)
  show()
  await later(60)
  assert.equal(props('Item'), undefined)
}

{
  let began = 0

  function Counted({ name }: { name: string }) {
    useState(() => {
      began += 1
    })

    return (
      <NavPage
        aria-label={name}
        spring={{
          damping: 20,
          from: { left: '100%' },
          stiffness: 200,
          to: { left: 0 },
          under: { left: '-30%' },
        }}
      />
    )
  }

  const show = async (names: string, duration?: number) => {
    render(
      <NavStack aria-label="Pages" duration={duration}>
        {[...names].map((name) => (
          <Counted key={name} name={name} />
        ))}
      </NavStack>
    )
    await settle()
  }
  /** The pages from the bottom up: `A` for what is shown, `a` for what is not. */
  const pages = () =>
    (find('Pages')?.children ?? []).map((id) => {
      const page = nodes.get(id)?.props ?? {}
      const { from, phase } = page.spring as {
        from: { inset: { left: string } }
        phase: number
      }
      const name = page['aria-label'] as string
      const at = phase === 1 ? '' : ` at ${from.inset.left}`

      return page.covered ? name : name.toUpperCase() + at
    })

  await show('ab', 30)
  assert.deepEqual(pages(), ['a', 'B'])

  // Pushed: over the other, which goes the other way.
  await show('abc', 30)
  assert.deepEqual(pages(), ['a', 'B', 'C at 100%'])
  assert.equal(props('Pages')?.changing, true)
  await frame()
  await frame()
  assert.deepEqual(pages(), ['a', 'B at -30%', 'C'])
  await later(40)
  assert.deepEqual(pages(), ['a', 'b', 'C'])
  assert.equal(props('Pages')?.changing, false)

  // Popped, two at once: off the one that is under them.
  await show('a', 30)
  assert.deepEqual(pages(), ['A at -30%', 'C'])
  await frame()
  await frame()
  assert.deepEqual(pages(), ['A', 'C at 100%'])
  await later(40)
  assert.deepEqual(pages(), ['A'])

  // Replaced: over the other, as when it is pushed.
  await show('d', 30)
  await frame()
  await frame()
  assert.deepEqual(pages(), ['A at -30%', 'D'])
  await later(40)
  assert.deepEqual(pages(), ['D'])

  // With no time to do it in, it is done.
  await show('de')
  assert.deepEqual(pages(), ['d', 'E'])
  await show('d')
  assert.deepEqual(pages(), ['D'])

  // None of them began again when it was shown again.
  assert.equal(began, 5)
}

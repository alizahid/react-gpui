// What Rust is given to draw: where the axes start and end, what is written there, and what is on
// top of what.

import assert from 'node:assert/strict'
import type { ReactNode } from 'react'
import { useEffect } from 'react'
import type { ChartHoverEvent } from '../src/index'
import {
  find,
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

const { Chart, PieChart, RadarChart, SankeyChart } = ui

const rows = [
  { cost: 30, day: new Date(2024, 0, 1), month: 'Jan', visits: 12 },
  { cost: -10, day: new Date(2024, 1, 1), month: 'Feb', visits: null },
  { cost: 25, day: new Date(2024, 2, 1), month: 'Mar', visits: 47 },
]

let show: (chart: ReactNode) => void = () => undefined

function Shown() {
  const [chart, setChart] = useState<ReactNode>(null)

  show = setChart

  return chart
}

render(<Shown />)
await settle()

/** The parts of the chart called `chart` as Rust gets them, by what they are. */
const drawn = async (chart: ReactNode) => {
  show(chart)
  await settle()

  const of = (kind: string) =>
    (find('chart')?.children ?? [])
      .flatMap((id) => nodes.get(id) ?? [])
      .filter((node) => node.kind === kind)
      .map(({ props: { events, ...given } }) => given)
  const [axis = {}, up = {}] = of('ui.chart-axis')

  return {
    across: axis,
    marks: of('ui.chart-part'),
    said: props('chart')?.said as string[],
    text: axis.text as string[],
    up,
  }
}

const across = (
  <>
    <Chart.Grid stroke="#ff0000" />
    <Chart.XAxis color="#00ff00" />
  </>
)
const first = await drawn(
  <Chart.Root aria-label="chart" data={rows} onHover={tell} x="month">
    {across}
    <Chart.YAxis format={(value) => `${value}k`} stroke="#0000ff" />
    <Chart.Line y="visits" />
    <Chart.Line aria-label="Costs" dash={[4, 2]} y="cost" />
    <Chart.Tooltip aria-label="tip" cursor="#ff00ff">
      {({ index, values }) => <Text>{`${index} ${values.join()}`}</Text>}
    </Chart.Tooltip>
    <Text aria-label="over">Over it</Text>
  </Chart.Root>
)

// Names are one after the other, from edge to edge.
assert.deepEqual(first.across, {
  color: '#00ff00',
  max: 2,
  min: 0,
  text: ['Jan', 'Feb', 'Mar'],
  ticks: [0, 1, 2],
  up: false,
})
assert.deepEqual(first.up, {
  max: 50,
  min: -10,
  stroke: '#0000ff',
  text: ['-10k', '0k', '10k', '20k', '30k', '40k', '50k'],
  ticks: [-10, 0, 10, 20, 30, 40, 50],
  up: true,
})
assert.deepEqual(first.marks, [
  { kind: 'grid', stroke: '#ff0000' },
  { kind: 'line', slot: 0, values: [12, null, 47] },
  {
    'aria-label': 'Costs',
    dash: [4, 2],
    kind: 'line',
    slot: 0,
    values: [30, -10, 25],
  },
])
assert.deepEqual(first.said, [
  'Jan: visits 12k, Costs 30k',
  'Feb: Costs -10k',
  'Mar: visits 47k, Costs 25k',
])
assert.ok(find('over'))

// What is under the pointer, for the app and for its tooltip.
assert.equal(find('tip'), undefined)
await send('chart', 'hover', { index: 1 })
assert.deepEqual(heard(), [{ index: 1, type: 'hover', values: [null, -10] }])
assert.equal(props('tip')?.index, 1)
assert.equal(props('tip')?.cursor, '#ff00ff')
await send('chart', 'hover', { index: null })
assert.deepEqual(heard(), [{ index: null, type: 'hover', values: [] }])
assert.equal(find('tip'), undefined)

let appeared = 0

/** Something over a chart that says when it is there anew. */
function Over() {
  useEffect(() => {
    appeared += 1
  }, [])

  return null
}

const over = (disabled: boolean) =>
  drawn(
    <Chart.Root aria-label="chart" data={rows} disabled={disabled}>
      {disabled ? <Chart.Grid /> : null}
      {inside}
    </Chart.Root>
  )
const inside = (
  <>
    <Chart.Line y="cost" />
    <Chart.Tooltip aria-label="tip">{() => null}</Chart.Tooltip>
    <Over />
  </>
)

// One that is off is not told that the pointer has left, and so it says nothing of it.
await over(false)
await send('chart', 'hover', { index: 1 })
assert.ok(find('tip'))
await over(true)
assert.equal(find('tip'), undefined)
assert.equal(props('chart')?.live, false)
// What is in a fragment is still itself after something before that has come.
assert.equal(appeared, 1)

// A bar has a place as wide as every other's, and is from 0. Those of a stack are one slot.
const bars = await drawn(
  <Chart.Root aria-label="chart" barGap={2} data={rows} x="day">
    <Chart.XAxis format={(day: Date) => `${day.getMonth() + 1}`} />
    <Chart.Bar
      fill={(row: (typeof rows)[number]) =>
        row.cost < 0 ? '#ff0000' : '#00ff00'
      }
      stack="a"
      y="cost"
    />
    <Chart.Bar y="visits" />
    <Chart.Bar stack="a" y="cost" />
    <Chart.Bar stack="a" y="visits" />
  </Chart.Root>
)

assert.deepEqual(bars.across, {
  max: 2.5,
  min: -0.5,
  text: ['1', '2', '3'],
  ticks: [0, 1, 2],
  up: false,
})
// With no axis there is no text, and its ticks are still there for a grid.
assert.deepEqual(bars.up.text, [])
assert.deepEqual(bars.up.ticks, [-20, 0, 20, 40, 60, 80, 100])
assert.deepEqual(
  bars.marks.map(({ bases, slot, values }) => ({ bases, slot, values })),
  [
    { bases: [0, 0, 0], slot: 0, values: [30, -10, 25] },
    { bases: undefined, slot: 1, values: [12, null, 47] },
    { bases: [30, -10, 25], slot: 0, values: [60, -20, 50] },
    { bases: [60, 0, 50], slot: 0, values: [72, null, 97] },
  ]
)
assert.deepEqual(bars.marks[0]?.fill, ['#00ff00', '#ff0000', '#00ff00'])
assert.equal(props('chart')?.live, false)

// A date is where it is in the year, and its ticks are where the calendar has them.
const dated = await drawn(
  <Chart.Root aria-label="chart" data={rows} x="day">
    <Chart.XAxis />
    <Chart.Area y="visits" />
  </Chart.Root>
)

assert.deepEqual(
  props('chart')?.rows,
  rows.map(({ day }) => day.getTime())
)
assert.deepEqual(dated.text.slice(0, 3), ['01-01', '01-08', '01-15'])
assert.deepEqual(dated.up.min, 0)

/** What is written at the bottom from one date to another. */
const between = async (from: Date, to: Date, ticks?: number) => {
  const { text } = await drawn(
    <Chart.Root aria-label="chart" data={[{ at: from }, { at: to }]} x="at">
      <Chart.XAxis ticks={ticks} />
    </Chart.Root>
  )

  return text.join(' ')
}

assert.equal(
  await between(new Date(1995, 5, 1), new Date(2024, 0, 1)),
  '2000 2005 2010 2015 2020'
)
assert.equal(
  await between(new Date(2024, 0, 3), new Date(2024, 1, 2)),
  '01-08 01-15 01-22 01-29'
)
assert.equal(
  await between(new Date(2024, 0, 30), new Date(2024, 1, 2)),
  '01-30 12:00 01-31 12:00 02-01 12:00 02-02'
)
assert.equal(
  await between(new Date(2024, 0, 3, 9, 10), new Date(2024, 0, 3, 11, 20)),
  '09:30 10:00 10:30 11:00'
)
assert.equal(
  await between(new Date(2024, 0, 3, 9, 1), new Date(2024, 0, 3, 9, 2), 3),
  '09:01:00 09:01:15 09:01:30 09:01:45 09:02:00'
)
// Midnight in UTC, as a date with no time is read, is that day wherever this runs.
assert.equal(
  await between(new Date('2024-01-01'), new Date('2024-01-03'), 2),
  '01-01 01-02 01-03'
)

/** The y axis of a line through these values. */
const upOf = async (
  values: unknown[],
  axis: Parameters<typeof Chart.YAxis>[0] = {}
) => {
  const { up } = await drawn(
    <Chart.Root aria-label="chart" data={values.map((value) => ({ value }))}>
      <Chart.YAxis {...axis} />
      <Chart.Line y="value" />
    </Chart.Root>
  )

  return [up.min, up.max, up.ticks]
}

assert.deepEqual(await upOf([0.1, 0.3]), [
  0.1,
  0.3,
  [0.1, 0.15, 0.2, 0.25, 0.3],
])
assert.deepEqual(await upOf([1003, 1096]), [
  1000,
  1100,
  [1000, 1020, 1040, 1060, 1080, 1100],
])
// One value has some room around it, and none of what is not a number counts.
assert.deepEqual(await upOf([100, Number.NaN, '7', null]), [
  40,
  160,
  [40, 60, 80, 100, 120, 140, 160],
])
assert.deepEqual(await upOf([0]), [0, 1, [0, 0.2, 0.4, 0.6, 0.8, 1]])
assert.deepEqual(await upOf([]), [0, 1, []])
assert.deepEqual(await upOf([], { max: 4, min: 0, ticks: 2 }), [
  0,
  4,
  [0, 2, 4],
])
assert.deepEqual(await upOf([3, 9], { max: 12, min: 5 }), [
  5,
  12,
  [5, 6, 7, 8, 9, 10, 11, 12],
])
assert.deepEqual(await upOf([3, 9], { ticks: [4, 8, 20] }), [3, 9, [4, 8]])
assert.deepEqual(await upOf([3, 9], { ticks: 0 }), [3, 9, []])
assert.deepEqual(await upOf([3, 9], { ticks: -1 }), [3, 9, []])
assert.deepEqual(await upOf([0], { max: 0, ticks: 1 }), [-1, 0, [-1, 0]])
// An end that is no number is none.
assert.deepEqual(await upOf([0, 4], { min: Number.NaN, ticks: 2 }), [
  0,
  4,
  [0, 2, 4],
])

/** What is written at the bottom of a line through these numbers. */
const alongTo = async (
  at: number[],
  ticks?: number | number[],
  max?: number
) => {
  const { text } = await drawn(
    <Chart.Root
      aria-label="chart"
      data={at.map((value) => ({ at: value }))}
      x="at"
    >
      <Chart.XAxis max={max} ticks={ticks} />
      <Chart.Line y="at" />
    </Chart.Root>
  )

  return text.join(' ')
}

assert.equal(await alongTo([0.5, 3, 9]), '2 4 6 8')
assert.equal(await alongTo([0.5, 3, 9], [1, 9, 10]), '1 9')
assert.equal(await alongTo([7]), '7')
assert.equal(await alongTo([7], 2, 10), '8 10')
assert.equal(await alongTo([0, 1, 2]), '0 0.5 1 1.5 2')
assert.equal(await alongTo([7], 0), '')
assert.deepEqual(props('chart')?.rows, [7])

// Nothing is between two rows that are only counted.
const counted = await drawn(
  <Chart.Root aria-label="chart" data={rows}>
    <Chart.XAxis />
    <Chart.Line y="cost" />
  </Chart.Root>
)

assert.deepEqual(counted.text, ['0', '1', '2'])

/** The names that there are at the bottom of bars. */
const named = async (ticks: number | string[]) => {
  const { text } = await drawn(
    <Chart.Root aria-label="chart" data={rows} x="month">
      <Chart.XAxis ticks={ticks} />
      <Chart.Bar y="cost" />
    </Chart.Root>
  )

  return text.join(' ')
}

assert.equal(await named(2), 'Jan Mar')
assert.equal(await named(0), '')
assert.equal(await named(['Feb', 'Dec']), 'Feb')

// Of thousands of names no more are sent than there can be room for.
const many = await drawn(
  <Chart.Root
    aria-label="chart"
    data={Array.from({ length: 1000 }, (_, at) => ({ at: `${at}`, y: at }))}
    x="at"
  >
    <Chart.XAxis />
    <Chart.Line y="y" />
  </Chart.Root>
)

assert.deepEqual(many.text.slice(0, 3), ['0', '10', '20'])
assert.equal(many.text.length, 100)
assert.equal(many.said.length, 100)

// Around a middle everything is from 0, and there is a place for each row even of numbers.
const radar = await drawn(
  <RadarChart.Root aria-label="chart" data={rows.slice(2)} x="day">
    <Chart.Line y="visits" />
  </RadarChart.Root>
)

assert.equal(props('chart')?.round, true)
assert.equal(props('chart')?.rows, undefined)
assert.equal(radar.up.min, 0)

// A part that a chart does not read says so, and not nothing.
const late = /the Line of a chart has to be right inside its Root/u

assert.throws(() => Chart.Line({ y: 'visits' }), late)
assert.throws(
  () => RadarChart.Root({ children: <Chart.Bar y="cost" />, data: rows }),
  /has no bars/u
)

let hovered: ChartHoverEvent | undefined

await drawn(
  <PieChart.Root
    aria-label="chart"
    innerRadius="60%"
    onHover={(event) => {
      hovered = event
    }}
  >
    <PieChart.Slice aria-label="Rent" fill="#ff0000" value={3} />
    {[1, 2].map((value) => (
      <PieChart.Slice key={value} value={value} />
    ))}
  </PieChart.Root>
)
assert.deepEqual(props('chart')?.values, [3, 1, 2])
assert.deepEqual(props('chart')?.fills, ['#ff0000', null, null])
assert.deepEqual(props('chart')?.said, ['Rent: 3', '1', '2'])
await send('chart', 'hover', { index: 2 })
assert.deepEqual(hovered, { index: 2, type: 'hover', values: [2] })

await drawn(
  <SankeyChart.Root
    aria-label="chart"
    onHover={(event) => {
      hovered = event
    }}
  >
    <SankeyChart.Node fill="#ff0000" id="a" />
    <SankeyChart.Node id="b" label="Bee" />
    <SankeyChart.Node id="c" />
    <SankeyChart.Link source="a" target="b" value={3} />
    <SankeyChart.Link source="b" target="c" value={2} />
  </SankeyChart.Root>
)
assert.deepEqual(props('chart')?.names, ['a', 'Bee', 'c'])
assert.deepEqual(props('chart')?.sources, [0, 1])
assert.deepEqual(props('chart')?.targets, [1, 2])
assert.deepEqual(props('chart')?.said, ['a, Bee: 3', 'Bee, c: 2'])
await send('chart', 'hover', { index: 1 })
assert.deepEqual(hovered?.values, [3])
await send('chart', 'hover', { index: 4 })
assert.deepEqual(hovered?.values, [2])

const flow = (...ways: [source: string, target: string, value?: number][]) =>
  SankeyChart.Root({
    children: [
      ...['a', 'b', 'c'].map((id) => <SankeyChart.Node id={id} key={id} />),
      ...ways.map(([source, target, value = 1]) => (
        <SankeyChart.Link
          key={source + target}
          source={source}
          target={target}
          value={value}
        />
      )),
    ],
  })

assert.throws(() => flow(['a', 'z']), /no <SankeyChart.Node> called "z"/u)
assert.throws(
  () => flow(['a', 'b'], ['b', 'c'], ['c', 'b']),
  /comes back to itself/u
)
// One of nothing is not there, and so leads nowhere.
flow(['a', 'b'], ['b', 'a', 0])

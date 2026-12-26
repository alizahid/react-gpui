import type { Color } from '@react-gpui/core'
import {
  linearColorStop,
  linearGradient,
  Text,
  useTheme,
  View,
} from '@react-gpui/core'
import type { ChartHover } from '@react-gpui/ui'
import { Chart, PieChart, RadarChart, SankeyChart } from '@react-gpui/ui'
import type { ReactNode } from 'react'
import { useContext, useState } from 'react'
import { Button, Card, Colors, spacing } from './kit'

// A set for each theme: what stands out on white does not on black.
const HUES = {
  dark: { blue: '#3987e5', green: '#199e70', orange: '#d95926' },
  light: { blue: '#2a78d6', green: '#1baf7a', orange: '#eb6834' },
} as const satisfies Record<string, Record<string, Color>>

const DAY = 24 * 60 * 60 * 1000

const days = Array.from({ length: 60 }, (_, day) => ({
  at: new Date(Date.UTC(2026, 0, 5) + day * DAY),
  // Nobody counted for three days.
  visits:
    day > 20 && day < 24
      ? null
      : Math.round(900 + day * 12 + Math.sin(day / 3) * 260),
}))

const quarters = [
  { change: 14, desktop: 42, mobile: 28, quarter: 'Q1' },
  { change: -9, desktop: 38, mobile: 33, quarter: 'Q2' },
  { change: 6, desktop: 51, mobile: 30, quarter: 'Q3' },
  { change: 21, desktop: 47, mobile: 46, quarter: 'Q4' },
]

const skills = [
  { last: 6, now: 8, skill: 'Speed' },
  { last: 7, now: 7, skill: 'Strength' },
  { last: 3, now: 6, skill: 'Reach' },
  { last: 8, now: 9, skill: 'Balance' },
  { last: 5, now: 4, skill: 'Patience' },
]

// The text of a chart has the font and the colour of its style.
function useChart() {
  const colors = useContext(Colors)
  const { theme } = useTheme()

  return {
    colors,
    hues: HUES[theme],
    style: { color: colors.muted, fontSize: 12, height: 200 },
  }
}

// What a tooltip says is any node, and so is what it looks like. The parts of a chart are read
// from it and not rendered, so this is a function that returns one and not a component.
function tip(
  colors: ReturnType<typeof useChart>['colors'],
  say: (hover: ChartHover) => ReactNode
) {
  return (
    <Chart.Tooltip
      cursor={colors.muted}
      style={{
        paddingX: spacing.sm,
        paddingY: 4,
        background: colors.background,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 6,
      }}
    >
      {(hover) => (
        <Text style={{ color: colors.text, fontSize: 13 }}>{say(hover)}</Text>
      )}
    </Chart.Tooltip>
  )
}

/** A chart has no legend of its own: it is some text beside a colour. */
function Legend({ items }: { items: Record<string, Color> }) {
  const colors = useContext(Colors)

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
      {Object.entries(items).map(([name, color]) => (
        <View
          key={name}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
          }}
        >
          <View
            style={{
              width: 10,
              height: 10,
              borderRadius: 2,
              background: color,
            }}
          />
          <Text style={{ color: colors.text, fontSize: 13 }}>{name}</Text>
        </View>
      ))}
    </View>
  )
}

function Lines() {
  const { colors, hues, style } = useChart()
  const [empty, setEmpty] = useState(false)
  const data = empty ? [] : days

  return (
    <Card title="a chart, by the day" wide>
      <Chart.Root aria-label="Visits by day" data={data} style={style} x="at">
        <Chart.Grid stroke={colors.border} />
        <Chart.XAxis stroke={colors.muted} />
        <Chart.YAxis format={(visits) => `${visits / 1000}k`} />
        <Chart.Area
          curve="smooth"
          fill={linearGradient(
            180,
            linearColorStop(`${hues.blue}66`, 0),
            linearColorStop(`${hues.blue}00`, 1)
          )}
          stroke={hues.blue}
          strokeWidth={2}
          y="visits"
        />
        {tip(
          colors,
          ({ index, values }) =>
            `${days[index]?.at.toISOString().slice(0, 10)}: ${values[0] ?? 'not counted'}`
        )}
        {/* What is no part of the chart is drawn over it. */}
        {empty ? <Text>Nobody was here yet</Text> : null}
      </Chart.Root>
      <View style={{ flexDirection: 'row' }}>
        <Button
          label={empty ? 'Show the visits' : 'Show none'}
          onPress={() => setEmpty(!empty)}
        />
      </View>
    </Card>
  )
}

function Bars() {
  const { colors, hues, style } = useChart()

  return (
    <Card title="bars, stacked and beside each other">
      <Chart.Root
        aria-label="Sales by quarter"
        barGap={2}
        data={quarters}
        style={style}
        x="quarter"
      >
        <Chart.Grid stroke={colors.border} />
        <Chart.XAxis />
        <Chart.YAxis />
        <Chart.Bar fill={hues.blue} stack="sales" y="desktop" />
        <Chart.Bar fill={hues.green} radius={4} stack="sales" y="mobile" />
        <Chart.Bar fill={hues.orange} radius={4} y="change" />
        {tip(
          colors,
          ({ index, values: [desktop, mobile, change] }) =>
            `${quarters[index]?.quarter}: ${desktop} + ${mobile}, ${change}%`
        )}
      </Chart.Root>
      <Legend
        items={{
          Desktop: hues.blue,
          Mobile: hues.green,
          'Change in %': hues.orange,
        }}
      />
    </Card>
  )
}

function Ring() {
  const { colors, hues, style } = useChart()
  const costs = [
    { fill: hues.blue, name: 'Rent', value: 900 },
    { fill: hues.green, name: 'Food', value: 400 },
    { fill: hues.orange, name: 'Travel', value: 200 },
  ]
  const [hovered, setHovered] = useState<number | null>(null)
  const { name, value } = costs[hovered ?? -1] ?? {
    name: 'In all',
    value: 1500,
  }

  return (
    <Card title="a ring">
      <PieChart.Root
        aria-label="Costs"
        gap={2}
        innerRadius="65%"
        onHover={({ index }) => setHovered(index)}
        style={style}
      >
        {costs.map((cost) => (
          <PieChart.Slice
            aria-label={cost.name}
            fill={cost.fill}
            key={cost.name}
            value={cost.value}
          />
        ))}
        <View style={{ alignItems: 'center' }}>
          <Text style={{ color: colors.text, fontSize: 24 }}>{value}</Text>
          <Text>{name}</Text>
        </View>
      </PieChart.Root>
      <Legend
        items={Object.fromEntries(costs.map((cost) => [cost.name, cost.fill]))}
      />
    </Card>
  )
}

function Radar() {
  const { colors, hues, style } = useChart()

  return (
    <Card title="around a middle">
      <RadarChart.Root
        aria-label="Skills"
        data={skills}
        style={style}
        x="skill"
      >
        <RadarChart.Grid axis="both" stroke={colors.border} />
        <RadarChart.XAxis />
        <RadarChart.Area
          fill={`${hues.blue}44`}
          stroke={hues.blue}
          strokeWidth={2}
          y="now"
        />
        <RadarChart.Line
          dash={[4, 3]}
          stroke={hues.orange}
          strokeWidth={2}
          y="last"
        />
        {tip(
          colors,
          ({ index, values: [now, last] }) =>
            `${skills[index]?.skill}: ${now}, and ${last} last year`
        )}
      </RadarChart.Root>
      <Legend items={{ Now: hues.blue, 'Last year': hues.orange }} />
    </Card>
  )
}

const flows = [
  { source: 'Search', target: 'Site', value: 300 },
  { source: 'Ads', target: 'Site', value: 120 },
  { source: 'Site', target: 'Trial', value: 200 },
  { source: 'Site', target: 'Left', value: 220 },
  { source: 'Trial', target: 'Paid', value: 90 },
  { source: 'Trial', target: 'Left', value: 110 },
]

const places = ['Search', 'Ads', 'Site', 'Trial', 'Paid', 'Left']

function Flows() {
  const { colors, hues, style } = useChart()

  return (
    <Card title="from where to where" wide>
      <SankeyChart.Root
        aria-label="Visitors"
        gap={24}
        nodeWidth={8}
        style={style}
      >
        {places.map((place) => (
          <SankeyChart.Node
            fill={place === 'Left' ? colors.muted : hues.blue}
            id={place}
            key={place}
          />
        ))}
        {flows.map(({ source, target, value }) => (
          <SankeyChart.Link
            fill={target === 'Left' ? `${colors.muted}44` : `${hues.blue}44`}
            key={`${source} ${target}`}
            source={source}
            target={target}
            value={value}
          />
        ))}
        {tip(colors, ({ index, values }) => {
          // The nodes are counted first, and then the links.
          const flow = flows[index - places.length]

          return flow
            ? `${flow.source} to ${flow.target}: ${values[0]}`
            : `${places[index]}: ${values[0]}`
        })}
      </SankeyChart.Root>
    </Card>
  )
}

export function Charts() {
  return (
    <>
      <Lines />
      <Bars />
      <Ring />
      <Radar />
      <Flows />
    </>
  )
}

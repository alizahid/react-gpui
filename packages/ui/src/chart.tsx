import type { Background, Color } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import type { ReactNode } from 'react'
import { isValidElement } from 'react'
import type { ChartValue, Scale } from './axis'
import { inUtc, rangeOf, scaleOf, textsOf } from './axis'
import { flat, partsOf } from './children'
import type { FigureProps, NativeFigureProps } from './figure'
import { ChartTooltip, Figure, lost } from './figure'

export interface RadarChartRootProps<Row extends object = object>
  extends FigureProps {
  /** The rows, in their order. */
  data: readonly Row[]
  /**
   * The field of a row that says where it is along the x axis: a number, a `Date`, or the name of
   * a category. Without it the rows are counted from 0.
   */
  x?: keyof Row & string
}

export interface ChartRootProps<Row extends object = object>
  extends RadarChartRootProps<Row> {
  /**
   * How far the bars of a row are from each other, in pixels.
   * @default 0
   */
  barGap?: number
}

interface MarkProps {
  /**
   * What a screen reader calls it.
   * @default the name of the field
   */
  'aria-label'?: string
  /** The field of a row that it draws. Where that is not a number, there is a gap. */
  y: string
}

interface CurveProps extends MarkProps {
  /**
   * How it goes from one row to the next. `smooth` goes no higher and no lower than the rows do.
   * @default 'linear'
   */
  curve?: 'linear' | 'smooth' | 'step'
  /** How long the dashes of the line and the gaps between them are, in pixels, as `[4, 2]`. */
  dash?: readonly number[]
  /**
   * How wide the line is, in pixels.
   * @default 1
   */
  strokeWidth?: number
}

export interface ChartLineProps extends CurveProps {
  /**
   * How wide the dot at each row is, in pixels.
   * @default 0
   */
  dots?: number
  /**
   * Its colour.
   * @default the colour of the chart's text
   */
  stroke?: Color
}

export interface ChartAreaProps extends CurveProps {
  /**
   * What it is filled with.
   * @default the colour of the chart's text
   */
  fill?: Background
  /** The areas with the same one of these are on top of each other. */
  stack?: string
  /** The colour of the line along its top. Without it there is no line. */
  stroke?: Color
}

export interface ChartBarProps<Row extends object = object> extends MarkProps {
  /**
   * What the bars are filled with, or a function that says it of each.
   * @default the colour of the chart's text
   */
  fill?: Background | ((row: Row, index: number) => Background)
  /**
   * How round the end of a bar is, in pixels.
   * @default 0
   */
  radius?: number
  /** The bars with the same one of these are on top of each other. The rest are side by side. */
  stack?: string
  /** How wide a bar is at most, in pixels. Without it, the bars have 4/5 of the room there is. */
  width?: number
}

export interface ChartAxisProps<Value extends ChartValue = ChartValue> {
  /**
   * The colour of its text.
   * @default the colour of the chart's text
   */
  color?: Color
  /** What is written at a value. */
  format?: (value: Value) => string
  /** Where it ends. Without it, that is where the data does, or the next tick up. */
  max?: Value
  /** Where it starts. Without it, that is where the data does, or the next tick down. */
  min?: Value
  /** The colour of its line. Without it there is none. That of the x axis is at 0, if 0 is there. */
  stroke?: Color
  /**
   * About how many ticks it has, or the values they are at. At `0` nothing is written.
   * An x axis of names has as many as there is room for, unless this says otherwise.
   * @default 5
   */
  ticks?: number | readonly Value[]
}

export interface ChartGridProps {
  /**
   * Which axis has a line at each of its ticks.
   * @default 'y'
   */
  axis?: 'x' | 'y' | 'both'
  /** How long the dashes and the gaps between them are, in pixels, as `[4, 2]`. */
  dash?: readonly number[]
  /**
   * The colour of the lines.
   * @default the colour of the chart's text
   */
  stroke?: Color
}

/** What an app says of a mark, whichever kind it is. */
interface MarkOf
  extends MarkProps,
    Omit<Partial<ChartLineProps & ChartAreaProps & ChartBarProps>, 'y'> {}

interface Mark extends MarkOf {
  key: string | null
  kind: 'area' | 'bar' | 'line'
}

interface NativeChartProps extends NativeFigureProps {
  barGap?: number
  count: number
  round?: boolean
  /** Where each row is along the x axis, if that is not its index. */
  rows?: (number | null)[]
}

interface NativeAxisProps extends Scale {
  color?: Color
  stroke?: Color
  /** Empty if the app has no such axis: it is for the grid and the rest then. */
  text: string[]
  up: boolean
}

interface NativePartProps
  extends Omit<MarkOf, 'fill' | 'key' | 'kind' | 'y'>,
    ChartGridProps {
  /** What each is on top of. */
  bases?: number[]
  fill?: Background | Background[]
  kind: 'area' | 'bar' | 'grid' | 'line'
  /** Which of the bars beside each other it is. */
  slot?: number
  values?: (number | null)[]
}

const NativeChart = requireNativeComponent<NativeChartProps>('ui.chart')
const NativeAxis = requireNativeComponent<NativeAxisProps>('ui.chart-axis')
const NativePart = requireNativeComponent<NativePartProps>('ui.chart-part')

/**
 * At most so many of the rows, evenly. There is no room for more names than these, and nobody has
 * a screen reader read more.
 */
const some = (rows: readonly unknown[], most = 100) =>
  most > 0
    ? [...rows.keys()].filter(
        (row) => row % Math.ceil(rows.length / most) === 0
      )
    : []

/** A line through what the rows have in one field. */
export function ChartLine(_: ChartLineProps): ReactNode {
  throw lost('Line')
}

/** What is under a line, down to nothing or to the area it is on top of. */
export function ChartArea(_: ChartAreaProps): ReactNode {
  throw lost('Area')
}

/** A bar for each row. */
export function ChartBar<Row extends object>(_: ChartBarProps<Row>): ReactNode {
  throw lost('Bar')
}

/** What is written along the bottom of a chart, or around a round one. */
export function ChartXAxis<Value extends ChartValue>(
  _: ChartAxisProps<Value>
): ReactNode {
  throw lost('XAxis')
}

/** What is written up the side of a chart, or from the middle of a round one. */
export function ChartYAxis(_: ChartAxisProps<number>): ReactNode {
  throw lost('YAxis')
}

/** Lines behind the data, at the ticks of an axis. */
export function ChartGrid(_: ChartGridProps): ReactNode {
  throw lost('Grid')
}

const KINDS = new Map<unknown, Mark['kind']>([
  [ChartArea, 'area'],
  [ChartBar, 'bar'],
  [ChartLine, 'line'],
])

const PARTS = new Set<unknown>([
  ...KINDS.keys(),
  ChartGrid,
  ChartTooltip,
  ChartXAxis,
  ChartYAxis,
])

const kindOf = (child: ReactNode) =>
  isValidElement(child) ? KINDS.get(child.type) : undefined

const fieldOf = (row: object | undefined, field: string) =>
  (row as Record<string, unknown> | undefined)?.[field]

const numberIn = (row: object | undefined, field: string) => {
  const value = fieldOf(row, field)

  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

const placeIn = (row: object, field: string): ChartValue | null => {
  const value = fieldOf(row, field)

  if (value instanceof Date || typeof value === 'number') {
    return Number.isFinite(Number(value)) ? value : null
  }

  return value === null || value === undefined ? null : String(value)
}

/** Where each mark is in each row: those of a stack are on top of each other. */
function stacked(marks: readonly Mark[], data: readonly object[]) {
  // What is above nothing is stacked up from there, and what is below it down.
  const ends = new Map<string, [above: number[], below: number[]]>()

  return marks.map(({ kind, stack, y }) => {
    const values = data.map((row) => numberIn(row, y))

    if (stack === undefined) {
      return { values }
    }

    const key = `${kind} ${stack}`
    const [above, below] = ends.get(key) ?? [
      data.map(() => 0),
      data.map(() => 0),
    ]
    const bases: number[] = []
    const tops = values.map((value, row) => {
      const end = value !== null && value < 0 ? below : above
      const base = end[row] as number

      bases.push(base)
      end[row] = base + (value ?? 0)

      return value === null ? null : base + value
    })

    ends.set(key, [above, below])

    return { bases, values: tops }
  })
}

/** Which of the bars beside each other a mark is. Those of a stack are the same one. */
function slotsOf(marks: readonly Mark[]) {
  const names = marks.map(({ key, kind, stack }) =>
    kind === 'bar' ? `${stack ?? key}` : undefined
  )
  const slots = [...new Set(names.filter((name) => name !== undefined))]

  return names.map((name) => (name === undefined ? 0 : slots.indexOf(name)))
}

/** The x axis: numbers and dates by their value if they can be, and otherwise a place a row. */
function alongOf(
  xs: readonly (ChartValue | null)[],
  { format, ...axis }: ChartAxisProps<never>,
  { bars, counted, round }: { bars: boolean; counted: boolean; round: boolean }
) {
  const { ticks } = axis
  const first = xs.find((x) => x !== null)
  const dates = first instanceof Date

  if ((dates || typeof first === 'number') && !(bars || round)) {
    const rows = xs.map((x) =>
      x === null || typeof x === 'string' ? null : Number(x)
    )
    const utc = dates && inUtc(rows.filter((row) => row !== null))
    const range = rangeOf(rows)
    // The only row there is says more than what is on either side of it.
    const only =
      range &&
      range.min === range.max &&
      (axis.min ?? axis.max ?? ticks) === undefined
    const scale = scaleOf(range, only ? { ticks: [range.min] } : axis, {
      counted,
      dates,
      utc,
    })
    const at = scale.ticks.map((tick) => (dates ? new Date(tick) : tick))

    return { rows, scale, text: textsOf(at, format, utc) }
  }

  // Half a place on either side of a bar, or of the only row there is.
  const half = bars || xs.length < 2 ? 0.5 : 0
  const wanted =
    typeof ticks === 'object' ? new Set(ticks.map(String)) : undefined
  const shown = wanted
    ? [...xs.keys()].filter((row) => wanted.has(String(xs[row])))
    : some(xs, ticks as number | undefined)

  return {
    scale: {
      max: Math.max(xs.length - 1, 0) + half,
      min: -half,
      ticks: shown,
    },
    text: textsOf(
      shown.map((row) => xs[row] ?? null),
      format
    ),
  }
}

/** The y axis. */
function upOf(
  drawn: ReturnType<typeof stacked>,
  axis: ChartAxisProps<number>,
  filled: boolean
) {
  const range = rangeOf(
    drawn.flatMap(({ bases = [], values }) => [...values, ...bases])
  )

  return scaleOf(
    // A line can be anywhere, but what is filled is filled from nothing.
    range && filled
      ? { max: Math.max(range.max, 0), min: Math.min(range.min, 0) }
      : range,
    axis,
    { round: true }
  )
}

/** What a screen reader says: what each row has, and of thousands only some. */
function saidOf(
  xs: readonly (ChartValue | null)[],
  marks: readonly Mark[],
  valuesOf: (index: number) => (number | null)[],
  [xAxis, yAxis]: [ChartAxisProps<never>?, ChartAxisProps<number>?]
) {
  const rows = some(xs)
  const names = textsOf(
    rows.map((row) => xs[row] ?? null),
    xAxis?.format
  )

  return rows.flatMap((row, index) => {
    const values = valuesOf(row)
    const texts = textsOf(values, yAxis?.format)
    const each = marks.flatMap(({ y, 'aria-label': name = y }, mark) =>
      values[mark] === null ? [] : [`${name} ${texts[mark]}`]
    )

    return each.length > 0 ? [`${names[index]}: ${each.join(', ')}`] : []
  })
}

/** What both kinds of chart are: the same data, across or around. */
function Plot({
  barGap,
  children: given,
  data,
  round,
  x,
  ...props
}: ChartRootProps & { round: boolean }) {
  const children = flat(given)
  const marks = children.flatMap((child) => {
    const kind = kindOf(child)

    return isValidElement<MarkOf>(child) && kind
      ? [{ ...child.props, key: child.key, kind }]
      : []
  })
  const [xAxis] = partsOf<ChartAxisProps<never>>(children, ChartXAxis)
  const [yAxis] = partsOf(children, ChartYAxis)
  const [tooltip] = partsOf(children, ChartTooltip)
  const xs = data.map((row, index) =>
    x === undefined ? index : placeIn(row, x)
  )
  const along = alongOf(xs, xAxis?.props ?? {}, {
    bars: marks.some(({ kind }) => kind === 'bar'),
    counted: x === undefined,
    round,
  })
  const drawn = stacked(marks, data)
  const up = upOf(
    drawn,
    yAxis?.props ?? {},
    round || marks.some(({ kind }) => kind !== 'line')
  )
  const slots = slotsOf(marks)
  const valuesOf = (index: number) =>
    marks.map(({ y }) => numberIn(data[index], y))

  return (
    <Figure
      {...props}
      chartTooltip={tooltip?.props}
      count={data.length}
      native={NativeChart}
      own={{ barGap, count: data.length, round, rows: along.rows }}
      said={saidOf(xs, marks, valuesOf, [xAxis?.props, yAxis?.props])}
      valuesOf={valuesOf}
    >
      <NativeAxis
        {...along.scale}
        color={xAxis?.props.color}
        stroke={xAxis?.props.stroke}
        text={xAxis ? along.text : []}
        up={false}
      />
      <NativeAxis
        {...up}
        color={yAxis?.props.color}
        stroke={yAxis?.props.stroke}
        text={yAxis ? textsOf(up.ticks, yAxis.props.format) : []}
        up
      />
      {partsOf(children, ChartGrid).map(({ key, props: grid }) => (
        <NativePart {...grid} key={key} kind="grid" />
      ))}
      {marks.map(({ fill, key, y: _y, ...mark }, index) => (
        <NativePart
          {...mark}
          {...drawn[index]}
          fill={typeof fill === 'function' ? data.map(fill) : fill}
          key={key}
          slot={slots[index]}
        />
      ))}
      {children.filter(
        (child) => !(isValidElement(child) && PARTS.has(child.type))
      )}
    </Figure>
  )
}

/** Lines, areas and bars of the same rows, on two axes. */
export function ChartRoot<Row extends object>(props: ChartRootProps<Row>) {
  return <Plot {...(props as unknown as ChartRootProps)} round={false} />
}

/** Lines and areas of the same rows, around a middle. */
export function RadarChartRoot<Row extends object>(
  props: RadarChartRootProps<Row>
) {
  if (flat(props.children).some((child) => kindOf(child) === 'bar')) {
    throw new Error('a <RadarChart.Root> has no bars')
  }

  return <Plot {...(props as unknown as RadarChartRootProps)} round />
}

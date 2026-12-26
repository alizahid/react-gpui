import type { Background } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import type { ReactNode } from 'react'
import { flat, isPart, partsOf } from './children'
import type { FigureProps, NativeFigureProps } from './figure'
import { ChartTooltip, Figure, lost } from './figure'

export interface PieChartRootProps extends FigureProps {
  /**
   * How far the slices are from each other, in pixels.
   * @default 0
   */
  gap?: number
  /**
   * The radius of the hole of a ring: in pixels, or as `'60%'` of the whole radius.
   * @default 0
   */
  innerRadius?: number | `${number}%`
}

export interface PieChartSliceProps {
  /** What a screen reader calls it. */
  'aria-label'?: string
  /**
   * What it is filled with.
   * @default the colour of the chart's text
   */
  fill?: Background
  /** How much of the whole it is, next to the others. One of 0 or less is not there. */
  value: number
}

interface Own {
  fills: (Background | null)[]
  gap?: number
  innerRadius?: number | string
  values: number[]
}

const NativePie = requireNativeComponent<NativeFigureProps & Own>(
  'ui.pie-chart'
)

/** A part of the whole that a `PieChart` is. */
export function PieChartSlice(_: PieChartSliceProps): ReactNode {
  throw lost('Slice')
}

/** What a whole is made of: a `PieChart.Slice` for each part, clockwise from the top. */
export function PieChartRoot({
  children: given,
  gap,
  innerRadius,
  ...props
}: PieChartRootProps) {
  const children = flat(given)
  const slices = partsOf(children, PieChartSlice).map((slice) => slice.props)
  const [tooltip] = partsOf(children, ChartTooltip)

  return (
    <Figure
      {...props}
      chartTooltip={tooltip?.props}
      count={slices.length}
      native={NativePie}
      own={{
        fills: slices.map(({ fill = null }) => fill),
        gap,
        innerRadius,
        values: slices.map(({ value }) => value),
      }}
      said={slices.map(({ 'aria-label': name, value }) =>
        name === undefined ? `${value}` : `${name}: ${value}`
      )}
      valuesOf={(index) =>
        slices.slice(index, index + 1).map(({ value }) => value)
      }
    >
      {children.filter(
        (child) =>
          !(isPart(child, PieChartSlice) || isPart(child, ChartTooltip))
      )}
    </Figure>
  )
}

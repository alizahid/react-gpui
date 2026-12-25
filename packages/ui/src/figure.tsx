import type { Application, Color, ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import type { ReactElement, ReactNode } from 'react'
import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  useState,
} from 'react'
import type { GroupProps, Handler } from './control'

/** What is under the pointer. */
export interface ChartHover {
  /** Which row of the data it is, or which slice. */
  index: number
  /**
   * What the row has for each line, area and bar, in their order, and null where it has nothing.
   * A slice has one.
   */
  values: (number | null)[]
}

export interface ChartHoverEvent {
  /** Which row of the data it is, or which slice, and null once the pointer is on none. */
  index: number | null
  type: 'hover'
  /** What `ChartTooltip` gets, and empty once the pointer is on none. */
  values: (number | null)[]
}

/** What every chart takes. */
export interface FigureProps extends Omit<GroupProps, 'children'> {
  /** The parts of the chart. Anything else is drawn over it, in the middle. */
  children?: ReactNode
  /** Each time the pointer goes to another row, or slice, and when it leaves them. */
  onHover?: Handler<ChartHoverEvent>
}

export interface ChartTooltipProps extends Omit<ViewProps, 'children'> {
  /**
   * Which of its edges is in line with the pointer.
   * @default 'center'
   */
  align?: 'start' | 'center' | 'end'
  /** What it says of what is under the pointer. */
  children: (hover: ChartHover) => ReactNode
  /** The colour of a line through the row it is about. Without it there is none. */
  cursor?: Color
  /**
   * How far it is from there, in pixels.
   * @default 8
   */
  offset?: number
  /**
   * Which side of the row it is on, while there is room in the window.
   * @default 'right'
   */
  side?: 'top' | 'right' | 'bottom' | 'left'
}

const NativeTooltip = requireNativeComponent<
  Omit<ChartTooltipProps, 'children'> & { children: ReactNode; index: number }
>('ui.chart-tooltip')

/** The error of a part that React was left to render, as no chart has read it. */
export const lost = (part: string, chart = 'Chart') =>
  new Error(
    `a <${part}> has to be right inside a <${chart}>, and not in another component there`
  )

/** What shows by the pointer, over a chart. */
export function ChartTooltip(_: ChartTooltipProps): ReactNode {
  throw lost('ChartTooltip')
}

/** A child that is one of these parts. */
export const isPart = <Props,>(
  child: ReactNode,
  part: (props: Props) => ReactNode
): child is ReactElement<Props> => isValidElement(child) && child.type === part

/**
 * The children, with those of a fragment in its place. Each has the key of the fragment too, so
 * that it is still itself when something before that comes or goes.
 */
export const flat = (children: ReactNode): ReactNode[] =>
  Children.toArray(children).flatMap((child) =>
    isPart<{ children?: ReactNode }>(child, Fragment as never)
      ? flat(child.props.children).map((inner) =>
          isValidElement(inner)
            ? cloneElement(inner, { key: `${child.key}${inner.key}` })
            : inner
        )
      : child
  )

/** Those of the children that are this part. */
export const partsOf = <Props,>(
  children: readonly ReactNode[],
  part: (props: Props) => ReactNode
): ReactElement<Props>[] =>
  children.filter((child): child is ReactElement<Props> => isPart(child, part))

/** What Rust is given of every chart, besides what it draws. */
export interface NativeFigureProps extends Omit<GroupProps, 'children'> {
  children?: ReactNode
  /** Whether anybody wants to know what is under the pointer. */
  live: boolean
  onHover: (event: { index: number | null }, app: Application) => void
  /** What a screen reader says of what is drawn, a line at a time. */
  said: string[]
}

/**
 * What every chart has in common. What is under the pointer is kept here and not in the chart,
 * which has all of its data to go through whenever it renders.
 */
export function Figure<Own extends object>({
  chartTooltip: tooltip,
  children,
  count,
  native: Native,
  onHover,
  own,
  said,
  valuesOf,
  ...props
}: FigureProps & {
  chartTooltip: ChartTooltipProps | undefined
  /** How many rows, or slices. */
  count: number
  native: (props: NativeFigureProps & Own) => ReactNode
  /** What Rust is told of this kind of chart alone. */
  own: Own
  said: string[]
  valuesOf: (index: number) => (number | null)[]
}) {
  const [hovered, setHovered] = useState<number | null>(null)
  const live = Boolean((tooltip || onHover) && !props.disabled)
  // There can be less data than when the pointer last moved, and one that is off tells nothing,
  // not even that the pointer has left.
  const index = live && hovered !== null && hovered < count ? hovered : null

  return (
    <Native
      {...props}
      {...own}
      live={live}
      onHover={({ index: next }, app) => {
        const values = next === null ? [] : valuesOf(next)

        setHovered(next)
        onHover?.({ index: next, type: 'hover', values }, app)
      }}
      said={said}
    >
      {children}
      {tooltip && index !== null && (
        <NativeTooltip {...tooltip} index={index}>
          {tooltip.children({ index, values: valuesOf(index) })}
        </NativeTooltip>
      )}
    </Native>
  )
}

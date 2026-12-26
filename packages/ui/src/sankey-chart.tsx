import type { Background } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import type { ReactNode } from 'react'
import { flat, isPart, partsOf } from './children'
import type { FigureProps, NativeFigureProps } from './figure'
import { ChartTooltip, Figure, lost } from './figure'

export interface SankeyChartRootProps extends FigureProps {
  /**
   * How far the nodes of a column are from each other, in pixels.
   * @default 8
   */
  gap?: number
  /**
   * How wide a node is, in pixels.
   * @default 16
   */
  nodeWidth?: number
}

export interface SankeyChartNodeProps {
  /**
   * What it is filled with.
   * @default the colour of the chart's text
   */
  fill?: Background
  /** What a `SankeyChart.Link` calls it. */
  id: string
  /**
   * What is written beside it.
   * @default its `id`
   */
  label?: string
}

export interface SankeyChartLinkProps {
  /**
   * What it is filled with.
   * @default the colour of the chart's text, seen through
   */
  fill?: Background
  /** The `id` of the node that it comes from. */
  source: string
  /** The `id` of the node that it goes to. */
  target: string
  /** How much it carries. One of 0 or less is not there. */
  value: number
}

interface Own {
  /** Those of the nodes, and then those of the links. */
  fills: (Background | null)[]
  gap?: number
  names: string[]
  nodeWidth?: number
  sources: number[]
  targets: number[]
  values: number[]
}

const NativeSankey = requireNativeComponent<NativeFigureProps & Own>(
  'ui.sankey-chart'
)

/** Somewhere that a `SankeyChart.Link` comes from or goes to. It is as high as what they carry. */
export function SankeyChartNode(_: SankeyChartNodeProps): ReactNode {
  throw lost('Node')
}

/** What goes from one `SankeyChart.Node` to another. */
export function SankeyChartLink(_: SankeyChartLinkProps): ReactNode {
  throw lost('Link')
}

/** What cannot be drawn is the app's mistake, and is told as one. */
function check(
  nodes: readonly SankeyChartNodeProps[],
  links: readonly SankeyChartLinkProps[]
) {
  const ids = new Set(nodes.map(({ id }) => id))

  for (const { source, target } of links) {
    for (const id of [source, target]) {
      if (!ids.has(id)) {
        throw new Error(
          `a <SankeyChart.Link> has no <SankeyChart.Node> called "${id}"`
        )
      }
    }
  }

  // Without those that come from where nothing goes to, again and again, a circle is left.
  let left = links.filter(({ value }) => value > 0)
  let count: number

  do {
    const targets = new Set(left.map(({ target }) => target))

    count = left.length
    left = left.filter(({ source }) => targets.has(source))
  } while (left.length < count)

  if (left[0]) {
    throw new Error(
      `a <SankeyChart.Root> goes one way, and "${left[0].source}" comes back to itself`
    )
  }
}

/**
 * What flows from where to where: a `SankeyChart.Node` for each place, and a `SankeyChart.Link` for
 * each flow.
 */
export function SankeyChartRoot({
  children: given,
  gap,
  nodeWidth,
  ...props
}: SankeyChartRootProps) {
  const children = flat(given)
  const nodes = partsOf(children, SankeyChartNode).map((node) => node.props)
  const links = partsOf(children, SankeyChartLink).map((link) => link.props)
  const [tooltip] = partsOf(children, ChartTooltip)

  check(nodes, links)

  const indexes = new Map(nodes.map(({ id }, index) => [id, index]))
  const names = nodes.map(({ id, label = id }) => label)
  const nameOf = (id: string) => names[indexes.get(id) as number] || id
  const carried = (id: string, end: 'source' | 'target') =>
    links.reduce(
      (sum, link) => (link[end] === id ? sum + Math.max(link.value, 0) : sum),
      0
    )
  const values = [
    // As much as goes through it, which is what it is as high as.
    ...nodes.map(({ id }) =>
      Math.max(carried(id, 'source'), carried(id, 'target'))
    ),
    ...links.map(({ value }) => value),
  ]

  return (
    <Figure
      {...props}
      chartTooltip={tooltip?.props}
      count={values.length}
      native={NativeSankey}
      own={{
        fills: [...nodes, ...links].map(({ fill = null }) => fill),
        gap,
        names,
        nodeWidth,
        sources: links.map(({ source }) => indexes.get(source) as number),
        targets: links.map(({ target }) => indexes.get(target) as number),
        values: links.map(({ value }) => value),
      }}
      said={links.map(
        ({ source, target, value }) =>
          `${nameOf(source)}, ${nameOf(target)}: ${value}`
      )}
      valuesOf={(index) => values.slice(index, index + 1)}
    >
      {children.filter(
        (child) =>
          !(
            isPart(child, SankeyChartNode) ||
            isPart(child, SankeyChartLink) ||
            isPart(child, ChartTooltip)
          )
      )}
    </Figure>
  )
}

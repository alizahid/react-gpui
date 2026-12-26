import type { ViewProps } from '@react-gpui/core'
import { View } from '@react-gpui/core'

/**
 * Rows of things of one kind: a `Table.Header` and a `Table.Body`, with a `Table.Row` for each.
 * They are `<View>`s that a screen reader knows for a table. A cell is as wide as its style says,
 * so give those of one column the same `width` or `flex`.
 */
export function TableRoot(props: ViewProps) {
  return <View role="Table" {...props} />
}

/** What the table is called, or what it is about. */
export function TableCaption(props: ViewProps) {
  return <View role="Caption" {...props} />
}

/** What is above the rows: a `Table.Row` with a `Table.Head` for each column. */
export function TableHeader(props: ViewProps) {
  return <View role="RowGroup" {...props} />
}

/** The rows. */
export function TableBody(props: ViewProps) {
  return <View role="RowGroup" {...props} />
}

/** Its cells, in a row. */
export function TableRow({ style, ...props }: ViewProps) {
  return (
    <View role="Row" {...props} style={[{ flexDirection: 'row' }, style]} />
  )
}

/** What a column is called. */
export function TableHead({ style, ...props }: ViewProps) {
  return (
    <View role="ColumnHeader" {...props} style={[{ minWidth: 0 }, style]} />
  )
}

/** What a row has in one column. */
export function TableCell({ style, ...props }: ViewProps) {
  return <View role="Cell" {...props} style={[{ minWidth: 0 }, style]} />
}

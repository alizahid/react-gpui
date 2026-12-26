import type { Application, ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import type {
  ControlProps,
  DragProps,
  GroupProps,
  Handler,
  States,
} from './control'
import { useControlled, useDragging } from './control'

/** Where a box is on the grid, by columns and rows that are counted from 0. */
export interface GridArea {
  /** The first of the columns it is in. */
  col: number
  /**
   * How many columns wide it is.
   * @default 1
   */
  colSpan?: number
  /** The `id` of the `GridLayout.Item` it is for. */
  id: string
  /**
   * Stays where it is: it is not moved, resized or pushed, and the others go around it.
   * @default false
   */
  locked?: boolean
  /** The widest it is made, in columns. */
  maxColSpan?: number
  /** The tallest it is made, in rows. */
  maxRowSpan?: number
  /**
   * The narrowest it is made, in columns.
   * @default 1
   */
  minColSpan?: number
  /**
   * The shortest it is made, in rows.
   * @default 1
   */
  minRowSpan?: number
  /** The first of the rows it is in. */
  row: number
  /**
   * How many rows tall it is.
   * @default 1
   */
  rowSpan?: number
}

export interface GridLayoutEvent<Area extends GridArea = GridArea> {
  /** All of the areas, with where they are now. What else was in one is still in it. */
  areas: Area[]
  type: 'change'
}

export interface GridLayoutRootProps<Area extends GridArea = GridArea>
  extends Omit<GroupProps, 'disabled'> {
  /**
   * Where the boxes are. With it the grid is controlled: they move only if `onChange` stores it.
   * Leave it out and the grid keeps its own.
   */
  areas?: readonly Area[]
  /**
   * How many columns there are, all as wide as each other.
   * @default 12
   */
  cols?: number
  /**
   * Which way the boxes go to fill what is empty: up, to the left, or `none` for them to stay
   * where they are put.
   * @default 'vertical'
   */
  compaction?: 'horizontal' | 'none' | 'vertical'
  /** Where the boxes start, when it has no `areas`. */
  defaultAreas?: readonly Area[]
  /**
   * How long the boxes take to go to their places, in milliseconds.
   * @default 0
   */
  duration?: number
  /**
   * Moves and resizes nothing, as for a dashboard that is not being edited.
   * @default false
   */
  locked?: boolean
  /** When a box that was moved or resized is let go, and after each key that did either. */
  onChange?: (event: GridLayoutEvent<Area>, app: Application) => void
  /**
   * Has a box go only where there is room for it. It pushes the others out of its way otherwise.
   * @default false
   */
  preventCollision?: boolean
  /**
   * How tall a row is, in pixels.
   * @default 40
   */
  rowHeight?: number
}

type Place = Required<
  Pick<GridArea, 'col' | 'colSpan' | 'id' | 'row' | 'rowSpan'>
>

const Native = requireNativeComponent<
  Omit<GridLayoutRootProps, 'defaultAreas' | 'onChange'> & {
    onChange: Handler<{ areas: Place[]; type: 'change' }>
  }
>('ui.grid-layout')

/**
 * What the host is told of an area. The rest is the app's: it can be something that cannot be sent,
 * and a box that is dragged is not to be put back when it changes.
 */
const known = ({
  col,
  colSpan,
  id,
  locked,
  maxColSpan,
  maxRowSpan,
  minColSpan,
  minRowSpan,
  row,
  rowSpan,
}: GridArea): GridArea => ({
  col,
  colSpan,
  id,
  locked,
  maxColSpan,
  maxRowSpan,
  minColSpan,
  minRowSpan,
  row,
  rowSpan,
})

/**
 * Boxes on a grid, which are moved and resized by the pointer or by the arrow keys while the others
 * make room. In it go a `GridLayout.Item` for each, right in it and not in a `<View>`, and a
 * `GridLayout.Placeholder` if there is to be one.
 *
 * It is as tall as its rows. The `gap` of its style is what is between the boxes, in pixels.
 */
export function GridLayoutRoot<Area extends GridArea = GridArea>({
  areas: given,
  defaultAreas = [],
  onChange,
  ...props
}: GridLayoutRootProps<Area>) {
  const [areas, setAreas] = useControlled(given, defaultAreas)

  return (
    <Native
      {...props}
      areas={areas.map(known)}
      onChange={({ type, areas: places }, app) => {
        const moved = areas.map((area) => ({
          ...area,
          ...places.find(({ id }) => id === area.id),
        }))

        setAreas(moved)
        onChange?.({ type, areas: moved }, app)
      }}
    />
  )
}

export interface GridLayoutItemProps extends Omit<ControlProps, DragProps> {
  /** Which of the `areas` is its own. Without one of that `id` it does not show. */
  id: string
}

const NativeItem = requireNativeComponent<
  GridLayoutItemProps &
    States & { onDrag: Handler<{ dragging: boolean; type: 'drag' }> }
>('ui.grid-item')

/**
 * One of the boxes. It is dragged by any part of it that takes no press itself, or by its
 * `GridLayout.DragHandle` if there is one in it, and is `:dragging` then. Give it an `aria-label`.
 */
export function GridLayoutItem(props: GridLayoutItemProps) {
  return <NativeItem {...props} {...useDragging(props.disabled)} />
}

/** What its box is dragged by, such as a title. The rest of the box does not drag it then. */
export const GridLayoutDragHandle = requireNativeComponent<ViewProps>(
  'ui.grid-drag-handle'
)

/**
 * What its box is resized by. It is in the corner that moves, unless its style puts it somewhere
 * else, and as large as its style makes it. A box without one keeps its size.
 */
export const GridLayoutResizeHandle = requireNativeComponent<ViewProps>(
  'ui.grid-resize-handle'
)

/** Where a box that is moved or resized would go. The grid says where it is. */
export const GridLayoutPlaceholder = requireNativeComponent<ViewProps>(
  'ui.grid-placeholder'
)

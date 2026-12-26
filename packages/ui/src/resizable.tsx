import type { ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import type {
  ControlProps,
  DragProps,
  GroupProps,
  Handler,
  States,
} from './control'
import { useDragging } from './control'

/** How long a panel is along the way they go: in pixels, or as a share of the whole. */
export type ResizablePanelSize = number | `${number}%`

export interface ResizablePanelEvent {
  /** The same as a share of the whole, to be a `defaultSize` in a window of another size. */
  share: `${number}%`
  /** How long it is now, in pixels. */
  size: number
  type: 'release' | 'resize'
}

export interface ResizableRootProps extends Omit<GroupProps, 'disabled'> {
  /**
   * The way the panels go: in a row, or in a column.
   * @default 'horizontal'
   */
  orientation?: 'horizontal' | 'vertical'
}

/**
 * Panels in a row or a column, whose sizes are changed by the handles between them. In it go a
 * `Resizable.Panel` for each and a `Resizable.Handle` between each two, right in it and not in a
 * `<View>`.
 *
 * It fills what it is in, unless its style gives it another size.
 */
export const ResizableRoot =
  requireNativeComponent<ResizableRootProps>('ui.resizable')

export interface ResizablePanelProps
  extends Omit<
    ViewProps,
    'dragWindow' | 'focusable' | 'onBlur' | 'onFocus' | 'tabIndex'
  > {
  /**
   * What it starts with. Those without it share what is left, evenly. It is not read again: a
   * handle has the size from then on.
   */
  defaultSize?: ResizablePanelSize
  /**
   * Stays as long as it is when the window changes its size, as a sidebar does. The others keep
   * their part of what is left, so leave one without it.
   * @default false
   */
  fixed?: boolean
  /** The longest a handle makes it. */
  maxSize?: ResizablePanelSize
  /**
   * The shortest a handle makes it.
   * @default 100
   */
  minSize?: ResizablePanelSize
  /**
   * When a handle that made it longer or shorter is let go, and after each key that did. It is
   * for what is slow to do, such as to store its size.
   */
  onRelease?: Handler<ResizablePanelEvent>
  /** Each time a handle makes it longer or shorter, while it is dragged too. */
  onResize?: Handler<ResizablePanelEvent>
  /**
   * Whether it is there. One that is not takes no room, and nor does the handle beside it. What
   * is in it keeps its state, and it has the size it had once it is there again.
   * @default true
   */
  open?: boolean
}

/** One of the panels. What is in it is not rendered again while a handle is dragged. */
export const ResizablePanel =
  requireNativeComponent<ResizablePanelProps>('ui.resizable-panel')

export interface ResizableHandleProps extends Omit<ControlProps, DragProps> {}

const NativeHandle = requireNativeComponent<
  ResizableHandleProps &
    States & { onDrag: Handler<{ dragging: boolean; type: 'drag' }> }
>('ui.resizable-handle')

/**
 * What is dragged to change the sizes of the panels on its sides, or moved by the arrow keys, Home
 * and End. It is as thick as its style makes it, and `:dragging` while the pointer has it. Give it
 * an `aria-label`.
 */
export function ResizableHandle(props: ResizableHandleProps) {
  return <NativeHandle {...props} {...useDragging(props.disabled)} />
}

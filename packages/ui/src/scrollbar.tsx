import type { ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import type { RefObject } from 'react'
import { createContext, useContext, useEffect, useState } from 'react'
import type { GroupProps, Handler } from './control'

export interface ScrollbarRootProps extends Omit<GroupProps, 'disabled'> {
  /**
   * When it shows, if there is anything to scroll to: `always`, on `hover` of the scrollbar, or
   * while `scrolling`. The last two show it while it is scrolled, by whatever means, and for two
   * seconds after.
   * @default 'scrolling'
   */
  mode?: 'always' | 'hover' | 'scrolling'
  /**
   * The way it scrolls.
   * @default 'vertical'
   */
  orientation?: 'horizontal' | 'vertical'
  /** The `ref` of what it scrolls: a `<View>` with `overflow`, or a list. */
  target: RefObject<{ id: number } | null>
}

const Native = requireNativeComponent<
  Omit<ScrollbarRootProps, 'target'> & {
    dragging: boolean
    onState: Handler<{ dragging: boolean; shown: boolean }>
    target?: number
  }
>('ui.scrollbar')
const Dragging = createContext(false)

/**
 * Where a view or a list is scrolled to, and a way to scroll it: by dragging the
 * `Scrollbar.Thumb` in it, or by a press beside that.
 *
 * It goes beside what it scrolls, or over it with `position: 'absolute'`, and has no size of its
 * own.
 */
export function ScrollbarRoot({
  children,
  mode = 'scrolling',
  orientation = 'vertical',
  style,
  target,
  ...props
}: ScrollbarRootProps) {
  const [id, setId] = useState<number>()
  const [{ dragging, shown }, setState] = useState({
    dragging: false,
    shown: false,
  })

  // Each time, since what the ref is of can be another by now.
  useEffect(() => setId(target.current?.id))

  return (
    <Native
      {...props}
      dragging={dragging}
      mode={mode}
      onState={setState}
      orientation={orientation}
      style={[style, shown ? undefined : { opacity: 0 }]}
      target={id}
    >
      <Dragging value={dragging}>{children}</Dragging>
    </Native>
  )
}

const NativeThumb = requireNativeComponent<ViewProps & { dragging: boolean }>(
  'ui.scrollbar-thumb'
)

/**
 * The part of a `Scrollbar` that is dragged. The scrollbar says where it is and how long, and its
 * style the rest: it is as thick as the scrollbar, and at least 48 pixels long, unless that says
 * otherwise.
 */
export function ScrollbarThumb(props: ViewProps) {
  return <NativeThumb dragging={useContext(Dragging)} {...props} />
}

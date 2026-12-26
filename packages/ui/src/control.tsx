import type {
  Application,
  Color,
  FocusHandle,
  TextProps,
  ViewProps,
} from '@react-gpui/core'
import { Text, View } from '@react-gpui/core'
import type { Context, ReactNode, Ref } from 'react'
import { useContext, useState } from 'react'

/** What makes a view something to drag, for what the pointer has another use for. */
export type DragProps =
  | 'drag'
  | 'dragFiles'
  | 'dragPreview'
  | 'dragType'
  | 'onDragEnd'
  | 'onDragStart'

/** What a control that is pressed takes: what a `<View>` does, but for what is not for one. */
export interface ControlProps
  extends Omit<ViewProps, 'dragWindow' | 'focusable' | 'onScroll' | 'ref'> {
  /**
   * Takes the keyboard when it first appears, and is scrolled to, as by `ref.focus()`.
   * @default false
   */
  autoFocus?: boolean
  ref?: Ref<FocusHandle>
}

/** What a group of controls takes: what a `<View>` does, but for what is not for one. */
export type GroupProps = Omit<
  ViewProps,
  'dragWindow' | 'focusable' | 'onBlur' | 'onFocus' | 'onScroll' | 'tabIndex'
>

/** A handler for a control's own event, which gets the app too, as every handler does. */
export type Handler<Event> = (event: Event, app: Application) => void

/** What a control is in. Each is a condition of a style: `checked` is `:checked`. */
export interface States {
  checked?: boolean
  disabled?: boolean
  dragging?: boolean
  entering?: boolean
  exiting?: boolean
  indeterminate?: boolean
  invalid?: boolean
  open?: boolean
  pressed?: boolean
  selected?: boolean
}

/** A `<View>` that is a part of a control, told what the control is in for its style. */
export const Part = View as (props: ViewProps & States) => ReactNode

/** What a part says while nothing is chosen, as an empty field does. */
export function Placeholder({
  placeholderColor,
  style,
  ...props
}: TextProps & { placeholderColor?: Color }) {
  return (
    <Text
      {...props}
      style={[
        style,
        placeholderColor ? { color: placeholderColor } : { opacity: 0.5 },
      ]}
    />
  )
}

/** What a part that has many of another in it was given for one of them. */
export const each = <Info,>(
  children: ReactNode | ((info: Info) => ReactNode),
  info: Info
) => (typeof children === 'function' ? children(info) : children)

/** A value that is the app's while it gives one, and the control's own while it does not. */
export function useControlled<Value>(value: Value | undefined, initial: Value) {
  const [own, setOwn] = useState(initial)

  return [value === undefined ? own : value, setOwn] as const
}

/** What a part is told by what it is in, and an error that says so where it is in none. */
export function useFrom<Value>(
  context: Context<Value | null>,
  part: string,
  whole: string
) {
  const value = useContext(context)

  if (!value) {
    throw new Error(`${part} goes in ${whole}`)
  }

  return value
}

/** What the Rust half says of whether the pointer has hold of it, and `:dragging` by that. */
export function useDragging(disabled: boolean | undefined) {
  const [dragging, setDragging] = useState(false)

  // One that is turned off is let go, and tells of nothing then.
  if (disabled && dragging) {
    setDragging(false)
  }

  return {
    dragging,
    onDrag: (event: { dragging: boolean }) => setDragging(event.dragging),
  }
}

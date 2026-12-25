import { createContext } from 'react'
import type { ButtonProps } from './button'
import { Trigger } from './collapsible'
import type { ControlProps } from './control'
import { useFrom } from './control'
import type {
  Overlay,
  OverlayProps,
  PlacementProps,
  PopupProps,
} from './overlay'
import { Close, Popup, useOverlay } from './overlay'

export interface PopoverProps extends OverlayProps {}

const Around = createContext<Overlay | null>(null)

/** Something that opens beside what is pressed: a `PopoverTrigger` and a `PopoverPopup`. */
export function Popover({ children, ...props }: PopoverProps) {
  return <Around value={useOverlay(props)}>{children}</Around>
}

export interface PopoverTriggerProps extends ControlProps {}

/**
 * What is pressed to open and close it. What is inside it is in a row, and `:open` is for while it
 * is open.
 */
export function PopoverTrigger(props: PopoverTriggerProps) {
  const { anchor, change, open } = useFrom(
    Around,
    'PopoverTrigger',
    'a Popover'
  )

  return <Trigger {...props} anchor={anchor} onChange={change} open={open} />
}

export interface PopoverPopupProps extends PopupProps, PlacementProps {}

/**
 * What floats beside the trigger, over the rest of the window. It is there only while it is open,
 * and has the keyboard as it opens.
 */
export function PopoverPopup(props: PopoverPopupProps) {
  const { anchor, change, closeOnEscape, closeOnPressOutside, open } = useFrom(
    Around,
    'PopoverPopup',
    'a Popover'
  )

  return open ? (
    <Popup
      role="Dialog"
      {...props}
      anchor={anchor}
      closeOnEscape={closeOnEscape}
      closeOnPressOutside={closeOnPressOutside}
      onChange={change}
      open
      takesKeyboard
    />
  ) : null
}

/** A `Button` that closes it, after its `onClick`. */
export function PopoverClose(props: ButtonProps) {
  const { change } = useFrom(Around, 'PopoverClose', 'a Popover')

  return <Close {...props} change={change} />
}

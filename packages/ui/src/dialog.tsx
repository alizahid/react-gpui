import type { TextProps } from '@react-gpui/core'
import { requireNativeComponent, Text } from '@react-gpui/core'
import { createContext, useContext } from 'react'
import type { ButtonProps } from './button'
import { Button } from './button'
import type { OpenEvent } from './collapsible'
import { Trigger } from './collapsible'
import type { ControlProps, Handler, States } from './control'
import type { OverlayProps, PopupProps } from './overlay'
import { closed, useOverlay, useTold } from './overlay'

export interface DialogProps extends OverlayProps {
  /**
   * Whether a press beside it closes it. Nothing behind it hears one.
   * @default true
   */
  closeOnPressOutside?: boolean
}

const Around = createContext(closed)

/**
 * Something in front of the whole window, which has the keyboard and the pointer until it closes:
 * a `DialogPopup`, and a `DialogTrigger` that opens it, or `open`.
 */
export function Dialog({ children, ...props }: DialogProps) {
  return <Around value={useOverlay(props)}>{children}</Around>
}

export interface DialogTriggerProps extends ControlProps {}

/** What is pressed to open it. What is inside it is in a row. `:open` is for while it is open. */
export function DialogTrigger(props: DialogTriggerProps) {
  const { change, open } = useContext(Around)

  return <Trigger {...props} onChange={change} open={open} />
}

export interface DialogBackdropProps extends PopupProps {}

const Backdrop = requireNativeComponent<
  DialogBackdropProps & States & { anchor: string }
>('ui.backdrop')

/** What is between it and the window: all of the window, unless its style says otherwise. */
export function DialogBackdrop(props: DialogBackdropProps) {
  const { anchor, open } = useContext(Around)

  return open ? <Backdrop {...props} anchor={anchor} open /> : null
}

export interface DialogPopupProps extends PopupProps {}

interface ModalProps extends PopupProps {
  /** Has a screen reader say that it wants an answer. */
  alert?: boolean
  side?: 'bottom' | 'left' | 'right' | 'top'
}

const Native = requireNativeComponent<
  ModalProps &
    States & {
      backdrop: string
      closeOnEscape: boolean
      closeOnPressOutside: boolean
      onChange: Handler<OpenEvent>
    }
>('ui.modal')

/** What a dialog, an alert and a sheet show. */
export function Modal(props: ModalProps) {
  const dialog = useContext(Around)

  return dialog.open ? (
    <Native
      aria-description={dialog.description}
      aria-label={dialog.title}
      {...props}
      backdrop={dialog.anchor}
      closeOnEscape={dialog.closeOnEscape}
      closeOnPressOutside={dialog.closeOnPressOutside}
      onChange={dialog.change}
      open
    />
  ) : null
}

/**
 * The dialog itself, in the middle of the window. It is there only while it is open. It is no
 * bigger than the window, and `overflow` in its style has it scroll.
 */
export function DialogPopup(props: DialogPopupProps) {
  return <Modal {...props} />
}

/** What it is about. A screen reader names it by the text in here. */
export function DialogTitle(props: TextProps) {
  useTold(useContext(Around), 'title', props.children)

  return <Text aria-level={2} role="Heading" {...props} />
}

/** More about it. A screen reader reads the text in here after its name. */
export function DialogDescription(props: TextProps) {
  useTold(useContext(Around), 'description', props.children)

  return <Text {...props} />
}

/** A `Button` that closes it, after its `onClick`. */
export function DialogClose({ onClick, ...props }: ButtonProps) {
  const { change } = useContext(Around)

  return (
    <Button
      {...props}
      onClick={(event, app) => {
        onClick?.(event, app)
        change({ open: false, type: 'change' }, app)
      }}
    />
  )
}

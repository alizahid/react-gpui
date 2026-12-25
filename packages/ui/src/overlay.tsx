// What a popover, a hover card, a tooltip and a dialog have in common.

import { requireNativeComponent, Text } from '@react-gpui/core'
import type { ReactNode } from 'react'
import {
  Children,
  isValidElement,
  useId,
  useLayoutEffect,
  useState,
} from 'react'
import type { ButtonProps } from './button'
import { Button } from './button'
import type { OpenEvent } from './collapsible'
import type { GroupProps, Handler, States } from './control'
import { useControlled } from './control'

/** What says whether something is open. */
export interface OpenProps {
  children?: ReactNode
  /**
   * Whether Escape closes it.
   * @default true
   */
  closeOnEscape?: boolean
  /**
   * Whether it starts open, when it has no `open`.
   * @default false
   */
  defaultOpen?: boolean
  /** When it is to open or close. */
  onChange?: Handler<OpenEvent>
  /**
   * Whether it is open. It is controlled if this is given: it opens and closes only if `onChange`
   * stores it. Leave it out and it keeps its own.
   */
  open?: boolean
}

/** The same of something that a press can close. */
export interface OverlayProps extends OpenProps {
  /**
   * Whether a press anywhere else closes it.
   * @default true
   */
  closeOnPressOutside?: boolean
}

/** Where something is, beside the thing that opened it. */
export interface PlacementProps {
  /**
   * Which of its edges is in line with the trigger's.
   * @default 'center'
   */
  align?: 'center' | 'end' | 'start'
  /**
   * How far it is from its trigger.
   * @default 0
   */
  offset?: number
  /**
   * The side of its trigger it is at. It is at the other when there is no room for it here and
   * more there.
   * @default 'bottom'
   */
  side?: 'bottom' | 'left' | 'right' | 'top'
}

/** What something over the window takes: what a `<View>` does, but for what is not for one. */
export type PopupProps = Omit<GroupProps, 'disabled'>

interface NativeProps extends PopupProps, States {
  /** What it and its trigger both have. */
  anchor: string
  closeOnEscape: boolean
  closeOnPressOutside: boolean
  onChange: Handler<OpenEvent>
}

/** What floats beside its trigger. */
export const Popup = requireNativeComponent<
  NativeProps &
    PlacementProps & {
      /** Has the pointer go through it, as it does through a tooltip. */
      hint?: boolean
      takesKeyboard?: boolean
    }
>('ui.popup')

/** What has a tooltip, a `hint`, or a hover card while the pointer is on it. */
export const HoverTrigger = requireNativeComponent<
  PopupProps &
    States & {
      anchor: string
      closeDelay: number
      hint?: boolean
      onChange: Handler<OpenEvent>
      openDelay: number
    }
>('ui.hover-trigger')

/** What the parts of something that opens are told by it. */
export interface Overlay {
  anchor: string
  change: Handler<OpenEvent>
  closeOnEscape: boolean
  closeOnPressOutside: boolean
  /** What a screen reader is told of it, which is the text of these parts. */
  description?: string
  open: boolean
  tell: (part: 'description' | 'title', text?: string) => void
  title?: string
}

export function useOverlay({
  closeOnEscape = true,
  closeOnPressOutside = true,
  defaultOpen = false,
  disabled = false,
  onChange,
  open: given,
}: OverlayProps & { disabled?: boolean }): Overlay {
  const anchor = useId()
  const [open, setOpen] = useControlled(given, defaultOpen)
  const [told, setTold] = useState<Pick<Overlay, 'description' | 'title'>>({})

  // One that is turned off closes, and is not open again as it is turned on. It tells of nothing.
  if (disabled && open && given === undefined) {
    setOpen(false)
  }

  return {
    ...told,
    anchor,
    change: (event, app) => {
      setOpen(event.open)
      onChange?.(event, app)
    },
    closeOnEscape,
    closeOnPressOutside,
    open: open && !disabled,
    tell: (part, text) => setTold((all) => ({ ...all, [part]: text })),
  }
}

/** A `Button` that closes what it is in, after its `onClick`. */
export function Close({
  change,
  onClick,
  ...props
}: ButtonProps & Pick<Overlay, 'change'>) {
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

/**
 * Tells a screen reader of something by the text of a part of it, for as long as that is there.
 * `between` is what is said between two things in the part: nothing in a text.
 */
export function useTold(
  { tell }: Overlay,
  part: 'description' | 'title',
  children: ReactNode,
  between = ''
) {
  const text = textOf(children, between)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `tell` is new each time, and the same
  useLayoutEffect(() => {
    tell(part, text)

    return () => tell(part)
  }, [part, text])
}

/**
 * The text React has been given, but for that in a part that has none of its own to say.
 * ponytail: not what a component in there makes, which is known only once it has rendered. The host
 * could tell the text of a node if that is ever wanted.
 */
export function textOf(
  children: ReactNode,
  between: string,
  without?: unknown
): string {
  return Children.toArray(children)
    .map((child) => {
      if (isValidElement<{ children?: ReactNode }>(child)) {
        return child.type === without
          ? ''
          : textOf(
              child.props.children,
              child.type === Text ? '' : between,
              without
            )
      }

      return typeof child === 'object' ? '' : child
    })
    .filter((text) => text !== '')
    .join(between)
}

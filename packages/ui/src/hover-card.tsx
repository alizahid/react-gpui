import { createContext } from 'react'
import { useFrom } from './control'
import type { OpenProps, Overlay, PlacementProps, PopupProps } from './overlay'
import { HoverTrigger, Popup, useOverlay } from './overlay'

export interface HoverCardRootProps extends OpenProps {
  /**
   * How long after the pointer has left it closes, in milliseconds.
   * @default 300
   */
  closeDelay?: number
  /**
   * How long the pointer is on its trigger before it opens, in milliseconds.
   * @default 600
   */
  openDelay?: number
}

const Around = createContext<
  (Overlay & { closeDelay: number; openDelay: number }) | null
>(null)

/**
 * More about something, while the pointer is on it: a `HoverCard.Trigger` and a `HoverCard.Popup`.
 */
export function HoverCardRoot({
  children,
  closeDelay = 300,
  openDelay = 600,
  ...props
}: HoverCardRootProps) {
  const card = useOverlay(props)

  return <Around value={{ ...card, closeDelay, openDelay }}>{children}</Around>
}

export interface HoverCardTriggerProps extends PopupProps {}

/** Goes around what it is about, and opens while the pointer is on that. */
export function HoverCardTrigger(props: HoverCardTriggerProps) {
  const { anchor, change, closeDelay, open, openDelay } = useFrom(
    Around,
    'HoverCard.Trigger',
    'a HoverCard.Root'
  )

  return (
    <HoverTrigger
      {...props}
      anchor={anchor}
      closeDelay={closeDelay}
      onChange={change}
      open={open}
      openDelay={openDelay}
    />
  )
}

export interface HoverCardPopupProps extends PopupProps, PlacementProps {}

/** What floats beside the trigger. It stays open while the pointer is on it. */
export function HoverCardPopup(props: HoverCardPopupProps) {
  const { anchor, change, closeOnEscape, open } = useFrom(
    Around,
    'HoverCard.Popup',
    'a HoverCard.Root'
  )

  return open ? (
    <Popup
      {...props}
      anchor={anchor}
      closeOnEscape={closeOnEscape}
      closeOnPressOutside={false}
      onChange={change}
      open
    />
  ) : null
}

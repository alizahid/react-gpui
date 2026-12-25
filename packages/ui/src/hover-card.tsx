import { createContext, useContext } from 'react'
import type { OpenProps, PlacementProps, PopupProps } from './overlay'
import { closed, HoverTrigger, Popup, useOverlay } from './overlay'

export interface HoverCardProps extends OpenProps {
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

const Around = createContext({ ...closed, closeDelay: 0, openDelay: 0 })

/**
 * More about something, while the pointer is on it: a `HoverCardTrigger` and a `HoverCardPopup`.
 */
export function HoverCard({
  children,
  closeDelay = 300,
  openDelay = 600,
  ...props
}: HoverCardProps) {
  const card = useOverlay(props)

  return <Around value={{ ...card, closeDelay, openDelay }}>{children}</Around>
}

export interface HoverCardTriggerProps extends PopupProps {}

/** Goes around what it is about, and opens while the pointer is on that. */
export function HoverCardTrigger(props: HoverCardTriggerProps) {
  const { anchor, change, closeDelay, open, openDelay } = useContext(Around)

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
  const { anchor, change, closeOnEscape, open } = useContext(Around)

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

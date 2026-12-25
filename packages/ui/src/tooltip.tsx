import type { ReactElement } from 'react'
import { cloneElement, createContext } from 'react'
import { useFrom } from './control'
import type { OpenProps, Overlay, PlacementProps, PopupProps } from './overlay'
import { HoverTrigger, Popup, useOverlay, useTold } from './overlay'

export interface TooltipProps extends OpenProps {
  /**
   * How long after the pointer has left it closes, in milliseconds.
   * @default 0
   */
  closeDelay?: number
  /**
   * How long the pointer is on its trigger before it opens, in milliseconds. It opens at once if
   * another was open a moment ago, and as the keyboard comes to its trigger.
   * @default 500
   */
  openDelay?: number
}

const Around = createContext<
  (Overlay & { closeDelay: number; openDelay: number }) | null
>(null)

/** What something is for, in a few words: a `TooltipTrigger` and a `TooltipPopup`. */
export function Tooltip({
  children,
  closeDelay = 0,
  openDelay = 500,
  ...props
}: TooltipProps) {
  const tooltip = useOverlay(props)

  return (
    <Around value={{ ...tooltip, closeDelay, openDelay }}>{children}</Around>
  )
}

export interface TooltipTriggerProps extends PopupProps {
  /** The control it is about. A screen reader is told the text of the tooltip with it. */
  children: ReactElement<{ 'aria-description'?: string }>
}

/** Goes around a control, and opens while the pointer or the keyboard is on that. */
export function TooltipTrigger({ children, ...props }: TooltipTriggerProps) {
  const { anchor, change, closeDelay, description, open, openDelay } = useFrom(
    Around,
    'TooltipTrigger',
    'a Tooltip'
  )

  return (
    <HoverTrigger
      {...props}
      anchor={anchor}
      closeDelay={closeDelay}
      hint
      onChange={change}
      open={open}
      openDelay={openDelay}
    >
      {cloneElement(children, {
        'aria-description': children.props['aria-description'] ?? description,
      })}
    </HoverTrigger>
  )
}

export interface TooltipPopupProps extends PopupProps, PlacementProps {
  /**
   * The side of its trigger it is at. It is at the other when there is no room for it here and
   * more there.
   * @default 'top'
   */
  side?: 'bottom' | 'left' | 'right' | 'top'
}

/** What floats beside the trigger. The pointer goes through it, to what is behind it. */
export function TooltipPopup({ side = 'top', ...props }: TooltipPopupProps) {
  const tooltip = useFrom(Around, 'TooltipPopup', 'a Tooltip')

  useTold(tooltip, 'description', props.children, ' ')

  return tooltip.open ? (
    <Popup
      role="Tooltip"
      {...props}
      anchor={tooltip.anchor}
      closeOnEscape={tooltip.closeOnEscape}
      closeOnPressOutside={false}
      hint
      onChange={tooltip.change}
      open
      side={side}
    />
  ) : null
}

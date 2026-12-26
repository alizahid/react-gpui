import type { Application, ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import { createContext } from 'react'
import type { ControlProps, Handler, States } from './control'
import { Part, useControlled, useFrom } from './control'

export interface OpenEvent {
  /** Whether it is open now. */
  open: boolean
  type: 'change'
}

/** The same where `onChange` is for a value, and `onOpenChange` for this. */
export interface OpenChangeEvent {
  /** Whether it is open now. */
  open: boolean
  type: 'openChange'
}

/**
 * What opens and closes a `Collapsible`, an item of an `Accordion`, and what floats over the
 * window, which has the same `anchor` to be placed at it.
 */
export const Trigger = requireNativeComponent<
  ControlProps &
    States & {
      anchor?: string
      /** Whether there is a date to clear, in that of a `DatePicker`, which has keys of its own. */
      clears?: boolean
      onChange: Handler<OpenEvent>
      onClear?: Handler<unknown>
    }
>('ui.trigger')

export interface CollapsibleRootProps extends ViewProps {
  /**
   * Whether it starts open, when it has no `open`.
   * @default false
   */
  defaultOpen?: boolean
  /** Turns off its trigger. What it shows stays as it is. */
  disabled?: boolean
  /** When its trigger is pressed. */
  onChange?: (event: OpenEvent, app: Application) => void
  /**
   * Whether it is open, which the `:open` condition is for. With it the collapsible is
   * controlled: a press changes it only if `onChange` stores it. Leave it out and it keeps its
   * own.
   */
  open?: boolean
}

interface State extends States {
  onChange: (event: OpenEvent, app: Application) => void
}

const Collapse = createContext<State | null>(null)

/** Something that can be put away: a `Collapsible.Trigger` and the `Collapsible.Panel` it shows. */
export function CollapsibleRoot({
  children,
  defaultOpen = false,
  disabled,
  onChange,
  open: given,
  ...props
}: CollapsibleRootProps) {
  const [open, setOpen] = useControlled(given, defaultOpen)
  const state: State = {
    disabled,
    onChange: (event, app) => {
      setOpen(event.open)
      onChange?.(event, app)
    },
    open,
  }

  return (
    <Part {...props} disabled={disabled} open={open}>
      <Collapse value={state}>{children}</Collapse>
    </Part>
  )
}

export interface CollapsibleTriggerProps extends ControlProps {}

/**
 * What is pressed to open and close it. What is inside it is in a row, and `:open` is for while it
 * is open.
 */
export function CollapsibleTrigger(props: CollapsibleTriggerProps) {
  const { disabled, onChange, open } = useFrom(
    Collapse,
    'Collapsible.Trigger',
    'a Collapsible.Root'
  )

  return (
    <Trigger
      {...props}
      disabled={props.disabled || disabled}
      onChange={onChange}
      open={open}
    />
  )
}

/** What it shows. It is there only while it is open. */
export function CollapsiblePanel(props: ViewProps) {
  return useFrom(Collapse, 'Collapsible.Panel', 'a Collapsible.Root').open ? (
    <Part open {...props} />
  ) : null
}

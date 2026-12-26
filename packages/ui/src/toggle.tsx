import type { Application } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import { createContext, useContext } from 'react'
import type { ControlProps, States } from './control'
import { useControlled } from './control'
import type { ToolbarRootProps } from './toolbar'
import { ToolbarRoot } from './toolbar'

export interface ToggleEvent {
  /** Whether it is pressed in now. */
  pressed: boolean
  type: 'change'
}

export interface ToggleProps extends ControlProps {
  /**
   * Whether it starts pressed in, when it has no `pressed` and is in no group.
   * @default false
   */
  defaultPressed?: boolean
  /** When it is pressed. */
  onChange?: (event: ToggleEvent, app: Application) => void
  /**
   * Whether it is pressed in, which the `:pressed` condition is for, where `:active` is for the
   * time a press on it lasts. With it the toggle is controlled: a press changes it only if
   * `onChange` stores it. Leave it out and the toggle keeps its own, or its group does.
   */
  pressed?: boolean
  /** What it is called in the `value` of the `ToggleGroup` it is in. */
  value?: string
}

const Native = requireNativeComponent<ToggleProps>('ui.toggle')

interface Group {
  disabled?: boolean
  toggle: (value: string, app: Application) => void
  value: string[]
}

const InGroup = createContext<Group | null>(null)

/** A button that stays pressed in until it is pressed again, as the one for bold text does. */
export function Toggle({
  defaultPressed = false,
  disabled,
  onChange,
  pressed: given,
  value,
  ...props
}: ToggleProps) {
  const group = useContext(InGroup)
  const [pressed, setPressed] = useControlled(
    given ?? (value === undefined ? undefined : group?.value.includes(value)),
    defaultPressed
  )

  return (
    <Native
      {...props}
      disabled={disabled || group?.disabled}
      onChange={(event, app) => {
        setPressed(event.pressed)

        if (value !== undefined) {
          group?.toggle(value, app)
        }

        onChange?.(event, app)
      }}
      pressed={pressed}
    />
  )
}

export interface ToggleGroupEvent {
  type: 'change'
  /** The `value` of each toggle that is pressed in now, in the order they were. */
  value: string[]
}

export interface ToggleGroupProps extends ToolbarRootProps {
  /** Those that start pressed in, when it has no `value`. */
  defaultValue?: string[]
  /** Turns off every toggle in it. */
  disabled?: boolean
  /**
   * Whether more than one can be pressed in. Without it, pressing one lets go of the other.
   * @default false
   */
  multiple?: boolean
  /** When one of them is pressed. */
  onChange?: (event: ToggleGroupEvent, app: Application) => void
  /**
   * The `value` of each toggle that is pressed in. With it the group is controlled: a press
   * changes it only if `onChange` stores it. Leave it out and the group keeps its own.
   */
  value?: string[]
}

/**
 * Toggles that go together: of which one is pressed in, or with `multiple` any number. They are
 * in a row, and the arrow keys go from one to the next, as in a `Toolbar`.
 */
export function ToggleGroup({
  children,
  defaultValue = [],
  disabled,
  multiple = false,
  onChange,
  value: given,
  ...props
}: ToggleGroupProps) {
  const around = useContext(InGroup)
  const state: States = { disabled: disabled || around?.disabled }
  const [value, setValue] = useControlled(given, defaultValue)
  const group: Group = {
    ...state,
    toggle: (one, app) => {
      const rest = value.filter((other) => other !== one)
      const on = rest.length === value.length ? [one] : []
      const next = multiple ? [...rest, ...on] : on

      setValue(next)
      onChange?.({ type: 'change', value: next }, app)
    },
    value,
  }

  return (
    <ToolbarRoot {...props} {...state}>
      <InGroup value={group}>{children}</InGroup>
    </ToolbarRoot>
  )
}

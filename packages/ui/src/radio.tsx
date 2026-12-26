import type { Application, ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import { createContext, useContext } from 'react'
import type { ControlProps, GroupProps, Handler, States } from './control'
import { Part, useControlled, useFrom } from './control'

export interface RadioGroupEvent {
  type: 'change'
  /** The `value` of the radio that is chosen now. */
  value: string
}

export interface RadioGroupRootProps extends GroupProps {
  /** The radio chosen to start with, when it has no `value`. Without one, none is. */
  defaultValue?: string
  /** Turns off every radio in it. */
  disabled?: boolean
  /** When another radio is chosen. */
  onChange?: (event: RadioGroupEvent, app: Application) => void
  /**
   * Whether the radios are in a column or a row. Every arrow key works in both.
   * @default 'vertical'
   */
  orientation?: 'horizontal' | 'vertical'
  /**
   * The `value` of the radio that is chosen. With it the group is controlled: a press changes it
   * only if `onChange` stores it. `null` is none of them. Leave it out and the group keeps its own.
   */
  value?: string | null
}

interface Group {
  choose: (value: string, app: Application) => void
  disabled?: boolean
  value?: string | null
}

const NativeGroup =
  requireNativeComponent<RadioGroupRootProps>('ui.radio-group')
const InGroup = createContext<Group | null>(null)

/**
 * Several things of which one is chosen. Tab comes to the one that is, and the arrow keys choose
 * the next or the one before.
 */
export function RadioGroupRoot({
  children,
  defaultValue,
  disabled,
  onChange,
  value: given,
  ...props
}: RadioGroupRootProps) {
  const around = useContext(InGroup)
  const off = disabled || around?.disabled
  const [value, setValue] = useControlled<string | null | undefined>(
    given,
    defaultValue
  )
  const group: Group = {
    choose: (next, app) => {
      setValue(next)
      onChange?.({ type: 'change', value: next }, app)
    },
    disabled: off,
    value,
  }

  return (
    <NativeGroup {...props} disabled={off}>
      <InGroup value={group}>{children}</InGroup>
    </NativeGroup>
  )
}

export interface RadioGroupItemProps extends Omit<ControlProps, 'tabIndex'> {
  /** What it is called in the `value` of its `RadioGroup.Root`. */
  value: string
}

const Native = requireNativeComponent<
  Omit<RadioGroupItemProps, 'value'> &
    States & { onChange: Handler<{ checked: boolean }> }
>('ui.radio')
const State = createContext<States>({})

/**
 * One of the things in a `RadioGroup`, chosen by a press, or by Return and Space. What is inside
 * it is in a row, and a press on any of it counts, but for one on a link or a button, so put its
 * label in it. `:checked` is for the one chosen.
 */
export function RadioGroupItem({
  children,
  disabled,
  value,
  ...props
}: RadioGroupItemProps) {
  const group = useFrom(InGroup, 'RadioGroup.Item', 'a RadioGroup.Root')
  const state = {
    checked: group.value === value,
    disabled: disabled || group.disabled,
  }

  return (
    <Native
      {...props}
      {...state}
      onChange={(_event, app) => group.choose(value, app)}
    >
      <State value={state}>{children}</State>
    </Native>
  )
}

/** The circle, or the dot in it. Its style has the radio's `:checked` and `:disabled`. */
export function RadioGroupIndicator(props: ViewProps) {
  return <Part {...useContext(State)} {...props} />
}

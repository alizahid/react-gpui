import type { Application, ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import { createContext, useContext } from 'react'
import type { ControlProps, States } from './control'
import { Part, useControlled } from './control'

export interface CheckboxEvent {
  /** Whether it is on now. */
  checked: boolean
  type: 'change'
}

export interface CheckboxRootProps extends ControlProps {
  /**
   * Whether it is on, which the `:checked` condition is for. With it the checkbox is controlled:
   * a press changes it only if `onChange` stores it. Leave it out and the checkbox keeps its own.
   */
  checked?: boolean
  /**
   * Whether it starts on, when it has no `checked`.
   * @default false
   */
  defaultChecked?: boolean
  /**
   * Neither on nor off, as for several things of which some are on. It has `:indeterminate` and
   * not `:checked`, and a press turns it on.
   * @default false
   */
  indeterminate?: boolean
  /** When it is pressed. */
  onChange?: (event: CheckboxEvent, app: Application) => void
}

const Native = requireNativeComponent<CheckboxRootProps>('ui.checkbox')
const State = createContext<States>({})

/**
 * Something that is on or off, turned by a press, or by Return and Space. What is inside it is
 * in a row, and a press on any of it counts, but for one on a link or a button, so put its label
 * in it.
 */
export function CheckboxRoot({
  checked: given,
  children,
  defaultChecked = false,
  disabled,
  indeterminate,
  onChange,
  ...props
}: CheckboxRootProps) {
  const [on, setOn] = useControlled(given, defaultChecked)
  const state = { checked: on && !indeterminate, disabled, indeterminate }

  return (
    <Native
      {...props}
      {...state}
      onChange={(event, app) => {
        setOn(event.checked)
        onChange?.(event, app)
      }}
    >
      <State value={state}>{children}</State>
    </Native>
  )
}

/**
 * The box, or the mark in it. It is always there, and its style has the checkbox's `:checked`,
 * `:indeterminate` and `:disabled`.
 */
export function CheckboxIndicator(props: ViewProps) {
  return <Part {...useContext(State)} {...props} />
}

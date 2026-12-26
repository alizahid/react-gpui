import type { Application, ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import { createContext, useContext } from 'react'
import type { ControlProps, States } from './control'
import { Part, useControlled } from './control'

export interface SwitchEvent {
  /** Whether it is on now. */
  checked: boolean
  type: 'change'
}

export interface SwitchRootProps extends ControlProps {
  /**
   * Whether it is on, which the `:checked` condition is for. With it the switch is controlled: a
   * press changes it only if `onChange` stores it. Leave it out and the switch keeps its own.
   */
  checked?: boolean
  /**
   * Whether it starts on, when it has no `checked`.
   * @default false
   */
  defaultChecked?: boolean
  /** When it is pressed. */
  onChange?: (event: SwitchEvent, app: Application) => void
}

const Native = requireNativeComponent<SwitchRootProps>('ui.switch')
const State = createContext<States>({})

/**
 * A setting that is on or off, turned by a press, or by Return and Space. What is inside it is in
 * a row, and a press on any of it counts, but for one on a link or a button, so its label can go
 * in it.
 */
export function SwitchRoot({
  checked: given,
  children,
  defaultChecked = false,
  disabled,
  onChange,
  ...props
}: SwitchRootProps) {
  const [checked, setChecked] = useControlled(given, defaultChecked)
  const state = { checked, disabled }

  return (
    <Native
      role="Switch"
      {...props}
      {...state}
      onChange={(event, app) => {
        setChecked(event.checked)
        onChange?.(event, app)
      }}
    >
      <State value={state}>{children}</State>
    </Native>
  )
}

/** What the thumb goes along. Its style has the switch's `:checked` and `:disabled`. */
export function SwitchTrack(props: ViewProps) {
  return <Part {...useContext(State)} {...props} />
}

/**
 * What goes from one end of the track to the other. Its style says where that is, under
 * `:checked`, and it jumps there. To have it slide, give it a `spring` with both ends in `from`
 * and `to`.
 */
export function SwitchThumb(props: ViewProps) {
  return <Part {...useContext(State)} {...props} />
}

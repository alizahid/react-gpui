import type { Application, FocusHandle } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import type { RefObject } from 'react'
import { createContext, useImperativeHandle, useRef, useState } from 'react'
import type { ControlProps, GroupProps, Handler, States } from './control'
import { Part, useControlled, useFrom } from './control'
import type { TextFieldEvent, TextFieldProps } from './text-field'

export interface NumberInputEvent {
  type: 'change' | 'submit'
  /** The number, or `null` while there is none in the field. */
  value: number | null
}

export interface NumberInputRootProps extends GroupProps {
  /** The number it starts with, when it has no `value`. */
  defaultValue?: number | null
  /** Turns off the field and the buttons. */
  disabled?: boolean
  /**
   * Whether the number is wrong, which `:invalid` in its style and in that of the field is for.
   * @default false
   */
  invalid?: boolean
  /** The most it can be. */
  max?: number
  /** The least it can be. */
  min?: number
  /**
   * After every edit that makes it another number, and after every step. A number that is being
   * typed can be under `min` or over `max`: it is brought between them when the field is left.
   */
  onChange?: (event: NumberInputEvent, app: Application) => void
  /** When Return is pressed. The number is between `min` and `max` by then. */
  onSubmit?: (event: NumberInputEvent, app: Application) => void
  /**
   * Has a number that can be selected and copied but not changed.
   * @default false
   */
  readOnly?: boolean
  /**
   * What an arrow key or a button changes it by. What is typed is not held to it.
   * @default 1
   */
  step?: number
  /**
   * The number, or `null` for none. With it the field is controlled: it changes only if `onChange`
   * stores it. Leave it out and the field keeps its own.
   */
  value?: number | null
}

interface Shared {
  disabled?: boolean
  edit: (text: string, app: Application) => void
  field: RefObject<FocusHandle | null>
  invalid?: boolean
  max?: number
  min?: number
  move: (by: number, app: Application) => void
  readOnly?: boolean
  settle: (app: Application) => number | null
  step: number
  submit: (app: Application) => void
  text: string
  value: number | null
}

const InNumber = createContext<Shared | null>(null)

/** What the start of a number can look like. */
const STARTED = /^[-+]?\d*\.?\d*$/u

/** How many digits it has after the point. */
function digits(value: number) {
  const [number, power = '0'] = `${value}`.split('e')

  // As many as `toFixed` takes.
  return Math.min(
    Math.max((number.split('.')[1] ?? '').length - Number(power), 0),
    100
  )
}

const written = (value: number | null) =>
  value === null ? '' : value.toFixed(digits(value))

/** The number in a text, and none in one that has only been started: `-`, or `.`. */
function read(text: string) {
  const value = Number.parseFloat(text)

  return Number.isFinite(value) ? value : null
}

/**
 * A number that is typed, or changed by the arrow keys and by buttons. In it go a
 * `NumberInput.Field` and, where the app wants them, a `NumberInput.Increment` and a
 * `NumberInput.Decrement`.
 */
export function NumberInputRoot({
  children,
  defaultValue = null,
  disabled,
  invalid,
  max,
  min,
  onChange,
  onSubmit,
  readOnly,
  step = 1,
  value: given,
  ...props
}: NumberInputRootProps) {
  const [value, setValue] = useControlled<number | null>(given, defaultValue)
  // What was typed, where that is not how the number is written: `1.50`, or `-`.
  const [typed, setTyped] = useState<string | null>(null)
  const field = useRef<FocusHandle>(null)
  const inside = (next: number) =>
    Math.max(Math.min(next, max ?? next), min ?? Number.NEGATIVE_INFINITY)
  const change = (next: number | null, app: Application) => {
    if (next !== value) {
      setValue(next)
      onChange?.({ type: 'change', value: next }, app)
    }
  }
  const settle = (app: Application) => {
    const next = typed === null || value === null ? value : inside(value)

    setTyped(null)
    change(next, app)

    return next
  }
  const shared: Shared = {
    disabled,
    edit: (text, app) => {
      // One from a table or a page is often copied with the space around it.
      const next = text.trim()

      if (STARTED.test(next)) {
        setTyped(next)
        change(read(next), app)
      }
    },
    field,
    invalid,
    max,
    min,
    move: (by, app) => {
      const from = value ?? 0
      const sum = from + step * by
      // Without the digits the sum has left, as in 0.30000000000000004.
      const next = inside(
        Number(sum.toFixed(Math.max(digits(from), digits(step))))
      )

      // Up from what is over `max` already does not go down to it.
      if (value === null || (next - from) * by > 0) {
        setTyped(null)
        change(next, app)
      }
    },
    readOnly,
    settle,
    step,
    submit: (app) => onSubmit?.({ type: 'submit', value: settle(app) }, app),
    text: typed !== null && read(typed) === value ? typed : written(value),
    value,
  }

  return (
    <Part {...props} disabled={disabled} invalid={invalid}>
      <InNumber value={shared}>{children}</InNumber>
    </Part>
  )
}

export type NumberInputFieldProps = Omit<
  TextFieldProps,
  | 'defaultValue'
  | 'disabled'
  | 'invalid'
  | 'onChange'
  | 'onSubmit'
  | 'readOnly'
  | 'role'
  | 'secure'
  | 'value'
>

const NativeField = requireNativeComponent<
  Omit<TextFieldProps, 'onChange' | 'onSubmit'> & {
    onChange: Handler<TextFieldEvent>
    onStep: Handler<{ by: number }>
    onSubmit: Handler<TextFieldEvent>
    step?: number
  }
>('ui.number-input-field')

/**
 * Where the number is typed. Up and Down change it by a `step`, and Page Up and Page Down, or
 * either arrow with Shift, by ten.
 */
export function NumberInputField({
  onBlur,
  ref,
  ...props
}: NumberInputFieldProps) {
  const number = useFrom(InNumber, 'NumberInput.Field', 'a NumberInput.Root')

  useImperativeHandle(ref, () => number.field.current as FocusHandle, [
    number.field,
  ])

  return (
    <NativeField
      {...props}
      aria-max-numeric-value={number.max}
      aria-min-numeric-value={number.min}
      aria-numeric-value={number.value ?? undefined}
      disabled={number.disabled}
      invalid={number.invalid}
      onBlur={(event, app) => {
        number.settle(app)
        onBlur?.(event, app)
      }}
      onChange={(event, app) => number.edit(event.value, app)}
      onStep={(event, app) => number.move(event.by, app)}
      onSubmit={(_event, app) => number.submit(app)}
      readOnly={number.readOnly}
      ref={number.field}
      step={number.step}
      value={number.text}
    />
  )
}

export type NumberInputButtonProps = Omit<
  ControlProps,
  'autoFocus' | 'disabled' | 'onBlur' | 'onFocus' | 'ref' | 'tabIndex'
>

const NativeButton = requireNativeComponent<
  NumberInputButtonProps & States & { onStep: Handler<object> }
>('ui.number-input-button')

function useStep(by: 1 | -1, part: string) {
  const number = useFrom(InNumber, part, 'a NumberInput.Root')
  const { max, min, value } = number
  const end = by > 0 ? max : min
  const there = value !== null && end !== undefined && (end - value) * by <= 0

  return {
    disabled: number.disabled || number.readOnly || there,
    onStep: (_event: object, app: Application) => {
      number.move(by, app)
      number.field.current?.focus()
    },
  }
}

/**
 * Makes the number a `step` more. It is `:disabled` once the number is `max`. The keyboard goes to
 * the field.
 */
export function NumberInputIncrement(props: NumberInputButtonProps) {
  return <NativeButton {...props} {...useStep(1, 'NumberInput.Increment')} />
}

/**
 * Makes the number a `step` less. It is `:disabled` once the number is `min`. The keyboard goes to
 * the field.
 */
export function NumberInputDecrement(props: NumberInputButtonProps) {
  return <NativeButton {...props} {...useStep(-1, 'NumberInput.Decrement')} />
}

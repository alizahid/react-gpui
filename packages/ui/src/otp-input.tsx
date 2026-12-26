import type { Application, ViewProps } from '@react-gpui/core'
import { requireNativeComponent, Text } from '@react-gpui/core'
import type { ReactNode } from 'react'
import { createContext, useState } from 'react'
import type { ControlProps, Handler } from './control'
import { Part, useControlled, useFrom } from './control'

export interface OtpInputEvent {
  type: 'change' | 'complete'
  /** The code, as far as it has been typed. */
  value: string
}

export interface OtpInputRootProps extends Omit<ControlProps, 'role'> {
  /**
   * What can be typed: digits, or the letters from A to Z too, as they are typed.
   * @default 'numeric'
   */
  characters?: 'alphanumeric' | 'numeric'
  /** The code it starts with, when it has no `value`. */
  defaultValue?: string
  /** Takes no typing and no press. */
  disabled?: boolean
  /**
   * Whether the code is wrong, which `:invalid` in its style and in that of its cells is for.
   * @default false
   */
  invalid?: boolean
  /** How many characters the code has. */
  length: number
  /** After every edit. */
  onChange?: (event: OtpInputEvent, app: Application) => void
  /** After `onChange`, each time an edit leaves the code with all its characters. */
  onComplete?: (event: OtpInputEvent, app: Application) => void
  /**
   * Shows a dot for each character, and keeps the code from screen readers.
   * @default false
   */
  secure?: boolean
  /**
   * The code. With it the input is controlled: an edit stays only if `onChange` stores it. Leave
   * it out and the input keeps its own.
   */
  value?: string
}

interface Code {
  characters: string[]
  disabled?: boolean
  invalid?: boolean
  /** The cell that takes what is typed next, while there is one and the keyboard is here. */
  next?: number
  secure?: boolean
  select: (at: number) => void
}

const InCode = createContext<Code | null>(null)

const Native = requireNativeComponent<
  Omit<
    OtpInputRootProps,
    'defaultValue' | 'length' | 'onChange' | 'onComplete'
  > & {
    at: number
    onKey: Handler<{ key: string }>
    onWrite: Handler<{ pasted: boolean; text: string }>
  }
>('ui.otp-input')

/**
 * A code of so many characters, such as one that was sent in a message, with an `OtpInput.Cell` for
 * each. They are in a row. It has the keyboard as a whole, and a paste fills it, spaces and dashes
 * left out.
 */
export function OtpInputRoot({
  children,
  defaultValue = '',
  length,
  onBlur,
  onChange,
  onComplete,
  onFocus,
  value: given,
  ...props
}: OtpInputRootProps) {
  const { disabled, invalid, secure } = props
  const [value, setValue] = useControlled(given, defaultValue)
  const characters = [...value].slice(0, length)
  const last = characters.length
  const [focused, setFocused] = useState(false)
  // Which cell is next, and how long the code was to be with that.
  const [cursor, setCursor] = useState({ at: last, last })
  // A code the app has made another, as when it empties it, is gone on with at its end.
  const at = cursor.last === last ? cursor.at : last
  const write = (next: string[], to: number, app: Application) => {
    const code = next.slice(0, length).join('')

    setCursor({ at: Math.min(to, length), last: Math.min(next.length, length) })

    if (code !== value) {
      setValue(code)
      onChange?.({ type: 'change', value: code }, app)

      if (next.length >= length) {
        onComplete?.({ type: 'complete', value: code }, app)
      }
    }
  }
  const without = (index: number) =>
    characters.filter((_, other) => other !== index)
  const press: Record<string, (app: Application) => void> = {
    // The one before it is next, unless that was the last: then it is the one that is empty now.
    backspace: (app) =>
      at < last
        ? write(without(at), Math.max(at - 1, 0), app)
        : write(without(at - 1), at - 1, app),
    delete: (app) => write(without(at), at, app),
    end: () => setCursor({ at: last, last }),
    home: () => setCursor({ at: 0, last }),
    left: () => setCursor({ at: at - 1, last }),
    right: () => setCursor({ at: at + 1, last }),
  }
  const code: Code = {
    characters,
    disabled,
    invalid,
    next: focused && !disabled && at < length ? at : undefined,
    secure,
    select: (index) => setCursor({ at: Math.min(index, last), last }),
  }

  return (
    <Native
      {...props}
      at={at}
      onBlur={(event, app) => {
        setFocused(false)
        onBlur?.(event, app)
      }}
      onFocus={(event, app) => {
        setFocused(true)
        onFocus?.(event, app)
      }}
      onKey={({ key }, app) => press[key]?.(app)}
      onWrite={({ pasted, text }, app) => {
        // All of a code takes the place of what there is of one.
        const from = pasted && text.length >= length ? 0 : at

        write(
          [
            ...characters.slice(0, from),
            ...text,
            ...characters.slice(from + text.length),
          ],
          from + text.length,
          app
        )
      }}
      value={characters.join('')}
    >
      <InCode value={code}>{children}</InCode>
    </Native>
  )
}

export interface OtpInputCellProps
  extends Omit<ViewProps, 'children' | 'disabled'> {
  /**
   * What to show in it, in place of its character: a caret of your own, say. The `character` is
   * empty while there is none, and `selected` says whether it takes what is typed next.
   */
  children?: (cell: { character: string; selected: boolean }) => ReactNode
  /** Which character of the code it is for, from 0. */
  index: number
}

/**
 * One character of the code. `:selected` is for the one that takes what is typed next, while the
 * input has the keyboard.
 */
export function OtpInputCell({
  children,
  index,
  onMouseDown,
  ...props
}: OtpInputCellProps) {
  const code = useFrom(InCode, 'OtpInput.Cell', 'an OtpInput.Root')
  const typed = code.characters[index] ?? ''
  const character = code.secure && typed ? '•' : typed
  const selected = code.next === index

  return (
    // The input says the whole code to a screen reader.
    <Part
      aria-hidden
      {...props}
      disabled={code.disabled}
      invalid={code.invalid}
      onMouseDown={(event, app) => {
        code.select(index)
        onMouseDown?.(event, app)
      }}
      selected={selected}
    >
      {children ? children({ character, selected }) : <Text>{character}</Text>}
    </Part>
  )
}

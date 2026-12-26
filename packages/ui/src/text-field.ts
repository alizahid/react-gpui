import type {
  Application,
  Color,
  FocusHandle,
  ViewProps,
} from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import type { Ref } from 'react'
import type { DragProps } from './control'

export interface TextFieldEvent {
  type: 'change' | 'submit'
  /** The field's text, after the change. */
  value: string
}

/** What `TextField`, `TextArea` and `Editor` all take. */
export interface FieldProps
  extends Omit<
    ViewProps,
    | 'children'
    | 'disabled'
    | DragProps
    | 'dragWindow'
    | 'focusable'
    | 'group'
    | 'onKeyDown'
    | 'onScroll'
    | 'ref'
    | 'style'
  > {
  /**
   * Takes the keyboard when it first appears, and is scrolled to, as by `ref.focus()`.
   * @default false
   */
  autoFocus?: boolean
  /** The caret's colour. Without one it is the text's. */
  caretColor?: Color
  /** The text a field starts with when it has no `value`. */
  defaultValue?: string
  /**
   * Takes no typing and no clicks, and Tab passes over it. Its text is at half its opacity, and
   * of its style conditions only `:disabled` applies.
   * @default false
   */
  disabled?: boolean
  /**
   * Whether what is in it is wrong, which `:invalid` in its style is for.
   * @default false
   */
  invalid?: boolean
  /** After every edit, with the new text as `event.value`. */
  onChange?: (event: TextFieldEvent, app: Application) => void
  /**
   * A key pressed while the field has the keyboard. One that types is heard too, before
   * `onChange`, but not one the field does something else with, such as Left and Backspace.
   */
  onKeyDown?: ViewProps['onKeyDown']
  /** Shown while the field is empty. */
  placeholder?: string
  /** Without one it is the text's, at half its opacity. */
  placeholderColor?: Color
  /**
   * Has text that can be selected and copied but not edited. It does not submit.
   * @default false
   */
  readOnly?: boolean
  ref?: Ref<FocusHandle>
  /** What is behind the selected text. Give it some transparency. */
  selectionColor?: Color
  /**
   * The box and the text in it. The `:focus` condition applies while the field has the keyboard,
   * and `:active` while its padding is pressed, but not its text.
   */
  style?: ViewProps['style']
  /**
   * The field's text. With it the field is controlled, as in React DOM: it shows `value`, so an
   * edit stays only if `onChange` stores it. Leave it out and the field keeps its own text.
   */
  value?: string
}

export interface TextFieldProps extends FieldProps {
  /** When Return is pressed. */
  onSubmit?: (event: TextFieldEvent, app: Application) => void
  /**
   * Shows a dot for each character and keeps the text off the clipboard and from screen
   * readers, for a password.
   * @default false
   */
  secure?: boolean
}

/** A text field of one line. Tab and Shift-Tab move between fields. */
export const TextField = requireNativeComponent<TextFieldProps>('ui.input')

export interface TextAreaProps extends FieldProps {
  /**
   * Makes the field as tall as its text, from `rows` to `maxRows`, growing and shrinking as that
   * changes. Give it no `height` or `maxHeight`.
   * @default false
   */
  autoResize?: boolean
  /** The most rows a field with `autoResize` grows to, from where it scrolls. */
  maxRows?: number
  /**
   * When Return is pressed with Command, or with Control on Windows and Linux, or alone in one
   * with `submitOnEnter`.
   */
  onSubmit?: (event: TextFieldEvent, app: Application) => void
  /**
   * How many rows tall the field is, unless its style gives it a `height`. With `autoResize`, the
   * fewest it has, which is 1 without this.
   * @default 2
   */
  rows?: number
  /**
   * Has Return submit, as in a chat. Shift with Return starts a line.
   * @default false
   */
  submitOnEnter?: boolean
}

/** A text field of many lines. The text wraps, and scrolls when it does not fit. */
export const TextArea = requireNativeComponent<TextAreaProps>('ui.textarea')

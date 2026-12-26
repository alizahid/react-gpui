import type { FocusHandle, ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import type { Ref } from 'react'
import { createContext, useState } from 'react'
import type { ButtonProps } from './button'
import type { OpenEvent } from './collapsible'
import type { GroupProps, Handler, States } from './control'
import { useControlled, useFrom } from './control'
import type { ChoiceEvent, ChoiceProps, ListPopupProps } from './list'
import { InChoices, ListPopup, useChoices } from './list'
import type { TextFieldEvent, TextFieldProps } from './text-field'

export type { ItemProps as ComboboxItemProps } from './list'

export type ComboboxEvent<Multiple extends boolean = false> =
  ChoiceEvent<Multiple>

export interface ComboboxTextEvent {
  /** What is typed now, and empty once something is chosen or the list closes. */
  text: string
  type: 'textChange'
}

export interface ComboboxRootProps<Multiple extends boolean = false>
  extends ChoiceProps<Multiple>,
    Omit<GroupProps, 'disabled' | 'role'> {
  /** What is typed to start with, when it has no `text`. */
  defaultText?: string
  /**
   * Whether only the items with what is typed in their text show. Turn it off to choose them
   * yourself by what `onTextChange` gets.
   * @default true
   */
  filter?: boolean
  /**
   * Whether what is typed can be something else than an item. It then stays as the list closes, no
   * item is highlighted until an arrow key is pressed, and to edit the text of an item is to choose
   * none.
   * @default false
   */
  freeText?: boolean
  /** When something is typed, and when that is taken away as an item is chosen or it closes. */
  onTextChange?: Handler<ComboboxTextEvent>
  /**
   * What is typed. While it is empty the field shows the text of what is chosen. It is controlled
   * if this is given: an edit stays only if `onTextChange` stores it. Leave it out and it keeps its
   * own.
   */
  text?: string
}

interface Typing {
  back: Handler<unknown>
  text: string
  type: Handler<TextFieldEvent>
}

const InCombobox = createContext<Typing | null>(null)
const Native = requireNativeComponent<
  GroupProps & States & { anchor: string; onChange: Handler<OpenEvent> }
>('ui.combobox')

/**
 * A field whose text is looked for in a list that opens under it. It is the box around a
 * `Combobox.Input` and a `Combobox.Popup`, with whatever else goes beside the field.
 */
export function ComboboxRoot<Multiple extends boolean = false>({
  children,
  defaultOpen,
  defaultText = '',
  defaultValue,
  disabled,
  filter = true,
  freeText = false,
  invalid,
  multiple,
  onChange,
  onOpenChange,
  onTextChange,
  open,
  text: given,
  value,
  ...props
}: ComboboxRootProps<Multiple>) {
  const { change, choose, set, ...choices } = useChoices(
    {
      defaultOpen,
      defaultValue,
      disabled,
      invalid,
      multiple,
      onChange,
      onOpenChange,
      open,
      value,
    },
    children
  )
  const [text, setText] = useControlled(given, defaultText)
  // Whether the items are looked through for it. One that opens again shows them all.
  const [looking, setLooking] = useState(false)

  // As it closes when it is turned off.
  if (disabled && looking) {
    setLooking(false)

    if (!freeText) {
      setText('')
    }
  }

  const type: Handler<string> = (next, app) => {
    if (next !== text) {
      setText(next)
      onTextChange?.({ text: next, type: 'textChange' }, app)
    }
  }
  const turn: Handler<OpenEvent> = (event, app) => {
    if (!event.open) {
      setLooking(false)

      if (!freeText) {
        type('', app)
      }
    }

    change(event, app)
  }
  const [chosen] = choices.chosen

  return (
    <InChoices
      value={{
        ...choices,
        change: turn,
        choose: (item, called, app) => {
          choose(item, called, app)
          setLooking(false)
          type(freeText && !multiple ? called : '', app)

          if (!multiple) {
            change({ open: false, type: 'change' }, app)
          }
        },
        looks: { filter, freeText, query: looking ? text : '' },
      }}
    >
      <InCombobox
        value={{
          back: (_event, app) => {
            if (multiple && choices.chosen.length > 0) {
              set(choices.chosen.slice(0, -1), app)
            }
          },
          text:
            text ||
            (multiple || chosen === undefined ? '' : choices.textFor(chosen)),
          type: ({ value: next }, app) => {
            type(next, app)
            setLooking(true)
            change({ open: true, type: 'change' }, app)

            if (!multiple && (freeText || next === '')) {
              set(null, app)
            }
          },
        }}
      >
        <Native
          {...props}
          anchor={choices.anchor}
          disabled={disabled}
          invalid={invalid}
          onChange={turn}
          open={choices.open}
        >
          {children}
        </Native>
      </InCombobox>
    </InChoices>
  )
}

export interface ComboboxInputProps
  extends Omit<
    TextFieldProps,
    | 'defaultValue'
    | 'disabled'
    | 'invalid'
    | 'onChange'
    | 'readOnly'
    | 'ref'
    | 'role'
    | 'secure'
    | 'value'
  > {
  /** When Return is pressed while the list is closed. */
  onSubmit?: TextFieldProps['onSubmit']
  ref?: Ref<FocusHandle>
}

const NativeInput = requireNativeComponent<
  ComboboxInputProps &
    States & {
      anchor: string
      onBackspace: Handler<unknown>
      onChange: Handler<TextFieldEvent>
      value: string
    }
>('ui.combobox-input')

/** Where the text is typed. It has the keyboard while the list is open too. */
export function ComboboxInput(props: ComboboxInputProps) {
  const where = ['Combobox.Input', 'a Combobox.Root'] as const
  const { anchor, disabled, invalid, open } = useFrom(InChoices, ...where)
  const { back, text, type } = useFrom(InCombobox, ...where)

  return (
    <NativeInput
      {...props}
      anchor={anchor}
      disabled={disabled}
      invalid={invalid}
      onBackspace={back}
      onChange={type}
      open={open}
      value={text}
    />
  )
}

export interface ComboboxTriggerProps
  extends Omit<
    ButtonProps,
    'autoFocus' | 'onBlur' | 'onFocus' | 'ref' | 'tabIndex'
  > {}

const NativeTrigger = requireNativeComponent<
  ComboboxTriggerProps & States & { anchor: string }
>('ui.combobox-trigger')

/** A button that opens and closes the list, for the pointer. The keyboard stays in the field. */
export function ComboboxTrigger(props: ComboboxTriggerProps) {
  const { anchor, disabled, open } = useFrom(
    InChoices,
    'Combobox.Trigger',
    'a Combobox.Root'
  )

  return (
    <NativeTrigger
      {...props}
      anchor={anchor}
      disabled={disabled || props.disabled}
      open={open}
    />
  )
}

export interface ComboboxPopupProps extends ListPopupProps {}

/**
 * The list, over the rest of the window. It is as wide as the `Combobox.Root` or wider, no higher
 * than there is room for, and scrolls. With no item to show and no `Combobox.Empty` it is not
 * there.
 */
export function ComboboxPopup(props: ComboboxPopupProps) {
  return <ListPopup {...props} />
}

const NativeEmpty = requireNativeComponent<ViewProps>('ui.list-empty')

/** What the list shows while it has no item to show. */
export function ComboboxEmpty(props: ViewProps) {
  return <NativeEmpty {...props} />
}

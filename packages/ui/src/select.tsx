import type { Color, TextProps, ViewProps } from '@react-gpui/core'
import { requireNativeComponent, Text, View } from '@react-gpui/core'
import type { ReactNode } from 'react'
import type { OpenEvent } from './collapsible'
import type { ControlProps, Handler, States } from './control'
import { useFrom } from './control'
import type { ChoiceEvent, ChoiceProps, ListPopupProps } from './list'
import { calledOf, InChoices, ListPopup, useChoices } from './list'

export {
  Item as SelectItem,
  ItemGroup as SelectGroup,
  ItemGroupLabel as SelectGroupLabel,
  ItemIndicator as SelectItemIndicator,
  type ItemProps as SelectItemProps,
} from './list'

export type SelectEvent<Multiple extends boolean = false> =
  ChoiceEvent<Multiple>

export interface SelectProps<Multiple extends boolean = false>
  extends ChoiceProps<Multiple> {
  children?: ReactNode
}

/**
 * One of several things, chosen from a list that opens: a `SelectTrigger` and a `SelectPopup`. It
 * draws nothing itself.
 */
export function Select<Multiple extends boolean = false>({
  children,
  ...props
}: SelectProps<Multiple>) {
  const { change, choose, set: _, ...choices } = useChoices(props, children)

  return (
    <InChoices
      value={{
        ...choices,
        change,
        choose: (value, text, app) => {
          choose(value, text, app)

          if (!choices.multiple) {
            change({ open: false, type: 'change' }, app)
          }
        },
      }}
    >
      {children}
    </InChoices>
  )
}

export interface SelectTriggerProps extends ControlProps {}

const NativeTrigger = requireNativeComponent<
  SelectTriggerProps &
    States & {
      anchor: string
      multiple: boolean
      onChange: Handler<OpenEvent>
      onType: Handler<{ next: boolean; text: string }>
    }
>('ui.select-trigger')

/**
 * What opens the list, and has the keyboard while that is open too. What is inside it is in a row,
 * and its style can have `:open`.
 */
export function SelectTrigger(props: SelectTriggerProps) {
  const select = useFrom(InChoices, 'SelectTrigger', 'a Select')

  return (
    <NativeTrigger
      aria-value={select.chosen.map(select.textFor).join(', ') || undefined}
      {...props}
      anchor={select.anchor}
      disabled={props.disabled || select.disabled}
      invalid={select.invalid}
      multiple={select.multiple}
      onChange={select.change}
      onType={({ next, text }, app) => {
        const all = [...select.items().values()]
        const at = all.findIndex(({ value }) => value === select.chosen[0])
        const from = Math.max(at + (next ? 1 : 0), 0)
        const found = [...all.slice(from), ...all.slice(0, from)].find(
          (item) =>
            !item.disabled && calledOf(item).toLowerCase().startsWith(text)
        )

        if (found) {
          select.choose(found.value, calledOf(found), app)
        }
      }}
      open={select.open}
    />
  )
}

export interface SelectValueProps extends TextProps {
  /** What it shows in place of the text of what is chosen, while something is. */
  children?: ReactNode
  /** Shown while nothing is chosen. */
  placeholder?: string
  /** Without one it is the text's, at half its opacity. */
  placeholderColor?: Color
}

/** The text of what is chosen, for the `SelectTrigger`. */
export function SelectValue({
  children,
  placeholder,
  placeholderColor,
  style,
  ...props
}: SelectValueProps) {
  const { chosen, textFor } = useFrom(InChoices, 'SelectValue', 'a Select')

  if (chosen.length === 0) {
    return (
      <Text
        {...props}
        style={[
          style,
          placeholderColor ? { color: placeholderColor } : { opacity: 0.5 },
        ]}
      >
        {placeholder}
      </Text>
    )
  }

  return (
    <Text {...props} style={style}>
      {children ?? chosen.map(textFor).join(', ')}
    </Text>
  )
}

export interface SelectPopupProps extends ListPopupProps {}

/**
 * The list, over the rest of the window. It is as wide as the trigger or wider, no higher than
 * there is room for, and scrolls.
 */
export function SelectPopup(props: SelectPopupProps) {
  return <ListPopup {...props} />
}

/** A line between items. */
export function SelectSeparator(props: ViewProps) {
  return <View {...props} />
}

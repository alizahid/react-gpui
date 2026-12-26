// What a select and a combobox have in common: what is chosen, and the list it is chosen from.
// Which item is highlighted is kept in Rust.

import type { Application, ViewProps } from '@react-gpui/core'
import { requireNativeComponent, View } from '@react-gpui/core'
import type { ReactNode } from 'react'
import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useMemo,
  useState,
} from 'react'
import { partsOf } from './children'
import type { OpenChangeEvent, OpenEvent } from './collapsible'
import type { GroupProps, Handler, States } from './control'
import { Part, useControlled, useFrom } from './control'
import type { Overlay, PlacementProps, PopupProps } from './overlay'
import { textOf, useOverlay } from './overlay'

/** The `value` of what is chosen, or that of each where there can be more than one. */
export type Choice<Multiple extends boolean> = Multiple extends true
  ? string[]
  : string | null

export interface ChoiceEvent<Multiple extends boolean> {
  type: 'change'
  /** The `value` of the item that is chosen now, or with `multiple` of each, in the order chosen. */
  value: Choice<Multiple>
}

/** What a select and a combobox are both told. */
export interface ChoiceProps<Multiple extends boolean = false> {
  /**
   * Whether it starts open, when it has no `open`.
   * @default false
   */
  defaultOpen?: boolean
  /** What is chosen to start with, when it has no `value`. */
  defaultValue?: Choice<Multiple>
  /** Takes no press and no key, and is closed. `onOpenChange` is not told of that. */
  disabled?: boolean
  /**
   * Whether what is chosen is wrong, which `:invalid` in the style of what opens it is for.
   * @default false
   */
  invalid?: boolean
  /**
   * Whether more than one item can be chosen. It stays open as one is, and choosing that again
   * takes it off.
   * @default false
   */
  multiple?: Multiple
  /** When another item is chosen. */
  onChange?: Handler<ChoiceEvent<Multiple>>
  /** When it is to open or close. */
  onOpenChange?: Handler<OpenChangeEvent>
  /**
   * Whether it is open. It is controlled if this is given: it opens and closes only if
   * `onOpenChange` stores it. Leave it out and it keeps its own.
   */
  open?: boolean
  /**
   * The `value` of the item that is chosen, or `null` for none. With `multiple` it is a list of
   * them. It is controlled if this is given: a press changes it only if `onChange` stores it. Leave
   * it out and it keeps its own.
   */
  value?: Choice<Multiple>
}

export interface ItemProps extends GroupProps {
  /**
   * What it is called where only text will do: in the trigger or the field once it is chosen, to
   * what is typed and to a screen reader. Without it, it is the text in it.
   */
  text?: string
  /** What it is called in the `value` of what it is in. Two with the same are chosen as one. */
  value: string
}

/** What the parts are told of what they are in. */
export interface Choices extends Omit<Overlay, 'tell'> {
  choose: (value: string, text: string, app: Application) => void
  chosen: string[]
  disabled?: boolean
  invalid?: boolean
  /** The items by their `value`, whether they are there now or not. */
  items: () => Map<string, ItemProps>
  /** What the list is told besides, by a combobox. */
  looks?: { filter: boolean; freeText: boolean; query: string }
  multiple: boolean
  /** The text of an item with this `value`. */
  textFor: (value: string) => string
}

export const InChoices = createContext<Choices | null>(null)

/** What an item is called. The mark in it is no part of that. */
export const calledOf = ({ children, text }: ItemProps) =>
  text ?? textOf(children, ' ', ItemIndicator)

/**
 * The items in what React has been given, whether they are there now or not.
 * ponytail: not those a component in there makes, which are known only once it has rendered. They
 * could tell of themselves if the list was rendered while it is closed.
 */
function itemsIn(children: ReactNode): ItemProps[] {
  const found: ItemProps[] = []

  Children.forEach(children, (child) => {
    if (!isValidElement<ItemProps>(child)) {
      return
    }

    if (child.type === Item) {
      found.push(child.props)
    } else {
      found.push(...itemsIn(child.props.children))
    }
  })

  return found
}

/** What is chosen and whether it is open, each the app's or its own. */
export function useChoices<Multiple extends boolean>(
  {
    defaultOpen,
    defaultValue,
    disabled,
    invalid,
    multiple,
    onChange,
    onOpenChange,
    open: given,
    value: chosenOne,
  }: ChoiceProps<Multiple>,
  children: ReactNode
) {
  const { change, open, ...overlay } = useOverlay({
    defaultOpen,
    disabled,
    onChange: ({ open: opens }, app) =>
      onOpenChange?.({ open: opens, type: 'openChange' }, app),
    open: given,
  })
  const [value, setValue] = useControlled<string | string[] | null>(
    chosenOne,
    defaultValue ?? null
  )
  // What those that have been chosen are called, as they may not be here any longer.
  const [known, setKnown] = useState<Record<string, string>>({})
  const set = (next: string | string[] | null, app: Application) => {
    if (next !== value) {
      setValue(next)
      onChange?.({ type: 'change', value: next as Choice<Multiple> }, app)
    }
  }
  // The same until another is chosen, by which the items render only then.
  const chosen = useMemo(() => (value === null ? [] : [value].flat()), [value])
  let found: Map<string, ItemProps> | undefined
  // Looked for once in a render, and only if something asks.
  const items = () => {
    found ??= new Map(itemsIn(children).map((item) => [item.value, item]))

    return found
  }

  return {
    ...overlay,
    change: (event: OpenEvent, app: Application) => {
      if (event.open !== open) {
        change({ open: event.open, type: 'change' }, app)
      }
    },
    choose: (item: string, text: string, app: Application) => {
      const rest = chosen.filter((other) => other !== item)

      setKnown((all) => ({ ...all, [item]: text }))

      if (!multiple) {
        set(item, app)
      } else if (rest.length < chosen.length) {
        set(rest, app)
      } else {
        set([...chosen, item], app)
      }
    },
    chosen,
    disabled,
    invalid,
    items,
    multiple: multiple ?? false,
    open,
    set,
    textFor: (item: string) => {
      const there = items().get(item)

      return there ? calledOf(there) : (known[item] ?? item)
    },
  }
}

const NativeItem = requireNativeComponent<ItemProps & States>('ui.list-option')
/** What is chosen, for the items. A thousand of them would render for each letter by the rest. */
const Chosen = createContext<string[] | null>(null)
const State = createContext<States>({})

/**
 * Something that can be chosen. What is inside it is in a row. `:highlighted` is for the one that
 * the arrow keys or the pointer are on, and `:selected` for each that is chosen.
 */
export function Item({ children, ...props }: ItemProps) {
  const text = calledOf({ children, ...props })
  const state = {
    disabled: props.disabled,
    selected: useFrom(
      Chosen,
      'An item',
      'a Select.Popup or a Combobox.Popup'
    ).includes(props.value),
  }

  return (
    <NativeItem aria-label={text} {...props} {...state} text={text}>
      <State value={state}>{children}</State>
    </NativeItem>
  )
}

/** The mark in an item. Its style has the `:selected` and the `:disabled` of that. */
export function ItemIndicator(props: ViewProps) {
  return <Part {...useContext(State)} {...props} />
}

export interface ListPopupProps extends PopupProps, PlacementProps {
  /**
   * Which of its edges is in line with that of what it opens from.
   * @default 'start'
   */
  align?: PlacementProps['align']
}

const NativeList = requireNativeComponent<
  ListPopupProps &
    Partial<NonNullable<Choices['looks']>> & {
      anchor: string
      closeOnEscape: boolean
      closeOnPressOutside: boolean
      onChange: Handler<OpenEvent>
      onChoose: Handler<{ text: string; value: string }>
    }
>('ui.list')

export function ListPopup({ align = 'start', ...props }: ListPopupProps) {
  const { anchor, change, choose, chosen, looks, multiple, open } = useFrom(
    InChoices,
    'A popup of items',
    'a Select.Root or a Combobox.Root'
  )

  return open ? (
    <Chosen value={chosen}>
      <NativeList
        aria-multiselectable={multiple}
        {...props}
        {...looks}
        align={align}
        anchor={anchor}
        closeOnEscape
        closeOnPressOutside
        onChange={change}
        onChoose={({ text, value }, app) => choose(value, text, app)}
      />
    </Chosen>
  ) : null
}

const NativeGroup = requireNativeComponent<GroupProps>('ui.list-group')

/** Items that go together, and what they are called. It is not there while none of them is. */
export function ItemGroup(props: GroupProps) {
  const [label] = partsOf(Children.toArray(props.children), ItemGroupLabel)

  return (
    <NativeGroup
      aria-label={label && textOf(label.props.children, ' ')}
      {...props}
    />
  )
}

/** What the items of a group are called. A screen reader says it with the first of them. */
export function ItemGroupLabel(props: ViewProps) {
  // The group has it for a name.
  return <View aria-hidden {...props} />
}

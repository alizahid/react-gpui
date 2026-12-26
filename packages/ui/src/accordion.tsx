import type { Application, ViewProps } from '@react-gpui/core'
import { View } from '@react-gpui/core'
import { createContext } from 'react'
import { Trigger } from './collapsible'
import type { ControlProps, States } from './control'
import { Part, useControlled, useFrom } from './control'

export interface AccordionEvent {
  type: 'change'
  /** The `value` of each item that is open now, in the order they were opened. */
  value: string[]
}

export interface AccordionRootProps extends ViewProps {
  /** The items that start open, when it has no `value`. */
  defaultValue?: string[]
  /** Turns off the trigger of each item. What is open stays open. */
  disabled?: boolean
  /**
   * Whether more than one item can be open. Without it, opening one closes the other.
   * @default false
   */
  multiple?: boolean
  /** When an item is opened or closed. */
  onChange?: (event: AccordionEvent, app: Application) => void
  /**
   * The `value` of each item that is open. With it the accordion is controlled: a press changes it
   * only if `onChange` stores it. Leave it out and it keeps its own.
   */
  value?: string[]
}

interface Items {
  disabled?: boolean
  turn: (value: string, open: boolean, app: Application) => void
  value: string[]
}

const Open = createContext<Items | null>(null)

/** Items that open and close in place, one under the other. Each is an `Accordion.Item`. */
export function AccordionRoot({
  children,
  defaultValue = [],
  disabled,
  multiple = false,
  onChange,
  value: given,
  ...props
}: AccordionRootProps) {
  const [value, setValue] = useControlled(given, defaultValue)
  const items: Items = {
    disabled,
    turn: (item, open, app) => {
      const rest = multiple ? value.filter((other) => other !== item) : []
      const next = open ? [...rest, item] : rest

      setValue(next)
      onChange?.({ type: 'change', value: next }, app)
    },
    value,
  }

  return (
    <View role="Group" {...props} disabled={disabled}>
      <Open value={items}>{children}</Open>
    </View>
  )
}

export interface AccordionItemProps extends ViewProps {
  /** Turns off its trigger. */
  disabled?: boolean
  /** What it is called in the `value` of its `Accordion.Root`. */
  value: string
}

const Item = createContext<
  (States & { turn: (open: boolean, app: Application) => void }) | null
>(null)

/**
 * One item: an `Accordion.Header` with an `Accordion.Trigger` in it, and an `Accordion.Panel`.
 * `:open` is for while it is open, here and on each of those.
 */
export function AccordionItem({
  children,
  disabled,
  value,
  ...props
}: AccordionItemProps) {
  const items = useFrom(Open, 'Accordion.Item', 'an Accordion.Root')
  const state = {
    disabled: disabled || items.disabled,
    open: items.value.includes(value),
  }

  return (
    <Part {...props} {...state}>
      <Item
        value={{
          ...state,
          turn: (open, app) => items.turn(value, open, app),
        }}
      >
        {children}
      </Item>
    </Part>
  )
}

export interface AccordionHeaderProps extends ViewProps {
  /**
   * How deep it is among the headings around it, for a screen reader, from 1.
   * @default 3
   */
  level?: number
}

/** What is around an item's trigger, and a heading to a screen reader. */
export function AccordionHeader({ level = 3, ...props }: AccordionHeaderProps) {
  const { turn: _, ...state } = useFrom(
    Item,
    'Accordion.Header',
    'an Accordion.Item'
  )

  return <Part aria-level={level} role="Heading" {...state} {...props} />
}

export interface AccordionTriggerProps extends ControlProps {}

/** What is pressed to open and close the item. What is inside it is in a row. */
export function AccordionTrigger(props: AccordionTriggerProps) {
  const { turn, ...state } = useFrom(
    Item,
    'Accordion.Trigger',
    'an Accordion.Item'
  )

  return (
    <Trigger
      {...props}
      {...state}
      disabled={props.disabled || state.disabled}
      onChange={(event, app) => turn(event.open, app)}
    />
  )
}

/** What the item shows. It is there only while the item is open. */
export function AccordionPanel(props: ViewProps) {
  return useFrom(Item, 'Accordion.Panel', 'an Accordion.Item').open ? (
    <Part open role="Region" {...props} />
  ) : null
}

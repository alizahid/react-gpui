import type { Application, ViewProps } from '@react-gpui/core'
import { requireNativeComponent, View } from '@react-gpui/core'
import { createContext } from 'react'
import type { ControlProps, GroupProps, Handler, States } from './control'
import { useControlled, useFrom } from './control'

export interface TabsEvent {
  type: 'change'
  /** The `value` of the tab that is selected now. */
  value: string
}

export interface TabsProps extends Omit<ViewProps, 'disabled'> {
  /** The tab selected to start with, when it has no `value`. Without one, none is. */
  defaultValue?: string
  /** When another tab is selected. */
  onChange?: (event: TabsEvent, app: Application) => void
  /**
   * The `value` of the tab that is selected. With it the tabs are controlled: a press changes it
   * only if `onChange` stores it. `null` is none of them. Leave it out and they keep their own.
   */
  value?: string | null
}

interface Selection {
  select: (value: string, app: Application) => void
  value?: string | null
}

const Selected = createContext<Selection | null>(null)

/** Tabs and what each of them shows: a `TabList` of `Tab`s, and a `TabPanel` for each. */
export function Tabs({
  children,
  defaultValue,
  onChange,
  value: given,
  ...props
}: TabsProps) {
  const [value, setValue] = useControlled<string | null | undefined>(
    given,
    defaultValue
  )
  const selection: Selection = {
    select: (next, app) => {
      if (next !== value) {
        setValue(next)
        onChange?.({ type: 'change', value: next }, app)
      }
    },
    value,
  }

  return (
    <View {...props}>
      <Selected value={selection}>{children}</Selected>
    </View>
  )
}

export interface TabListProps extends Omit<GroupProps, 'disabled'> {
  /**
   * The way the tabs go, which says which arrow keys move between them and has them in a row or a
   * column.
   * @default 'horizontal'
   */
  orientation?: 'horizontal' | 'vertical'
}

/**
 * The tabs. Tab comes to the one that is selected and goes on past the rest. Left and Right, or Up
 * and Down in a `vertical` one, go from one to the next, and Home and End to the first and the
 * last. Return or Space selects the one they come to.
 */
export const TabList = requireNativeComponent<TabListProps>('ui.tab-list')

// gpui-base keeps the press to itself, so nothing would tell of it.
export interface TabProps
  extends Omit<ControlProps, 'onMouseDown' | 'tabIndex'> {
  /** What it is called in the `value` of its `Tabs`, and the `TabPanel` it shows. */
  value: string
}

const Native = requireNativeComponent<
  Omit<TabProps, 'value'> &
    States & { onChange: Handler<{ selected: boolean }> }
>('ui.tab')

/**
 * What is pressed to show a `TabPanel`. What is inside it is in a row, in its middle. `:selected`
 * is for the one that is.
 */
export function Tab({ value, ...props }: TabProps) {
  const tabs = useFrom(Selected, 'Tab', 'a Tabs')

  return (
    <Native
      role="Tab"
      {...props}
      onChange={(_event, app) => tabs.select(value, app)}
      selected={tabs.value === value}
    />
  )
}

export interface TabPanelProps extends ViewProps {
  /** The `value` of the `Tab` it is for. */
  value: string
}

/** What a tab shows. It is there only while the tab is selected. */
export function TabPanel({ value, ...props }: TabPanelProps) {
  return useFrom(Selected, 'TabPanel', 'a Tabs').value === value ? (
    <View role="TabPanel" {...props} />
  ) : null
}

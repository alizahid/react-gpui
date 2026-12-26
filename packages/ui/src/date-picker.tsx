import type { Application, Color, TextProps } from '@react-gpui/core'
import { Text } from '@react-gpui/core'
import type { ReactNode } from 'react'
import { createContext } from 'react'
import type { CalendarRootProps, CalendarValue } from './calendar'
import { CalendarIn } from './calendar'
import type { OpenChangeEvent } from './collapsible'
import { Trigger } from './collapsible'
import type { ControlProps, Handler } from './control'
import { Placeholder, useControlled, useFrom } from './control'
import { read, words } from './dates'
import type {
  Overlay,
  OverlayProps,
  PlacementProps,
  PopupProps,
} from './overlay'
import { Popup, useOverlay } from './overlay'

export interface DatePickerEvent<Range extends boolean = false> {
  type: 'change'
  /** The date that is chosen now, or both ends of the range. `null` is for one that was cleared. */
  value: CalendarValue<Range> | null
}

export interface DatePickerRootProps<Range extends boolean = false>
  extends Omit<OverlayProps, 'onChange'>,
    Pick<
      CalendarRootProps<Range>,
      | 'defaultValue'
      | 'firstDayOfWeek'
      | 'isDisabled'
      | 'max'
      | 'min'
      | 'months'
      | 'range'
    > {
  /** The month it opens at while nothing is chosen, `'2026-12'`. Without one it is this month. */
  defaultMonth?: string
  /**
   * Turns off all of it. The calendar is closed.
   * @default false
   */
  disabled?: boolean
  /**
   * Whether what is chosen is wrong, which `:invalid` in the style of its trigger is for.
   * @default false
   */
  invalid?: boolean
  /** When a date is chosen, or both ends of a range are, or what was chosen is cleared. */
  onChange?: (event: DatePickerEvent<Range>, app: Application) => void
  /** When the calendar is to open or close. */
  onOpenChange?: Handler<OpenChangeEvent>
  /**
   * What is chosen: a date, `'2026-12-26'`, or two for a `range`. With it the picker is controlled:
   * a press changes it only if `onChange` stores it. `null` is nothing. Leave it out and the picker
   * keeps its own.
   */
  value?: CalendarValue<Range> | null
}

interface Picker {
  calendar: Omit<CalendarRootProps<boolean>, 'onChange' | 'value'>
  choose: (value: CalendarValue | null, app: Application) => void
  disabled: boolean
  invalid?: boolean
  overlay: Overlay
  value: CalendarValue | null
}

const Around = createContext<Picker | null>(null)

/**
 * A date, or a `range` of them, that is chosen from a calendar: a `DatePicker.Trigger` with a
 * `DatePicker.Value` in it, and a `DatePicker.Popup`.
 */
export function DatePickerRoot<Range extends boolean = false>({
  children,
  closeOnEscape,
  closeOnPressOutside,
  defaultOpen,
  defaultValue = null,
  disabled = false,
  invalid,
  onChange,
  onOpenChange,
  open,
  value: given,
  ...calendar
}: DatePickerRootProps<Range>) {
  const [value, setValue] = useControlled<CalendarValue | null>(
    given,
    defaultValue
  )
  const overlay = useOverlay({
    closeOnEscape,
    closeOnPressOutside,
    defaultOpen,
    disabled,
    onChange: ({ open: opens }, app) =>
      onOpenChange?.({ open: opens, type: 'openChange' }, app),
    open,
  })
  const choose: Picker['choose'] = (next, app) => {
    setValue(next)
    onChange?.(
      { type: 'change', value: next as CalendarValue<Range> | null },
      app
    )
  }

  return (
    <Around value={{ calendar, choose, disabled, invalid, overlay, value }}>
      {children}
    </Around>
  )
}

/** The dates that are chosen, as days. There are none if there is nothing, or no date. */
function daysOf(value: CalendarValue | null) {
  const days = [value ?? []].flat().map(read)

  return days.filter((day) => day !== undefined)
}

/** Both ends of a range by this format, or the one date there is. */
function between(days: number[], format: (day: number) => string) {
  return [...new Set(days)].map(format).join(' – ')
}

export interface DatePickerTriggerProps extends ControlProps {}

/**
 * What is pressed to open and close the calendar. What is inside it is in a row, and `:open` is for
 * while it is open. Give it an `aria-label`: the date in it is its value and not its name.
 */
export function DatePickerTrigger(props: DatePickerTriggerProps) {
  const { choose, disabled, invalid, overlay, value } = useFrom(
    Around,
    'DatePicker.Trigger',
    'a DatePicker.Root'
  )
  const { anchor, change, open } = overlay

  return (
    <Trigger
      aria-value={between(daysOf(value), words().date) || undefined}
      role="ComboBox"
      {...props}
      anchor={anchor}
      clears={value !== null}
      disabled={props.disabled || disabled}
      invalid={invalid}
      onChange={change}
      onClear={(_, app) => choose(null, app)}
      open={open}
    />
  )
}

export interface DatePickerValueProps extends Omit<TextProps, 'children'> {
  /**
   * Writes what is chosen: a function of the date, or of the start and the end of a range. Without
   * it a date is as short as `Dec 26, 2026`, in the app's language.
   */
  children?: (start: string, end: string) => ReactNode
  /** Shown while nothing is chosen. */
  placeholder?: string
  /** Without one it is the text's, at half its opacity. */
  placeholderColor?: Color
}

/** The date that is chosen, or both ends of the range. */
export function DatePickerValue({
  children,
  placeholder,
  placeholderColor,
  ...props
}: DatePickerValueProps) {
  const { value } = useFrom(Around, 'DatePicker.Value', 'a DatePicker.Root')
  const days = daysOf(value)
  const [start, end = start] = [value ?? []].flat()

  if (days.length === 0) {
    return (
      <Placeholder {...props} placeholderColor={placeholderColor}>
        {placeholder}
      </Placeholder>
    )
  }

  return (
    <Text {...props}>
      {children ? children(start, end) : between(days, words().shortDate)}
    </Text>
  )
}

export interface DatePickerPopupProps extends PopupProps, PlacementProps {}

/**
 * What floats beside the trigger, with the parts of a `Calendar` in it. It is there only while it
 * is open. It closes once a date is chosen, or both ends of a range.
 */
export function DatePickerPopup({ children, ...props }: DatePickerPopupProps) {
  const { calendar, choose, overlay, value } = useFrom(
    Around,
    'DatePicker.Popup',
    'a DatePicker.Root'
  )
  const { anchor, change, closeOnEscape, closeOnPressOutside, open } = overlay

  return open ? (
    <CalendarIn
      {...calendar}
      autoFocus
      box={(parts) => (
        <Popup
          role="Dialog"
          {...props}
          anchor={anchor}
          closeOnEscape={closeOnEscape}
          closeOnPressOutside={closeOnPressOutside}
          onChange={change}
          open
          takesKeyboard
        >
          {parts}
        </Popup>
      )}
      defaultMonth={
        daysOf(value).length > 0 ? undefined : calendar.defaultMonth
      }
      onChange={(event, app) => {
        choose(event.value, app)
        change({ open: false, type: 'change' }, app)
      }}
      value={value}
    >
      {children}
    </CalendarIn>
  ) : null
}

import type {
  Application,
  FocusHandle,
  TextProps,
  ViewProps,
} from '@react-gpui/core'
import { requireNativeComponent, Text, View } from '@react-gpui/core'
import type { ReactNode, RefObject } from 'react'
import {
  createContext,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Button } from './button'
import { Trigger } from './collapsible'
import type { ControlProps, GroupProps, Handler, States } from './control'
import { each, useControlled } from './control'
import {
  addMonths,
  dayOf,
  FIRST,
  LAST,
  monthOf,
  partsOf,
  read,
  today as readToday,
  words,
  write,
} from './dates'

/** A date, or where a range starts and ends: `'2026-12-26'`. */
export type CalendarValue<Range extends boolean = boolean> = Range extends true
  ? [start: string, end: string]
  : string

export interface CalendarEvent<Range extends boolean = false> {
  type: 'change'
  /** The date that is chosen now, or both ends of the range. */
  value: CalendarValue<Range>
}

export interface CalendarMonthEvent {
  /** The month that is shown now, `'2026-12'`. Of more than one it is the first. */
  month: string
  type: 'monthChange'
}

export interface CalendarRootProps<Range extends boolean = false>
  extends ViewProps {
  /**
   * Has the keyboard come to the day that Tab does as the calendar first appears, as for one in a
   * popover.
   * @default false
   */
  autoFocus?: boolean
  /**
   * The month shown to start with, when it has no `month`: `'2026-12'`. Without one it is that of
   * the date chosen, or else this month.
   */
  defaultMonth?: string
  /** What is chosen to start with, when it has no `value`. */
  defaultValue?: CalendarValue<Range> | null
  /** Turns off all of it. */
  disabled?: boolean
  /**
   * The day a week starts on, from 0 for Sunday to 6 for Saturday. Without one it is as usual in
   * the region of the device's locale.
   */
  firstDayOfWeek?: number
  /** Whether a date cannot be chosen. It is called for each day that is shown. */
  isDisabled?: (date: string) => boolean
  /** The last date that can be chosen, `'2026-12-31'`. */
  max?: string
  /** The first date that can be chosen. */
  min?: string
  /**
   * The month that is shown, `'2026-12'`. With it the month is controlled: another is shown only
   * if `onMonthChange` stores it. Leave it out and the calendar keeps its own, and goes to that of
   * a `value` that is not in sight.
   */
  month?: string
  /**
   * How many months are shown at a time, each by a `Calendar.Days` of its own.
   * @default 1
   */
  months?: number
  /** When a date is chosen, or both ends of a range are. */
  onChange?: (event: CalendarEvent<Range>, app: Application) => void
  /** When another month is shown by a press or a key. */
  onMonthChange?: (event: CalendarMonthEvent, app: Application) => void
  /**
   * Has two dates chosen, and all from one to the other.
   * @default false
   */
  range?: Range
  /**
   * What is chosen: a date, or two for a `range`. With it the calendar is controlled: a press
   * changes it only if `onChange` stores it. `null` is nothing. Leave it out and the calendar
   * keeps its own.
   */
  value?: CalendarValue<Range> | null
}

/** A day, as a function that is the child of a `Calendar.Week` is told of it. */
export interface CalendarDayInfo {
  /** `'2026-12-26'` */
  date: string
  /** Whether it cannot be chosen. */
  disabled: boolean
  /** Whether a range ends on it. */
  end: boolean
  /** Whether it is in the range, on either end too. */
  inRange: boolean
  /** Whether it is of the month before or after, and there to fill the week. */
  outside: boolean
  /** Whether it is the date chosen, or either end of the range. */
  selected: boolean
  /** Whether a range starts on it. */
  start: boolean
  /** The day of the month, in the digits of the app's language. */
  text: string
  today: boolean
}

/** A day of the week, as a function that is the child of `Calendar.Weekdays` is told of it. */
export interface CalendarWeekdayInfo {
  /** `Monday` */
  long: string
  /** `M` */
  narrow: string
  /** `Mon` */
  short: string
  /** From 0 for Sunday to 6 for Saturday. */
  weekday: number
}

/** A month, as a function that is the child of `Calendar.Months` is told of it. */
export interface CalendarMonthInfo {
  /** Whether no day of it can be chosen, by `min` and `max`. */
  disabled: boolean
  /** `December` */
  long: string
  /** `'2026-12'` */
  month: string
  /** Whether it is the one that is shown. */
  selected: boolean
  /** `Dec` */
  short: string
}

/** A year, as a function that is the child of `Calendar.Years` is told of it. */
export interface CalendarYearInfo {
  /** Whether no day of it can be chosen, by `min` and `max`. */
  disabled: boolean
  /** Whether the month that is shown is in it. */
  selected: boolean
  /** The year, as the app's language writes it. */
  text: string
  year: number
}

type Show = 'days' | 'months' | 'years'

interface Pressed {
  key: string
  shift: boolean
}

/** What the parts of a calendar go by. A day, a month and a year are each their first day here. */
interface State {
  /** The month that is shown, or the one whose year or years are. */
  at: number
  back: boolean
  /** What there is to choose from. */
  cells: number[]
  choose: (day: number, app: Application) => void
  come: (day: number) => void
  /** What Tab comes to, and the arrow keys go from. */
  current: number | undefined
  disabled: boolean | undefined
  /** Whether this can be chosen. */
  enabled: (cell: number) => boolean
  end: number | undefined
  firstDayOfWeek: number
  forward: boolean
  /** The one of them that has the keyboard, or `true` for one that is to have it. */
  held: RefObject<FocusHandle | boolean | null>
  /** The one that Tab comes to. */
  here: RefObject<FocusHandle | null>
  look: (view: Show) => void
  move: Handler<Pressed>
  page: (by: number, app: Application) => void
  range: boolean | undefined
  shown: number
  start: number | undefined
  today: number
  view: Show
}

const InCalendar = createContext<State | null>(null)

function useCalendar() {
  const state = useContext(InCalendar)

  if (!state) {
    throw new Error('a part of a Calendar is to be inside one')
  }

  return state
}

/** How many months are in one of what is chosen from, how many of them in a row, and in all. */
const MONTHS = { count: 12, row: 3, size: 1 }
const YEARS = { count: 20, row: 5, size: 12 }

/** The first month of the year a day is in, or of the twenty years. */
function pageOf(view: Show, day: number) {
  const { year } = partsOf(day)

  return dayOf(view === 'years' ? year - ((year - 1) % 20) : year, 0, 1)
}

/** The days there are to choose from, or the months or years. */
function cellsOf(view: Show, from: number, until: number) {
  if (view === 'days') {
    return Array.from({ length: until - from }, (_, nth) => from + nth)
  }

  const { count, size } = view === 'years' ? YEARS : MONTHS

  return Array.from({ length: count }, (_, nth) =>
    monthOf(from, nth * size)
  ).filter((cell) => cell <= LAST)
}

/** What the days that can be chosen are known by. */
interface Limits {
  enabled: (day: number) => boolean
  firstDayOfWeek: number
  high: number
  low: number
}

/**
 * The first that can be chosen from there on, going this many days at a time.
 * ponytail: it gives up after a year's worth, as when no day can be. Look further if a calendar has
 * a longer time with none that is to be crossed by the arrow keys.
 */
function seek(day: number, step: number, { enabled, high, low }: Limits) {
  for (let tries = 0; tries < 366; tries += 1) {
    const next = day + tries * step

    if (step > 0 ? next > high : next < low) {
      return
    }

    if (enabled(next)) {
      return next
    }
  }
}

/** The day a key goes to. One that cannot be chosen is passed over. */
function dayBy(day: number, { key, shift }: Pressed, limits: Limits) {
  const begins = day - ((partsOf(day).weekday - limits.firstDayOfWeek + 7) % 7)
  const [first, step] = {
    down: [day + 7, 7],
    end: [begins + 6, -1],
    home: [begins, 1],
    left: [day - 1, -1],
    right: [day + 1, 1],
    up: [day - 7, -7],
  }[key] ?? [day, 0]

  if (step) {
    return seek(first, step, limits)
  }

  const way = key === 'pageup' ? -1 : 1
  const next = Math.max(
    limits.low,
    Math.min(limits.high, addMonths(day, shift ? way * 12 : way))
  )

  // As near to it as there is in its month, and in another only if that has none.
  const near = {
    ...limits,
    high: Math.min(limits.high, monthOf(next, 1) - 1),
    low: Math.max(limits.low, monthOf(next)),
  }

  return (
    seek(next, way, near) ??
    seek(next, -way, near) ??
    seek(next, way, limits) ??
    seek(next, -way, limits)
  )
}

/** What day it is. It is asked each minute, as no timer counts the time a computer sleeps. */
function useToday() {
  const [today, setToday] = useState(readToday)

  useEffect(() => {
    const timer = setInterval(() => setToday(readToday), 60_000)

    return () => clearInterval(timer)
  }, [])

  return today
}

/**
 * A month of days, or more than one side by side, of which a date or a `range` is chosen. In it go
 * a `Calendar.Days` for each month, and what goes from one month to another.
 */
export function CalendarRoot<Range extends boolean = false>(
  props: CalendarRootProps<Range>
) {
  return <CalendarIn {...props} />
}

interface CalendarInProps<Range extends boolean>
  extends CalendarRootProps<Range> {
  /** Draws what it is in, which is a `<View>` without this. */
  box?: (parts: ReactNode) => ReactNode
}

/** A calendar that can be in something of another kind, as that of a `DatePicker` is in a popup. */
export function CalendarIn<Range extends boolean = false>({
  autoFocus = false,
  box,
  children,
  defaultMonth,
  defaultValue = null,
  disabled,
  firstDayOfWeek = words().firstDayOfWeek,
  isDisabled,
  max,
  min,
  month,
  months = 1,
  onChange,
  onMonthChange,
  range,
  value: given,
  ...props
}: CalendarInProps<Range>) {
  const [value, setValue] = useControlled<CalendarValue | null>(
    given,
    defaultValue
  )
  const key = String(value)
  const [first, last = first] = [value ?? []].flat().map(read)
  // The start of a range that has no end yet. It is let go if the value becomes another.
  const [started, setStarted] = useState<number>()
  const start = started ?? first
  const end = started === undefined ? last : undefined

  const low = read(min) ?? FIRST
  const high = read(max) ?? LAST
  const within = (day: number) => Math.max(low, Math.min(high, day))
  const today = useToday()

  const [view, setView] = useState<Show>('days')
  // The month that is shown, and the value it was last shown for.
  const [own, setOwn] = useState({
    key,
    shown: monthOf(read(`${defaultMonth}-01`) ?? first ?? within(today)),
  })
  const shown = read(`${month}-01`) ?? own.shown
  // The month whose year, or whose twenty years, are there to choose from.
  const [looked, setLooked] = useState<number | null>(null)
  const at = view === 'days' ? shown : (looked ?? shown)
  const { count, row, size } = view === 'years' ? YEARS : MONTHS
  const from = view === 'days' ? shown : pageOf(view, at)
  const until = monthOf(from, view === 'days' ? months : count * size)
  const visible = (day: number) => day >= from && day < until

  /** The month to show for a day to be in sight. */
  const reveal = (day: number) => {
    const after = monthOf(shown, months)

    return day >= shown && day < after
      ? shown
      : monthOf(day, day < after ? 0 : 1 - months)
  }

  if (own.key !== key) {
    const either = [first, last].map((day) =>
      day === undefined ? shown : reveal(day)
    )

    setStarted(undefined)
    // Either end of a range is enough to see, as is the one that was just pressed.
    setOwn({ key, shown: either.includes(shown) ? own.shown : either[0] })
  }

  const cells = cellsOf(view, from, until)
  const enabled = (cell: number) =>
    !disabled &&
    (view === 'days'
      ? cell >= low && cell <= high && !isDisabled?.(write(cell))
      : monthOf(cell, size) > low && cell <= high)
  const cellOf = (day: number) =>
    view === 'days' ? day : monthOf(day, -(partsOf(day).month % size))

  // Where the keyboard was sent, and where it was before that, as the app may not have let the
  // month change.
  const [sent, setSent] = useState<number[]>([])
  const current =
    [...sent, ...(view === 'days' ? [start, today] : []), shown]
      .map((day) => (day === undefined ? Number.NaN : cellOf(day)))
      .find((cell) => visible(cell) && enabled(cell)) ?? cells.find(enabled)

  const here = useRef<FocusHandle>(null)
  const held = useRef<FocusHandle | boolean | null>(autoFocus)

  // While the keyboard is in it, it is on the one Tab comes to. Without this it would stay in its
  // place as another month is shown there, whoever has that shown and when, and be on another day.
  useLayoutEffect(() => {
    if (held.current && held.current !== here.current) {
      here.current?.focus()
    }

    held.current &&= here.current
  })

  const look = (next: Show) => {
    setSent([])
    setLooked(null)
    setView(next)
  }

  const show = (next: number, app: Application) => {
    if (next !== shown) {
      setOwn((was) => ({ ...was, shown: next }))
      onMonthChange?.(
        { month: write(next).slice(0, 7), type: 'monthChange' },
        app
      )
    }
  }

  /** The month or the year a key goes to. Those that cannot be chosen are all before or after. */
  const cellBy = (cell: number, { key: pressed }: Pressed) => {
    const ends = { end: cells.findLast(enabled), home: cells.find(enabled) }
    const far = {
      down: row,
      left: -1,
      pagedown: count,
      pageup: -count,
      right: 1,
      up: -row,
    }[pressed]

    return far
      ? cellOf(within(monthOf(cell, far * size)))
      : ends[pressed as keyof typeof ends]
  }

  const state: State = {
    at,
    back: from > low,
    cells,
    choose: (day, app) => {
      // The keyboard goes to it, or on from the days once what was pressed is gone.
      held.current ||= true

      if (view !== 'days') {
        // A year is chosen for the same month of it.
        const more = view === 'years' ? partsOf(shown).month : 0

        show(monthOf(within(monthOf(day, more))), app)
        look('days')
        return
      }

      setSent([day])
      show(reveal(day), app)

      if (range && (started === undefined || day < started)) {
        setStarted(day)
        return
      }

      const chosen = (
        range ? [write(started ?? day), write(day)] : write(day)
      ) as CalendarValue<Range>

      setStarted(undefined)
      setValue(chosen)
      onChange?.({ type: 'change', value: chosen }, app)
    },
    come: (day) => {
      if (day !== current && visible(day)) {
        setSent([day])
      }
    },
    current,
    disabled,
    enabled,
    end,
    firstDayOfWeek,
    forward: until <= high,
    held,
    here,
    look,
    move: (pressed, app) => {
      if (current === undefined) {
        return
      }

      const next =
        view === 'days'
          ? dayBy(current, pressed, { enabled, firstDayOfWeek, high, low })
          : cellBy(current, pressed)

      if (next !== undefined && next !== current) {
        held.current ||= true
        setSent([next, current])

        if (view === 'days') {
          show(reveal(next), app)
        } else {
          setLooked(next)
        }
      }
    },
    page: (way, app) => {
      if (view === 'days') {
        show(monthOf(within(monthOf(shown, way))), app)
      } else {
        setLooked(monthOf(within(monthOf(at, way * count * size))))
      }
    },
    range,
    shown,
    start,
    today,
    view,
  }

  const parts = <InCalendar value={state}>{children}</InCalendar>

  return box ? (
    box(parts)
  ) : (
    <View {...props} disabled={disabled}>
      {parts}
    </View>
  )
}

/** A month's first day, for what is in it. */
const Month = createContext(0)

export interface CalendarHeadingProps extends TextProps {
  /**
   * Which of the `months` it is for, from 0.
   * @default 0
   */
  index?: number
}

/** The month and the year that are shown, such as `December 2026`. */
export function CalendarHeading({ index = 0, ...props }: CalendarHeadingProps) {
  const text = words().heading(monthOf(useCalendar().shown, index))

  return (
    <Text aria-label={text} role="Heading" {...props}>
      {props.children ?? text}
    </Text>
  )
}

/**
 * Shows the month before, or while months or years are there to choose from, those before. Give it
 * an `aria-label` if there is no text in it.
 */
export function CalendarPrevious(props: ControlProps) {
  const { back, disabled, page } = useCalendar()

  return (
    <Button
      {...props}
      disabled={props.disabled || disabled || !back}
      onClick={(event, app) => {
        page(-1, app)
        props.onClick?.(event, app)
      }}
    />
  )
}

/** Shows the month after, or the months or years after. */
export function CalendarNext(props: ControlProps) {
  const { disabled, forward, page } = useCalendar()

  return (
    <Button
      {...props}
      disabled={props.disabled || disabled || !forward}
      onClick={(event, app) => {
        page(1, app)
        props.onClick?.(event, app)
      }}
    />
  )
}

export interface CalendarViewTriggerProps extends ControlProps {
  /** What it shows in place of the days: `Calendar.Months` or `Calendar.Years`. */
  view: 'months' | 'years'
}

/**
 * Shows the months or the years to choose from in place of the days, and the days again. `:open` is
 * for while it does. The month that is shown is in it, or the year, unless you put something else
 * there.
 */
export function CalendarViewTrigger({
  view: shows,
  ...props
}: CalendarViewTriggerProps) {
  const { at, disabled, look, shown, view } = useCalendar()

  return (
    <Trigger
      {...props}
      disabled={props.disabled || disabled}
      onChange={({ open }) => look(open ? shows : 'days')}
      open={view === shows}
    >
      {props.children ?? (
        <Text>
          {shows === 'years'
            ? words().year(view === 'months' ? at : shown)
            : words().month(shown)}
        </Text>
      )}
    </Trigger>
  )
}

// It keeps the keys that move in it, so `onKeyDown` is for what is in it.
type KeysProps = Omit<GroupProps, 'disabled' | 'onKeyDown'>

const Native = requireNativeComponent<
  KeysProps & { disabled?: boolean; onKey: Handler<Pressed> }
>('ui.calendar')

export interface CalendarDaysProps extends KeysProps {
  /** A `Calendar.Weekdays` and a `Calendar.Week`, which is what is in it without any. */
  children?: ReactNode
  /**
   * Which of the `months` it is, from 0.
   * @default 0
   */
  index?: number
}

/**
 * The days of a month, in weeks. It is there only while days are what is chosen from, and not
 * `Calendar.Months` or `Calendar.Years`.
 */
export function CalendarDays({
  children = (
    <>
      <CalendarWeekdays />
      <CalendarWeek />
    </>
  ),
  index = 0,
  ...props
}: CalendarDaysProps) {
  const { disabled, move, shown, view } = useCalendar()
  const month = monthOf(shown, index)

  return view === 'days' ? (
    <Native
      aria-label={words().heading(month)}
      role="Grid"
      {...props}
      disabled={disabled}
      onKey={move}
    >
      <Month value={month}>{children}</Month>
    </Native>
  ) : null
}

const Weekday = createContext<CalendarWeekdayInfo | null>(null)

export interface CalendarWeekdaysProps extends Omit<ViewProps, 'children'> {
  /** What is drawn for each: a `Calendar.Weekday`, or a function that returns one. */
  children?: ReactNode | ((info: CalendarWeekdayInfo) => ReactNode)
}

/** The names of the days of the week, in a row. */
export function CalendarWeekdays({
  children = <CalendarWeekday />,
  style,
  ...props
}: CalendarWeekdaysProps) {
  const { firstDayOfWeek } = useCalendar()
  const names = words()

  return (
    <View role="Row" {...props} style={[{ flexDirection: 'row' }, style]}>
      {[0, 1, 2, 3, 4, 5, 6].map((at) => {
        const weekday = (firstDayOfWeek + at) % 7
        // The 4th of January 1970 was a Sunday.
        const day = 3 + weekday
        const info: CalendarWeekdayInfo = {
          long: names.weekday(day),
          narrow: names.tinyWeekday(day),
          short: names.shortWeekday(day),
          weekday,
        }

        return (
          <Weekday key={at} value={info}>
            {each(children, info)}
          </Weekday>
        )
      })}
    </View>
  )
}

/** The name of a day of the week, `Mon` unless you put something else in it. */
export function CalendarWeekday(props: ViewProps) {
  const weekday = useContext(Weekday)

  return (
    <View aria-label={weekday?.long} role="ColumnHeader" {...props}>
      {props.children ?? <Text>{weekday?.short}</Text>}
    </View>
  )
}

interface Day extends CalendarDayInfo {
  day: number
}

const InWeek = createContext<Day | null>(null)

export interface CalendarWeekProps extends Omit<ViewProps, 'children'> {
  /** What is drawn for each day: a `Calendar.Day`, or a function that returns one. */
  children?: ReactNode | ((info: CalendarDayInfo) => ReactNode)
}

/**
 * A week of days, in a row. It is drawn once for each week of the month, so what it is given, its
 * `style` too, is for every one.
 */
export function CalendarWeek({
  children = <CalendarDay />,
  style,
  ...props
}: CalendarWeekProps) {
  const { enabled, end, firstDayOfWeek, range, start, today } = useCalendar()
  const month = useContext(Month)
  const next = monthOf(month, 1)
  const first = month - ((partsOf(month).weekday - firstDayOfWeek + 7) % 7)
  const weeks = Array.from(
    { length: Math.ceil((next - first) / 7) },
    (_, week) => first + week * 7
  )

  return weeks.map((week) => (
    <View
      // Another month has its weeks in the same rows.
      key={week - first}
      role="Row"
      {...props}
      style={[{ flexDirection: 'row' }, style]}
    >
      {[0, 1, 2, 3, 4, 5, 6].map((at) => {
        const day = week + at
        const [starts, ends] = [day === start, day === end]
        const info: CalendarDayInfo = {
          date: write(day),
          disabled: !enabled(day),
          end: Boolean(range) && ends,
          inRange:
            Boolean(range) &&
            start !== undefined &&
            end !== undefined &&
            day >= start &&
            day <= end,
          outside: day < month || day >= next,
          selected: starts || ends,
          start: Boolean(range) && starts,
          text: words().digits(day),
          today: day === today,
        }

        return (
          <InWeek key={at} value={{ ...info, day }}>
            {each(children, info)}
          </InWeek>
        )
      })}
    </View>
  ))
}

/** What a day, a month and a year each take. Tab stops at one of them. */
type CellProps = Omit<ControlProps, 'autoFocus' | 'disabled' | 'tabIndex'>

const Pressable = Button as (
  props: ControlProps &
    States & { inRange?: boolean; outside?: boolean; today?: boolean }
) => ReactNode

/** One of what is chosen from, which the keyboard is sent to when it is the one Tab comes to. */
function Cell({
  cell,
  onBlur,
  onClick,
  onFocus,
  ref,
  stops,
  ...props
}: Parameters<typeof Pressable>[0] & { cell: number; stops: boolean }) {
  const { choose, come, held, here } = useCalendar()
  const own = useRef<FocusHandle>(null)

  useImperativeHandle(ref, () => own.current as FocusHandle, [])
  useLayoutEffect(() => {
    if (stops) {
      here.current = own.current

      return () => {
        here.current = null
      }
    }
  }, [here, stops])

  return (
    <Pressable
      {...props}
      onBlur={(event, app) => {
        held.current = null
        onBlur?.(event, app)
      }}
      onClick={(event, app) => {
        choose(cell, app)
        onClick?.(event, app)
      }}
      onFocus={(event, app) => {
        held.current = own.current
        come(cell)
        onFocus?.(event, app)
      }}
      ref={own}
      tabIndex={stops ? 0 : -1}
    />
  )
}

export interface CalendarDayProps extends CellProps {}

/**
 * A day to choose. What is in it is in its middle: the day of the month, unless you put something
 * else there. `:selected` is for the one chosen, or both ends of a range, `:in-range` for all of a
 * range, `:outside` for a day of the month before or after, and `:today` for this one.
 */
export function CalendarDay({ children, ...props }: CalendarDayProps) {
  const { current } = useCalendar()
  const info = useContext(InWeek)

  if (!info) {
    return null
  }

  const { day, disabled, inRange, outside, selected, text, today } = info

  return (
    <Cell
      aria-label={words().date(day)}
      aria-toggled={selected || inRange}
      {...props}
      cell={day}
      disabled={disabled}
      inRange={inRange}
      outside={outside}
      selected={selected}
      stops={day === current && !outside}
      today={today}
    >
      {children ?? <Text>{text}</Text>}
    </Cell>
  )
}

interface Choice {
  cell: number
  disabled: boolean
  long: string
  selected: boolean
  text: string
}

const InChoices = createContext<Choice | null>(null)

/** A month or a year. */
function ChoiceCell({ children, ...props }: CellProps) {
  const { current } = useCalendar()
  const choice = useContext(InChoices)

  if (!choice) {
    return null
  }

  const { cell, disabled, long, selected, text } = choice

  return (
    <Cell
      aria-label={long}
      aria-selected={selected}
      role="ListBoxOption"
      {...props}
      cell={cell}
      disabled={disabled}
      selected={selected}
      stops={cell === current}
    >
      {children ?? <Text>{text}</Text>}
    </Cell>
  )
}

export interface CalendarMonthsProps extends Omit<KeysProps, 'children'> {
  /** What is drawn for each month: a `Calendar.Month`, or a function that returns one. */
  children?: ReactNode | ((info: CalendarMonthInfo) => ReactNode)
}

/**
 * The months of the year, to choose the one to show. They are in rows of three, and there only
 * once a `Calendar.ViewTrigger` has been pressed for them.
 */
export function CalendarMonths({
  children = <CalendarMonth />,
  style,
  ...props
}: CalendarMonthsProps) {
  const { cells, disabled, enabled, move, shown, view } = useCalendar()
  const { month: longOf, shortMonth, year } = words()

  return view === 'months' ? (
    <Native
      aria-label={year(cells[0])}
      role="ListBox"
      {...props}
      disabled={disabled}
      onKey={move}
      style={[{ display: 'grid', gridColumns: MONTHS.row }, style]}
    >
      {cells.map((cell) => {
        const info: CalendarMonthInfo = {
          disabled: !enabled(cell),
          long: longOf(cell),
          month: write(cell).slice(0, 7),
          selected: cell === shown,
          short: shortMonth(cell),
        }

        return (
          <InChoices key={cell} value={{ ...info, cell, text: info.short }}>
            {each(children, info)}
          </InChoices>
        )
      })}
    </Native>
  ) : null
}

export interface CalendarMonthProps extends CellProps {}

/** A month to choose, `Dec` unless you put something else in it. `:selected` is for the one shown. */
export function CalendarMonth(props: CalendarMonthProps) {
  return <ChoiceCell {...props} />
}

export interface CalendarYearsProps extends Omit<KeysProps, 'children'> {
  /** What is drawn for each year: a `Calendar.Year`, or a function that returns one. */
  children?: ReactNode | ((info: CalendarYearInfo) => ReactNode)
}

/**
 * Twenty years, to choose the one to show. They are in rows of five, and there only once a
 * `Calendar.ViewTrigger` has been pressed for them.
 */
export function CalendarYears({
  children = <CalendarYear />,
  style,
  ...props
}: CalendarYearsProps) {
  const { cells, disabled, enabled, move, shown, view } = useCalendar()
  const ends = [...cells.slice(0, 1), ...cells.slice(-1)].map(words().year)

  return view === 'years' ? (
    <Native
      aria-label={ends.join(' – ')}
      role="ListBox"
      {...props}
      disabled={disabled}
      onKey={move}
      style={[{ display: 'grid', gridColumns: YEARS.row }, style]}
    >
      {cells.map((cell) => {
        const { year } = partsOf(cell)
        const info: CalendarYearInfo = {
          disabled: !enabled(cell),
          selected: year === partsOf(shown).year,
          text: words().year(cell),
          year,
        }

        return (
          <InChoices key={cell} value={{ ...info, cell, long: info.text }}>
            {each(children, info)}
          </InChoices>
        )
      })}
    </Native>
  ) : null
}

export interface CalendarYearProps extends CellProps {}

/** A year to choose. `:selected` is for the one shown. */
export function CalendarYear(props: CalendarYearProps) {
  return <ChoiceCell {...props} />
}

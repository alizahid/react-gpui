import type { Application, ViewProps } from '@react-gpui/core'
import { requireNativeComponent, Text } from '@react-gpui/core'
import type { ReactNode } from 'react'
import { createContext, useState } from 'react'
import type { ControlProps, Handler, States } from './control'
import { useControlled, useFrom } from './control'

export type TimeFieldPart = 'hour' | 'minute' | 'second' | 'period'

type Cycle = 'h12' | 'h23'

/** What each part shows, as a number. The `period` is 0 for AM and 1 for PM. */
type Parts = Partial<Record<TimeFieldPart, number>>

export interface TimeFieldEvent {
  type: 'change'
  /**
   * The time, `HH:MM`, or `HH:MM:SS` with a `precision` of `second`, of 24 hours whatever the field
   * shows. It is `null` while a part of it is empty.
   */
  value: string | null
}

export interface TimeFieldRootProps extends Omit<ControlProps, 'role'> {
  /** The time it starts with, when it has no `value`. */
  defaultValue?: string | null
  /** Takes no key and no press. */
  disabled?: boolean
  /**
   * `h12` counts the hours to 12, with AM and PM, and `h23` to 24. Without one it is as the system
   * has it.
   */
  hourCycle?: 'h12' | 'h23'
  /**
   * Whether the time is wrong, which `:invalid` in its style is for.
   * @default false
   */
  invalid?: boolean
  /** After every edit that makes it another time, or none. */
  onChange?: (event: TimeFieldEvent, app: Application) => void
  /**
   * What it goes down to.
   * @default 'minute'
   */
  precision?: 'minute' | 'second'
  /**
   * The time, as `HH:MM` or `HH:MM:SS`, or `null` for none. With it the field is controlled: an
   * edit stays only if `onChange` stores it. Leave it out and the field keeps its own.
   */
  value?: string | null
}

const TIME = /^(?<hour>\d\d?):(?<minute>\d\d)(?::(?<second>\d\d))?/u

/** The least and the most a part can be. */
function bounds(
  part: TimeFieldPart,
  cycle: Cycle
): [least: number, most: number] {
  if (part === 'period') {
    return [0, 1]
  }
  if (part === 'hour') {
    return cycle === 'h12' ? [1, 12] : [0, 23]
  }

  return [0, 59]
}

/** The hour of a day as a clock of 12 hours has it. */
const halved = (hour: number) => ({
  hour: ((hour + 11) % 12) + 1,
  period: hour < 12 ? 0 : 1,
})

/** The parts of a time, and none of one that is not a time. */
function split(value: string | null, cycle: Cycle): Parts {
  const { hour, minute, second = 0 } = TIME.exec(value ?? '')?.groups ?? {}
  const parts = {
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
  }

  if (!(parts.hour < 24 && parts.minute < 60 && parts.second < 60)) {
    return {}
  }

  return cycle === 'h12' ? { ...parts, ...halved(parts.hour) } : parts
}

const two = (value: number) => `${value}`.padStart(2, '0')

/** The time that parts make, once there is one of each. */
function join(
  { hour, minute, period, second }: Parts,
  cycle: Cycle,
  precision: 'minute' | 'second'
) {
  if (
    hour === undefined ||
    minute === undefined ||
    (cycle === 'h12' && period === undefined) ||
    (precision === 'second' && second === undefined)
  ) {
    return null
  }

  const time = [
    cycle === 'h12' ? (hour % 12) + (period ?? 0) * 12 : hour,
    minute,
    second ?? 0,
  ]

  return time
    .slice(0, precision === 'second' ? 3 : 2)
    .map(two)
    .join(':')
}

/** The parts with one of them a step on, round from its most to its least. */
function stepped(
  parts: Parts,
  part: TimeFieldPart,
  by: number,
  cycle: Cycle
): Parts {
  const [least, most] = bounds(part, cycle)
  const { [part]: value, hour, period } = parts

  if (value === undefined) {
    return { ...parts, [part]: by > 0 ? least : most }
  }
  // An hour after 11 AM it is noon.
  if (part === 'hour' && period !== undefined && hour !== undefined) {
    return {
      ...parts,
      ...halved(((hour % 12) + period * 12 + by + 24) % 24),
    }
  }

  const count = most - least + 1

  return { ...parts, [part]: ((value - least + by + count) % count) + least }
}

let usual: Cycle | undefined

/** How the system counts the hours, or a polyfill for its language, which wants an hour to say. */
function systemCycle() {
  if (!usual) {
    const { hourCycle } = Intl.DateTimeFormat().resolvedOptions()
    const cycle =
      hourCycle ??
      Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions()
        .hourCycle

    usual = cycle === 'h11' || cycle === 'h12' ? 'h12' : 'h23'
  }

  return usual
}

interface Time {
  cycle: Cycle
  disabled?: boolean
  parts: Parts
  precision: 'minute' | 'second'
  select: (part: TimeFieldPart) => void
  /** The part that keys are for, while the keyboard is here. */
  selected?: TimeFieldPart
  step: (part: TimeFieldPart, by: number, app: Application) => void
}

const InTime = createContext<Time | null>(null)

const Native = requireNativeComponent<
  Omit<
    TimeFieldRootProps,
    'defaultValue' | 'hourCycle' | 'onChange' | 'precision' | 'value'
  > & {
    onEdit: Handler<{ key: string; next: TimeFieldPart | null }>
    onSelect: Handler<{ part: TimeFieldPart }>
    part: TimeFieldPart
    value?: string
  }
>('ui.time-field')

/**
 * A time of the day that is typed, or stepped by the arrow keys, a part at a time. In it go a
 * `TimeField.Segment` for each part, in a row, with what is to be between them.
 */
export function TimeFieldRoot({
  children,
  defaultValue = null,
  hourCycle,
  onBlur,
  onChange,
  onFocus,
  precision = 'minute',
  value: given,
  ...props
}: TimeFieldRootProps) {
  const { disabled } = props
  const cycle = hourCycle ?? systemCycle()
  const [value, setValue] = useControlled<string | null>(given, defaultValue)
  // What has been put in so far, which can be less than a time.
  const [draft, setDraft] = useState<{ cycle: Cycle; parts: Parts }>()
  const [part, setPart] = useState<TimeFieldPart>('hour')
  // The first of two digits.
  const [begun, setBegun] = useState<number>()
  const [focused, setFocused] = useState(false)
  const kept =
    draft?.cycle === cycle && join(draft.parts, cycle, precision) === value
  const parts = kept ? draft.parts : split(value, cycle)

  // The app has it another way, and a `null` from it later is not to bring this back.
  if (draft && !kept) {
    setDraft(undefined)
  }

  const select = (next: TimeFieldPart) => {
    setPart(next)
    setBegun(undefined)
  }
  const change = (next: Parts, app: Application) => {
    const time = join(next, cycle, precision)

    setDraft({ cycle, parts: next })

    if (time !== value) {
      setValue(time)
      onChange?.({ type: 'change', value: time }, app)
    }
  }
  const step = (which: TimeFieldPart, by: number, app: Application) => {
    setBegun(undefined)
    change(stepped(parts, which, by, cycle), app)
  }
  const type = (
    digit: number,
    next: TimeFieldPart | null,
    app: Application
  ) => {
    const [least, most] = bounds(part, cycle)
    const both = (begun ?? 0) * 10 + digit
    // Two that make no hour are the start of another.
    const second = begun !== undefined && both >= least && both <= most
    const typed = second ? both : digit

    // The 0 of 09 is no hour of 12 yet.
    if (typed >= least) {
      change({ ...parts, [part]: typed }, app)
    }

    if (!second && digit * 10 <= most) {
      setBegun(digit)
    } else {
      select(next ?? part)
    }
  }
  const time: Time = {
    cycle,
    disabled,
    parts,
    precision,
    select,
    selected: focused && !disabled ? part : undefined,
    step,
  }

  return (
    <Native
      {...props}
      onBlur={(event, app) => {
        setFocused(false)
        setBegun(undefined)
        onBlur?.(event, app)
      }}
      onEdit={({ key, next }, app) => {
        if (key === 'up' || key === 'down') {
          step(part, key === 'up' ? 1 : -1, app)
        } else if (key === 'backspace' || key === 'delete') {
          setBegun(undefined)
          change({ ...parts, [part]: undefined }, app)
        } else if (key === 'a' || key === 'p') {
          change({ ...parts, period: key === 'a' ? 0 : 1 }, app)
        } else {
          type(Number(key), next, app)
        }
      }}
      onFocus={(event, app) => {
        setFocused(true)
        onFocus?.(event, app)
      }}
      onSelect={(event) => select(event.part)}
      part={part}
      value={value ?? undefined}
    >
      <InTime value={time}>{children}</InTime>
    </Native>
  )
}

export interface TimeFieldSegmentProps
  extends Omit<ViewProps, 'children' | 'disabled' | 'role'> {
  /**
   * What to show in it, in place of its `text`: two digits, `AM` or `PM`, or `--` while it is
   * empty. The `value` is a number, 0 for AM and 1 for PM, and `null` while it is empty.
   */
  children?: (segment: { text: string; value: number | null }) => ReactNode
  /** Which part of the time it is for. */
  part: TimeFieldPart
}

const NativeSegment = requireNativeComponent<
  Omit<TimeFieldSegmentProps, 'children'> &
    States & {
      children: ReactNode
      onStep: Handler<{ by: number }>
    }
>('ui.time-field-segment')

function written(part: TimeFieldPart, value: number | undefined) {
  if (value === undefined) {
    return '--'
  }
  if (part === 'period') {
    return value === 0 ? 'AM' : 'PM'
  }

  return two(value)
}

/**
 * One part of the time. `:selected` is for the one that keys are for, while the field has the
 * keyboard. There is nothing of a `period` where the hours go to 24, nor of a `second` in a field
 * that goes down to the minute.
 */
export function TimeFieldSegment({
  children,
  onMouseDown,
  part,
  ...props
}: TimeFieldSegmentProps) {
  const time = useFrom(InTime, 'TimeField.Segment', 'a TimeField.Root')

  if (
    (part === 'period' && time.cycle === 'h23') ||
    (part === 'second' && time.precision === 'minute')
  ) {
    return null
  }

  const { [part]: value } = time.parts
  const text = written(part, value)
  const [least, most] = bounds(part, time.cycle)

  return (
    <NativeSegment
      aria-label={part}
      aria-max-numeric-value={most}
      aria-min-numeric-value={least}
      aria-numeric-value={value}
      aria-value={value === undefined ? undefined : text}
      {...props}
      disabled={time.disabled}
      onMouseDown={(event, app) => {
        time.select(part)
        onMouseDown?.(event, app)
      }}
      onStep={({ by }, app) => time.step(part, by, app)}
      part={part}
      selected={time.selected === part}
    >
      {children ? (
        children({ text, value: value ?? null })
      ) : (
        <Text>{text}</Text>
      )}
    </NativeSegment>
  )
}

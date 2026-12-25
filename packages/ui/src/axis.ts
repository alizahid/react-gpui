// Where an axis starts and ends, where its ticks are, and what is written there.

/** What is along an axis: a number, a date, or the name of a category. */
export type ChartValue = Date | number | string

/** What an app says of an axis. */
interface Given {
  max?: ChartValue
  min?: ChartValue
  ticks?: number | readonly ChartValue[]
}

export interface Scale {
  max: number
  min: number
  ticks: number[]
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** What a calendar goes by: which part of a date, how many of those, and how long that is. */
const CALENDAR: readonly (readonly [part: number, by: number, long: number])[] =
  [
    [5, 1, SECOND],
    [5, 5, 5 * SECOND],
    [5, 15, 15 * SECOND],
    [5, 30, 30 * SECOND],
    [4, 1, MINUTE],
    [4, 5, 5 * MINUTE],
    [4, 15, 15 * MINUTE],
    [4, 30, 30 * MINUTE],
    [3, 1, HOUR],
    [3, 3, 3 * HOUR],
    [3, 6, 6 * HOUR],
    [3, 12, 12 * HOUR],
    [2, 1, DAY],
    [2, 2, 2 * DAY],
    [2, 7, 7 * DAY],
    [1, 1, 30 * DAY],
    [1, 3, 91 * DAY],
    [0, 1, 365 * DAY],
  ]

/** What the parts of a date are at the start of a year. */
const FIRST = [0, 1, 1, 0, 0, 0]

const DAY_END = 'T00:00:00.000Z'

/** What an ISO date ends with if nothing is past the year, the month and so on, and where that is. */
const ENDS = [
  [`-01-01${DAY_END}`, 0, 4],
  [`-01${DAY_END}`, 0, 7],
  [DAY_END, 5, 10],
  [':00.000Z', 11, 16],
  ['', 11, 19],
] as const

const NOT_DIGIT = /\D+/u

/** 1, 2 or 5 times a power of ten, that `range` has about `count` of. */
function stepOf(range: number, count: number) {
  const power = 10 ** Math.floor(Math.log10(range / count))
  const rough = range / count / power

  if (rough >= Math.sqrt(50)) {
    return power * 10
  }
  if (rough >= Math.sqrt(10)) {
    return power * 5
  }

  return rough >= Math.SQRT2 ? power * 2 : power
}

/** So many steps from 0, without what binary makes of a tenth. */
const stepsTo = (count: number, step: number) =>
  Number((count * step).toPrecision(15))

/** Each step from one end to the other. */
function numbersOf(min: number, max: number, step: number) {
  const first = Math.ceil(min / step - 1e-9)
  const last = Math.floor(max / step + 1e-9)

  return Array.from({ length: Math.max(last - first + 1, 0) }, (_, index) =>
    stepsTo(first + index, step)
  )
}

/** Dates that are all at midnight in UTC, as one made of `2024-02-05` is, are read as that. */
export const inUtc = (dates: readonly number[]) =>
  dates.every((date) => date % DAY === 0)

const isoOf = (date: number, utc: boolean) =>
  new Date(
    utc ? date : date - new Date(date).getTimezoneOffset() * MINUTE
  ).toISOString()

/** At the start of a year, a month, a week, a day and so on, as a calendar has it. */
function datesOf(min: number, max: number, count: number, utc = false) {
  const long = (max - min) / count
  const off = (step: (typeof CALENDAR)[number]) =>
    Math.abs(Math.log(step[2] / long))
  const [part, each] = CALENDAR.reduce((best, step) =>
    off(step) < off(best) ? step : best
  )
  const by =
    part === 0 ? Math.max(stepOf((max - min) / (365 * DAY), count), each) : each
  const iso = isoOf(min, utc)
  const now = iso.split(NOT_DIGIT, 6).map(Number)
  const first = FIRST[part] as number
  let from = Math.floor(((now[part] as number) - first) / by) * by + first

  // A month is no number of weeks, so days are counted from where it starts, or from a Monday.
  if (part === 2) {
    from = now[2] as number
    from -= by === 7 ? (new Date(iso).getUTCDay() + 6) % 7 : 0
  }

  const at = (index: number) => {
    const date = FIRST.map((start, field) =>
      field < part ? (now[field] as number) : start
    )

    date[part] = from + index * by

    const [year, month, ...rest] = date as [number, number, number]

    return utc
      ? Date.UTC(year, month - 1, ...rest)
      : new Date(year, month - 1, ...rest).getTime()
  }
  const ticks: number[] = []

  for (let index = 0, date = at(0); date <= max; date = at(index)) {
    if (date >= min) {
      ticks.push(date)
    }
    index += 1
  }

  return ticks
}

/** The lowest and the highest of some numbers, or nothing if there are none. */
export function rangeOf(values: Iterable<number | null>) {
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY

  for (const value of values) {
    if (value !== null) {
      min = Math.min(min, value)
      max = Math.max(max, value)
    }
  }

  return min > max ? undefined : { max, min }
}

/** An end that the app says, if it is one: a date can be of no day. */
function endOf(end?: ChartValue) {
  const at = Number(end ?? Number.NaN)

  return Number.isFinite(at) ? at : undefined
}

/** Where an axis starts and ends: where the app says, or else where its values do. */
function endsOf(
  range: NonNullable<ReturnType<typeof rangeOf>>,
  max: number | undefined,
  min: number | undefined,
  dates = false
) {
  const low = min ?? range.min
  const high = max ?? range.max

  if (low < high || (min !== undefined && max !== undefined)) {
    return [low, high] as const
  }

  // Only one value, or none past the end that the app says: there is some room around that.
  const middle = min === undefined ? high : low
  const room = dates ? DAY : Math.abs(middle) / 2 || 1

  return [
    // All of them 0 is an axis up from there, unless that is where the app has it end.
    min === undefined && (middle !== 0 || max !== undefined)
      ? middle - room
      : middle,
    max === undefined ? middle + room : middle,
  ] as const
}

/**
 * An axis with about as many ticks as the app says, or those. A `round` one goes on to the next
 * tick at an end that the app says nothing of. One of what is `counted` has none between two.
 */
export function scaleOf(
  range: ReturnType<typeof rangeOf>,
  given: Given,
  {
    counted,
    dates,
    round,
    utc,
  }: { counted?: boolean; dates?: boolean; round?: boolean; utc?: boolean }
): Scale {
  const { ticks = 5 } = given
  const max = endOf(given.max)
  const min = endOf(given.min)

  if (!range && (min === undefined || max === undefined)) {
    return { max: 1, min: 0, ticks: [] }
  }

  const count = typeof ticks === 'number' ? ticks : 5
  const [from, to] = endsOf(range ?? { max: 1, min: 0 }, max, min, dates)
  const step = Math.max(
    stepOf(Math.abs(to - from) || 1, count > 0 ? count : 5),
    counted ? 1 : 0
  )
  const scale = {
    max: round && max === undefined ? stepsTo(Math.ceil(to / step), step) : to,
    min:
      round && min === undefined
        ? stepsTo(Math.floor(from / step), step)
        : from,
  }

  if (typeof ticks !== 'number') {
    const inside = ticks
      .map(Number)
      .filter((tick) => tick >= scale.min && tick <= scale.max)

    return { ...scale, ticks: inside }
  }
  if (count <= 0) {
    return { ...scale, ticks: [] }
  }

  return {
    ...scale,
    ticks: dates
      ? datesOf(from, to, count, utc)
      : numbersOf(scale.min, scale.max, step),
  }
}

/** What is written for each of some values, unless the app says otherwise. */
export function textsOf(
  values: readonly (ChartValue | null)[],
  format?: (value: never) => string,
  given?: boolean
) {
  const dates = values.filter((value) => value instanceof Date).map(Number)
  const utc = given ?? inUtc(dates)
  const isos = dates.map((date) => isoOf(date, utc))
  // As much of a date as sets them apart, and that in no language.
  const [, from, to] =
    ENDS.find(([end]) => isos.every((iso) => iso.endsWith(end))) ?? ENDS[4]

  return values.map((value) => {
    if (value === null) {
      return ''
    }
    if (format) {
      return String(format(value as never))
    }
    if (!(value instanceof Date)) {
      return String(value)
    }

    const iso = isoOf(value.getTime(), utc)

    // Among times of the day, midnight is the day that starts there.
    return from > 5 && iso.endsWith(DAY_END)
      ? iso.slice(5, 10)
      : iso.slice(from, to)
  })
}

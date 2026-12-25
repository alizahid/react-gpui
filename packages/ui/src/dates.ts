// Dates without a time. Each is how many days it is from the first of 1970, so that a sum is of
// whole days, and no zone and no summer time is ever in one.

import { call } from '@react-gpui/core/host'

const LENGTH = 86_400_000

/** A date by its year, its month from 0 and its day. Past the end of either is into the next. */
export const dayOf = (year: number, month: number, date: number) =>
  new Date(0).setUTCFullYear(year, month, date) / LENGTH

export function partsOf(day: number) {
  const at = new Date(day * LENGTH)

  return {
    date: at.getUTCDate(),
    month: at.getUTCMonth(),
    weekday: at.getUTCDay(),
    year: at.getUTCFullYear(),
  }
}

/** The first and the last that can be written with four digits for the year. */
export const FIRST = dayOf(1, 0, 1)
export const LAST = dayOf(9999, 11, 31)

const WRITTEN = /^(?<year>\d{4})-(?<month>\d\d)-(?<date>\d\d)$/u

export function write(day: number) {
  const { date, month, year } = partsOf(day)

  return [
    String(year).padStart(4, '0'),
    String(month + 1).padStart(2, '0'),
    String(date).padStart(2, '0'),
  ].join('-')
}

/** A date written as `2026-12-26`, or nothing for what is not one. */
export function read(written: string | null | undefined) {
  const { date, month, year } = WRITTEN.exec(written ?? '')?.groups ?? {}
  const day = dayOf(Number(year), Number(month) - 1, Number(date))

  // The 30th of February comes out as a day in March.
  return day >= FIRST && write(day) === written ? day : undefined
}

/** The first day of the month a day is in, or of the one this many months on. */
export function monthOf(day: number, by = 0) {
  const { month, year } = partsOf(day)

  return dayOf(year, month + by, 1)
}

/** The same day this many months on, or the last there is in a month that is shorter. */
export const addMonths = (day: number, by: number) =>
  Math.min(monthOf(day, by) + partsOf(day).date, monthOf(day, by + 1)) - 1

/** The day it is where the device is. */
export function today() {
  const now = new Date()

  return dayOf(now.getFullYear(), now.getMonth(), now.getDate())
}

// CLDR's, for the regions where a week does not start on Monday. The check holds it to ICU's.
const SUNDAY =
  'AG AS BD BR BS BT BW BZ CA CN CO DM DO ET GT GU HK HN ID IL IN IS JM JO JP KE KH KR LA MH MM MO MT MX MZ NI NP PA PE PH PK PR PT PY SA SG SV TH TT TW UM US VE VI WS YE ZA ZW'
const FRIDAY = 'MV'
const SATURDAY = 'AF BH DJ EG IQ IR KW LY OM QA SD SY'
const REGION = /-(?<region>[A-Z]{2})\b/u

/** The day a week starts on in a locale's region, from 0 for Sunday. */
export function firstDayOf(locale: string) {
  const region = REGION.exec(locale)?.groups?.region
  const starts = [SUNDAY, '', '', '', '', FRIDAY, SATURDAY]
  const day = starts.findIndex((all) => region && all.includes(region))

  return day < 0 ? 1 : day
}

/** How the parts of a date are written, each given a day it is so on. */
export interface Words {
  date: (day: number) => string
  /** The day of the month alone, in the digits of the language. */
  digits: (day: number) => string
  firstDayOfWeek: number
  heading: (day: number) => string
  month: (day: number) => string
  /** A date in little room: `Dec 26, 2026`. */
  shortDate: (day: number) => string
  shortMonth: (day: number) => string
  shortWeekday: (day: number) => string
  tinyWeekday: (day: number) => string
  weekday: (day: number) => string
  year: (day: number) => string
}

const MONTHS =
  'January February March April May June July August September October November December'.split(
    ' '
  )
const WEEKDAYS =
  'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ')

function english(): Omit<Words, 'firstDayOfWeek'> {
  const month = (day: number) => MONTHS[partsOf(day).month]
  const shortMonth = (day: number) => month(day).slice(0, 3)
  const weekday = (day: number) => WEEKDAYS[partsOf(day).weekday]
  const year = (day: number) => String(partsOf(day).year)

  return {
    date: (day) =>
      `${weekday(day)}, ${month(day)} ${partsOf(day).date}, ${year(day)}`,
    digits: (day) => String(partsOf(day).date),
    heading: (day) => `${month(day)} ${year(day)}`,
    month,
    shortDate: (day) => `${shortMonth(day)} ${partsOf(day).date}, ${year(day)}`,
    shortMonth,
    shortWeekday: (day) => weekday(day).slice(0, 3),
    tinyWeekday: (day) => weekday(day).slice(0, 1),
    weekday,
    year,
  }
}

function formatted(): Omit<Words, 'firstDayOfWeek'> {
  // The calendar drawn is this one, whichever the language is used with.
  const made = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(undefined, {
      calendar: 'gregory',
      timeZone: 'UTC',
      ...options,
    })
  const by = (options: Intl.DateTimeFormatOptions) => {
    const format = made(options)

    return (day: number) => format.format(day * LENGTH)
  }
  const date = made({ day: 'numeric' })

  return {
    date: by({
      day: 'numeric',
      month: 'long',
      weekday: 'long',
      year: 'numeric',
    }),
    // Without what goes with them, as in the `26日` of Japanese.
    digits: (day) =>
      date.formatToParts(day * LENGTH).find(({ type }) => type === 'day')
        ?.value ?? '',
    heading: by({ month: 'long', year: 'numeric' }),
    month: by({ month: 'long' }),
    shortDate: by({ day: 'numeric', month: 'short', year: 'numeric' }),
    shortMonth: by({ month: 'short' }),
    shortWeekday: by({ weekday: 'short' }),
    tinyWeekday: by({ weekday: 'narrow' }),
    weekday: by({ weekday: 'long' }),
    year: by({ year: 'numeric' }),
  }
}

export function makeWords(): Words {
  // The host's word, as a polyfill for `Intl` says `en` of every device that it has no data for.
  const { locale } = call<{ locale?: string | null }>('runtime')
  const firstDayOfWeek = firstDayOf(locale || 'en-US')

  try {
    return { ...formatted(), firstDayOfWeek }
  } catch {
    // Core's `Intl` formats nothing until an app adds a polyfill.
    return { ...english(), firstDayOfWeek }
  }
}

let kept: Words | undefined

/** The words of the app's language. They are made once: a formatter takes a while to make. */
export function words() {
  kept ??= makeWords()

  return kept
}

// The sums of days and their names, what a calendar draws, and where its keys go.

import assert from 'node:assert/strict'
import { deviceIntl } from '../../core/src/intl'
import type { CalendarValue } from '../src/calendar'
import {
  addMonths,
  FIRST,
  firstDayOf,
  LAST,
  makeWords,
  monthOf,
  partsOf,
  read,
  write,
} from '../src/dates'
import {
  dispatch,
  find,
  heard,
  nodes,
  props,
  render,
  send,
  settle,
  tell,
  ui,
  useState,
} from './host'

// What the keyboard was sent to, and what the device is set to.
const wanted: number[] = []
let device: string | undefined
const host = (globalThis as Record<string, unknown>).__host as (
  op: string,
  payload?: string
) => unknown

;(globalThis as Record<string, unknown>).__host = (
  op: string,
  payload?: string
) => {
  if (op === 'focus' && payload) {
    wanted.push(JSON.parse(payload).id)
  }

  return op === 'runtime'
    ? JSON.stringify({ locale: device })
    : host(op, payload)
}

const WEEKDAY = /^\w+, /u

const day = (written: string) => read(written) as number
const months = (written: string, by: number) =>
  write(addMonths(day(written), by))

// Every day there is, once, in zones that change their clocks at midnight or have left out a day.
for (const zone of ['UTC', 'America/Sao_Paulo', 'Pacific/Apia']) {
  process.env.TZ = zone

  let [year, month, date, weekday] = [1, 1, 1, 1]

  for (let at = FIRST; at <= LAST; at += zone === 'UTC' ? 1 : 997) {
    if (zone === 'UTC') {
      const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
      const long = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

      assert.deepEqual(partsOf(at), { date, month: month - 1, weekday, year })
      weekday = (weekday + 1) % 7
      date += 1

      if (date > long[month - 1]) {
        date = 1
        month += 1
      }
      if (month > 12) {
        month = 1
        year += 1
      }
    }

    assert.equal(read(write(at)), at)
  }
}

assert.deepEqual([write(FIRST), write(LAST)], ['0001-01-01', '9999-12-31'])

for (const wrong of [
  '2026-02-29',
  '1900-02-29',
  '2026-13-01',
  '2026-00-10',
  '2026-04-31',
  '0000-12-31',
  '10000-01-01',
  '2026-1-1',
  '2026-12-26T00:00',
  '',
  null,
  undefined,
]) {
  assert.equal(read(wrong), undefined, String(wrong))
}

assert.equal(months('2024-01-31', 1), '2024-02-29')
assert.equal(months('2026-01-31', 1), '2026-02-28')
assert.equal(months('2024-02-29', 12), '2025-02-28')
assert.equal(months('2026-12-26', 1), '2027-01-26')
assert.equal(months('2026-01-26', -1), '2025-12-26')
assert.equal(months('0099-12-31', 2), '0100-02-28')

// Where weeks start, as ICU has it for every region that is not a former name of another.
for (const a of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
  for (const b of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const locale = new Intl.Locale(`und-${a}${b}`) as Intl.Locale & {
      getWeekInfo: () => { firstDay: number }
    }

    if (locale.maximize().region === a + b) {
      assert.equal(
        firstDayOf(`und-${a}${b}`),
        locale.getWeekInfo().firstDay % 7,
        a + b
      )
    }
  }
}

assert.deepEqual(
  ['zh-Hant-TW', 'ar-EG-u-nu-latn', 'eo'].map(firstDayOf),
  [0, 6, 1]
)

// What the names are with a polyfill, and in an app with none, where they are English.
const own = globalThis.Intl

function speak(locale: string, formats: boolean, on = locale) {
  device = on
  globalThis.Intl = (
    formats
      ? {
          DateTimeFormat: function format(_: unknown, options: object) {
            return new own.DateTimeFormat(locale, options)
          },
        }
      : deviceIntl({ locale })
  ) as typeof Intl

  const words = makeWords()

  globalThis.Intl = own

  return words
}

const said = (locale: string, formats = true) =>
  Object.values(speak(locale, formats)).map((word) =>
    typeof word === 'function' ? word(day('2026-08-01')) : word
  )

assert.deepEqual(said('de-DE'), [
  'Samstag, 1. August 2026',
  '1',
  'August 2026',
  'August',
  '1. Aug. 2026',
  'Aug',
  'Sa',
  'S',
  'Samstag',
  '2026',
  1,
])
assert.equal(speak('ja-JP', true).digits(day('2026-12-26')), '26')
assert.equal(
  speak('th-TH', true).year(day('2026-12-26')).includes('2569'),
  false
)
// A device in Germany, and a language whose region is not told.
assert.equal(said('de-DE', false).at(-1), 1)
assert.equal(said('de-DE', false)[0], 'Saturday, August 1, 2026')
assert.equal(said('fr', false).at(-1), 1)
// A polyfill with the data of English alone, on a device in Egypt.
assert.equal(speak('en', true, 'ar-EG').firstDayOfWeek, 6)

for (let at = day('2024-01-01'); at < day('2025-01-01'); at += 1) {
  const [ours, theirs] = [speak('en-US', false), speak('en-US', true)]

  for (const [name, word] of Object.entries(ours)) {
    const other = theirs[name as keyof typeof theirs]

    assert.equal(
      typeof word === 'function' ? word(at) : word,
      typeof other === 'function' ? other(at) : other,
      name
    )
  }

  at += 8
}

// --- What is drawn ---

/** What each cell under a node is called, drawn as: a row of them for each row. */
const under = (label: string) => {
  const kids = (id: number): number[] => nodes.get(id)?.children ?? []
  const cells = (id: number): number[] =>
    nodes.get(id)?.kind === 'ui.button' ||
    nodes.get(id)?.props.role === 'ColumnHeader'
      ? [id]
      : kids(id).flatMap(cells)

  return kids(find(label)?.id as number).map((row) =>
    cells(row).map((cell) => nodes.get(cell)?.props ?? {})
  )
}

const flat = (label: string) => under(label).flat()
const short = (label: unknown) => String(label).replace(WEEKDAY, '')
/** The days for which this is so, `December 26, 2026`. */
const which = (label: string, prop: string) =>
  flat(label)
    .filter((cell) => cell[prop])
    .map((cell) => short(cell['aria-label']))
const stops = (label: string) =>
  flat(label)
    .filter((cell) => cell.tabIndex === 0)
    .map((cell) => short(cell['aria-label']))

let set: (given: { month?: string; value?: CalendarValue | null }) => void =
  () => undefined

function Given() {
  const [given, setGiven] = useState<{
    month?: string
    value?: CalendarValue<false> | null
  }>({ month: '2026-12', value: '2026-12-26' })
  set = setGiven as typeof set

  return (
    <ui.Calendar.Root {...given} onChange={tell} onMonthChange={tell}>
      <ui.Calendar.Days aria-label="given" />
    </ui.Calendar.Root>
  )
}

const refs: unknown[] = []
const hear = (handle: unknown) => {
  refs.push(handle)
}
let hold: (value: CalendarValue<true>) => void = () => undefined

function Held() {
  const [value, setValue] = useState<CalendarValue<true>>([
    '2026-12-01',
    '2026-12-03',
  ])
  hold = setValue

  return (
    <ui.Calendar.Root range value={value}>
      <ui.Calendar.Days aria-label="held" />
    </ui.Calendar.Root>
  )
}

render(
  <>
    {[0, 1, 2, 3, 4, 5, 6].map((first) => (
      <ui.Calendar.Root
        defaultMonth="2026-02"
        firstDayOfWeek={first}
        isDisabled={() => true}
        key={first}
      >
        <ui.Calendar.Days aria-label={`first ${first}`} />
      </ui.Calendar.Root>
    ))}
    <ui.Calendar.Root
      defaultValue="2024-02-29"
      firstDayOfWeek={1}
      isDisabled={(date) => date === '2024-03-01'}
      max="2025-06-10"
      min="2023-11-20"
      onChange={tell}
      onMonthChange={tell}
    >
      <ui.Calendar.Previous aria-label="one back" />
      <ui.Calendar.Next aria-label="one on" />
      <ui.Calendar.Heading aria-label="one heading" />
      <ui.Calendar.ViewTrigger aria-label="one months" view="months" />
      <ui.Calendar.ViewTrigger aria-label="one years" view="years" />
      <ui.Calendar.Days aria-label="one" />
      <ui.Calendar.Months aria-label="months" />
      <ui.Calendar.Years aria-label="years" />
    </ui.Calendar.Root>
    <ui.Calendar.Root
      defaultMonth="2026-11"
      firstDayOfWeek={0}
      months={2}
      onChange={tell}
      range
    >
      <ui.Calendar.Next aria-label="two on" />
      {[0, 1].map((index) => (
        <ui.Calendar.Days aria-label={`two ${index}`} index={index} key={index}>
          <ui.Calendar.Week>
            {(info) => (
              <ui.Calendar.Day
                ref={null}
                style={{
                  borderWidth: Number(info.start) + 2 * Number(info.end),
                }}
              />
            )}
          </ui.Calendar.Week>
        </ui.Calendar.Days>
      ))}
    </ui.Calendar.Root>
    <ui.Calendar.Root defaultMonth="0001-01" firstDayOfWeek={1}>
      <ui.Calendar.Previous aria-label="early back" />
      <ui.Calendar.Days aria-label="early" />
      <ui.Calendar.ViewTrigger aria-label="early years" view="years" />
      <ui.Calendar.Years aria-label="first years" />
    </ui.Calendar.Root>
    <ui.Calendar.Root autoFocus defaultMonth="9999-12" firstDayOfWeek={1}>
      <ui.Calendar.Next aria-label="late on" />
      <ui.Calendar.Days aria-label="late" />
      <ui.Calendar.ViewTrigger aria-label="late years" view="years" />
      <ui.Calendar.Years />
      <ui.Calendar.ViewTrigger aria-label="late months" view="months" />
      <ui.Calendar.Months />
    </ui.Calendar.Root>
    <ui.Calendar.Root defaultValue="2026-12-26" disabled>
      <ui.Calendar.Next aria-label="off on" />
      <ui.Calendar.Days aria-label="off" />
    </ui.Calendar.Root>
    <ui.Calendar.Root
      defaultValue="2026-01-30"
      firstDayOfWeek={0}
      isDisabled={(date) =>
        new Date(date).getUTCDay() % 6 === 0 || date.startsWith('2026-04')
      }
    >
      <ui.Calendar.Days aria-label="work">
        <ui.Calendar.Week>
          {({ date }) => (
            <ui.Calendar.Day ref={date === '2026-01-01' ? hear : null} />
          )}
        </ui.Calendar.Week>
      </ui.Calendar.Days>
    </ui.Calendar.Root>
    <Given />
    <Held />
  </>
)
await settle()

const press = async (label: string, name: string) => {
  const cell = flat(label).find((one) => short(one['aria-label']) === name)

  assert.ok(cell, `no ${name} in ${label}`)

  // By what it is called in full, which more than one calendar can have.
  for (const [id, node] of nodes) {
    if (node.props === cell) {
      dispatch('event', { id, type: 'click' })
    }
  }

  await settle()
}
/** Has the day that the keyboard is on lose it. */
const blur = async () => {
  dispatch('event', { id: wanted.at(-1), type: 'blur' })
  await settle()
}
const key = (label: string, name: string, shift = false) =>
  send(label, 'key', { key: name, shift })
/** The name of what the keyboard was sent to last. */
const at = () => {
  const { props: cell } = nodes.get(wanted.at(-1) as number) ?? {}

  return short(cell?.['aria-label'])
}

assert.deepEqual([wanted.length, at()], [1, 'December 1, 9999'])

// Each day a week can start on. February of 2026 has 28 days and starts on a Sunday.
for (const first of [0, 1, 2, 3, 4, 5, 6]) {
  const [names, ...weeks] = under(`first ${first}`)
  const all = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(
    ' '
  )

  assert.deepEqual(
    names.map((name) => name['aria-label']),
    [...all.slice(first), ...all.slice(0, first)]
  )
  assert.equal(weeks.length, first ? 5 : 4)

  for (const week of weeks) {
    assert.deepEqual(
      week.map((one) => String(one['aria-label']).split(',')[0]),
      names.map((name) => name['aria-label'])
    )
  }

  // None can be chosen, so Tab comes to none.
  assert.deepEqual(stops(`first ${first}`), [])
}

// A leap day, and what is said of each day.
assert.equal(under('one').length, 6)
assert.deepEqual(which('one', 'selected'), ['February 29, 2024'])
assert.deepEqual(which('one', 'aria-toggled'), ['February 29, 2024'])
assert.deepEqual(which('one', 'disabled'), ['March 1, 2024'])
assert.deepEqual(which('one', 'outside'), [
  'January 29, 2024',
  'January 30, 2024',
  'January 31, 2024',
  'March 1, 2024',
  'March 2, 2024',
  'March 3, 2024',
])
assert.deepEqual(stops('one'), ['February 29, 2024'])

// Each key, and what a day that is off is to it.
for (const [name, shift, to] of [
  ['left', false, 'February 28, 2024'],
  ['up', false, 'February 21, 2024'],
  ['home', false, 'February 19, 2024'],
  ['end', false, 'February 25, 2024'],
  ['right', false, 'February 26, 2024'],
  ['down', false, 'March 4, 2024'],
  ['left', false, 'March 3, 2024'],
  ['left', false, 'March 2, 2024'],
  ['left', false, 'February 29, 2024'],
  ['right', false, 'March 2, 2024'],
  ['pagedown', false, 'April 2, 2024'],
  ['pageup', false, 'March 2, 2024'],
  ['pageup', true, 'November 20, 2023'],
  ['left', false, 'November 20, 2023'],
  ['up', false, 'November 20, 2023'],
  ['pagedown', true, 'November 20, 2024'],
  ['pagedown', true, 'June 10, 2025'],
  ['down', false, 'June 10, 2025'],
] as const) {
  // biome-ignore lint/performance/noAwaitInLoops: each key goes on from the one before
  await key('one', name, shift)
  assert.deepEqual([at(), ...stops('one')], [to, to], name)
}

assert.equal(props('one on')?.disabled, true)
assert.deepEqual(
  heard().map((event) => (event as { month: string }).month),
  [
    '2024-03',
    '2024-02',
    '2024-03',
    '2024-04',
    '2024-03',
    '2023-11',
    '2024-11',
    '2025-06',
  ]
)

// A press chooses, and one on a day of the month before goes there.
await press('one', 'June 3, 2025')
assert.deepEqual(heard(), [{ type: 'change', value: '2025-06-03' }])
await press('one', 'May 30, 2025')
assert.deepEqual(heard(), [
  { month: '2025-05', type: 'monthChange' },
  { type: 'change', value: '2025-05-30' },
])
assert.deepEqual(which('one', 'selected'), ['May 30, 2025'])
assert.equal(at(), 'May 30, 2025')

// The months of a year, and the years.
await send('one months', 'change', { open: true })
assert.equal(find('one'), undefined)
assert.equal(props('one months')?.open, true)
assert.deepEqual(which('months', 'selected'), ['May'])
assert.deepEqual(which('months', 'disabled'), [
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
])
assert.equal(props('one on')?.disabled, true)

for (const [name, to] of [
  ['down', 'June'],
  ['home', 'January'],
  ['end', 'June'],
  ['up', 'March'],
  ['left', 'February'],
  ['pageup', 'February'],
  ['up', 'November'],
  ['pageup', 'November'],
] as const) {
  // biome-ignore lint/performance/noAwaitInLoops: each key goes on from the one before
  await key('months', name)
  assert.deepEqual([at(), ...stops('months')], [to, to], name)
}

// None of it is the month shown until one is chosen.
assert.deepEqual(heard(), [])
assert.deepEqual(which('months', 'selected'), [])
await send('one on', 'click')
await press('months', 'August')
assert.deepEqual(heard(), [{ month: '2024-08', type: 'monthChange' }])
assert.equal(at(), 'August 1, 2024')

await send('one years', 'change', { open: true })
assert.deepEqual(
  flat('years').map((year) => year['aria-label']),
  Array.from({ length: 20 }, (_, nth) => String(2021 + nth))
)
assert.deepEqual(stops('years'), ['2024'])
await key('years', 'end')
assert.equal(at(), '2025')
await press('years', '2025')
// August of 2025 is past the last there is.
assert.deepEqual(heard(), [{ month: '2025-06', type: 'monthChange' }])
await send('one back', 'click')
assert.deepEqual(heard(), [{ month: '2025-05', type: 'monthChange' }])

// A range is told of once it has both ends, and can be of days in two months.
await press('two 0', 'November 20, 2026')
assert.deepEqual(heard(), [])
assert.deepEqual(which('two 0', 'selected'), ['November 20, 2026'])
assert.deepEqual(which('two 0', 'inRange'), [])
await press('two 0', 'November 27, 2026')
assert.deepEqual(heard(), [
  { type: 'change', value: ['2026-11-20', '2026-11-27'] },
])
assert.equal(which('two 0', 'inRange').length, 8)
assert.equal(which('two 0', 'aria-toggled').length, 8)

const widths = flat('two 0')
  .filter((cell) => cell.selected)
  .map((cell) => JSON.stringify(cell.style))

assert.ok(widths[0].includes('1') && widths[1].includes('2'), String(widths))

// Another starts it over, and so does one before the start.
await press('two 1', 'December 10, 2026')
await press('two 1', 'December 8, 2026')
assert.deepEqual(heard(), [])
await press('two 1', 'December 8, 2026')
assert.deepEqual(heard(), [
  { type: 'change', value: ['2026-12-08', '2026-12-08'] },
])
// Tab has one stop in both, and moving in them moves neither.
assert.deepEqual([...stops('two 0'), ...stops('two 1')], ['December 8, 2026'])
await key('two 1', 'pageup')
assert.deepEqual([...stops('two 0'), ...stops('two 1')], ['November 8, 2026'])
await key('two 0', 'pageup')
assert.deepEqual([...stops('two 0'), ...stops('two 1')], ['October 8, 2026'])
assert.equal(which('two 0', 'outside').length, 4)

// A day that is drawn in both months, and an end that its start is not in sight of.
await key('two 0', 'pagedown')
await key('two 0', 'pagedown')
await press('two 1', 'December 1, 2026')
assert.ok(
  flat('two 0').some((cell) =>
    String(cell['aria-label']).endsWith('December 1, 2026')
  )
)
assert.deepEqual([...stops('two 0'), ...stops('two 1')], ['December 1, 2026'])
await send('two on', 'click')
await send('two on', 'click')
await press('two 1', 'February 5, 2027')
assert.deepEqual(heard(), [
  { type: 'change', value: ['2026-12-01', '2027-02-05'] },
])
assert.ok(which('two 1', 'selected').includes('February 5, 2027'))
assert.equal(short(flat('two 0')[17]['aria-label']), 'January 13, 2027')

// A start with no end is let go once the app has another range.
await press('held', 'December 20, 2026')
assert.deepEqual(which('held', 'selected'), ['December 20, 2026'])
hold(['2026-12-05', '2026-12-06'])
await settle()
assert.deepEqual(which('held', 'selected'), [
  'December 5, 2026',
  'December 6, 2026',
])
await press('held', 'December 20, 2026')
assert.deepEqual(which('held', 'selected'), ['December 20, 2026'])

// A ref hears of a day once, and not each time that the calendar is drawn.
await key('work', 'left')
await key('work', 'right')
assert.equal(refs.length, 1)

// Weekends are off, and so is all of April. A month whose same day is off is not passed over.
for (const [name, to] of [
  ['pagedown', 'February 27, 2026'],
  ['pagedown', 'March 27, 2026'],
  ['pagedown', 'May 1, 2026'],
  ['pageup', 'March 31, 2026'],
] as const) {
  // biome-ignore lint/performance/noAwaitInLoops: each key goes on from the one before
  await key('work', name)
  assert.deepEqual(stops('work'), [to])
}

// The first year and the last.
assert.equal(props('early back')?.disabled, true)
assert.deepEqual(stops('early'), ['January 1, 1'])
await key('early', 'up')
await key('early', 'pageup', true)
assert.deepEqual(stops('early'), ['January 1, 1'])
await send('early years', 'change', { open: true })
assert.equal(flat('first years')[0]['aria-label'], '1')
assert.equal(props('early back')?.disabled, true)
assert.equal(props('late on')?.disabled, true)
assert.equal(which('late', 'outside').length, 4)
await key('late', 'pagedown')
assert.equal(at(), 'December 31, 9999')
await key('late', 'right')
assert.equal(at(), 'December 31, 9999')
await send('late years', 'change', { open: true })
// Each list is called what is in it, unless the app calls it something else.
assert.equal(flat('9981 – 9999').length, 19)
await send('late months', 'change', { open: true })
assert.equal(flat('9999').length, 12)

assert.equal(props('off on')?.disabled, true)
assert.equal(
  flat('off').some((cell) => 'tabIndex' in cell && !cell.disabled),
  false
)

// The app has the month and the date, and what it does not store changes nothing.
await key('given', 'pagedown')
assert.deepEqual(heard(), [{ month: '2027-01', type: 'monthChange' }])
assert.deepEqual(stops('given'), ['December 26, 2026'])
await key('given', 'left')
assert.deepEqual(stops('given'), ['December 25, 2026'])
await key('given', 'pagedown')
assert.deepEqual(stops('given'), ['December 25, 2026'])
assert.equal(heard().length, 1)
await press('given', 'December 3, 2026')
assert.deepEqual(heard(), [{ type: 'change', value: '2026-12-03' }])
assert.deepEqual(which('given', 'selected'), ['December 26, 2026'])

// Once the app stores it, the keyboard is on the day it was sent to, and not on the one that is
// drawn where it was.
await key('given', 'pagedown')
set({ month: '2027-01', value: '2026-12-26' })
await settle()
assert.deepEqual(
  [at(), ...stops('given')],
  new Array(2).fill('January 3, 2027')
)
set({ month: '2027-03', value: '2027-03-10' })
await settle()
assert.deepEqual([at(), ...stops('given')], new Array(2).fill('March 10, 2027'))
// While it is somewhere else, it is left there.
const sent = wanted.length
await blur()
set({ month: '2027-04', value: '2027-04-10' })
await settle()
assert.equal(wanted.length, sent)
heard()

// Without a month of its own, it goes to that of a value that it is given.
set({ value: '2026-12-26' })
await settle()
set({ value: '2030-05-05' })
await settle()
assert.deepEqual(which('given', 'selected'), ['May 5, 2030'])
set({ value: null })
await settle()
assert.deepEqual(which('given', 'selected'), [])
assert.ok(
  flat('given').some((cell) => cell['aria-label'] === 'Sunday, May 5, 2030')
)
assert.deepEqual(heard(), [])
assert.equal(monthOf(day('2030-05-05')), day('2030-05-01'))

// So does one that was pressed, was not stored then, and is a while later.
await press('given', 'May 7, 2030')
await key('given', 'pagedown')
set({ value: '2030-05-07' })
await settle()
assert.deepEqual(which('given', 'selected'), ['May 7, 2030'])
assert.equal(heard().length, 2)

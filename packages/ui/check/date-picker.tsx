// What a date picker shows of what is chosen, what each choice comes to, and what closes it.

import assert from 'node:assert/strict'
import type { DatePickerRootProps } from '../src/index'
import {
  find,
  heard,
  props,
  render,
  send,
  settle,
  tell,
  text,
  ui,
  useState,
} from './host'

const change = (value: unknown) => ({ type: 'change', value })
const opened = (open: boolean) => ({ open, type: 'openChange' })

function Days<Range extends boolean = false>({
  name,
  write,
  ...picker
}: DatePickerRootProps<Range> & {
  name: string
  write?: (start: string, end: string) => string
}) {
  return (
    <ui.DatePicker.Root {...picker} onChange={tell} onOpenChange={tell}>
      <ui.DatePicker.Trigger aria-label={name}>
        <ui.DatePicker.Value aria-label={`${name} value`} placeholder="Pick">
          {write}
        </ui.DatePicker.Value>
      </ui.DatePicker.Trigger>
      <ui.DatePicker.Popup aria-label={`${name} popup`} side="right">
        <ui.Calendar.Days>
          <ui.Calendar.Week>
            {({ date }) => <ui.Calendar.Day aria-label={`${name} ${date}`} />}
          </ui.Calendar.Week>
        </ui.Calendar.Days>
      </ui.DatePicker.Popup>
    </ui.DatePicker.Root>
  )
}

let turnOff: (off: boolean) => void = () => undefined

/** One that the app can turn off, with a value it never changes. */
function Held() {
  const [off, setOff] = useState(false)
  turnOff = setOff

  return (
    <Days
      defaultMonth="2026-01"
      disabled={off}
      invalid
      name="held"
      value="2026-12-24"
    />
  )
}

render(
  <>
    <Days
      defaultMonth="2026-12"
      isDisabled={(date) => date === '2026-12-25'}
      min="2026-12-10"
      name="one"
    />
    <Days defaultValue={['2026-12-30', '2027-01-02']} name="two" range />
    <Days
      defaultValue={['2026-12-01', '2026-12-01']}
      name="own"
      range
      write={(start, end) => `${start} to ${end}`}
    />
    <Days defaultValue="soon" name="wrong" />
    <Held />
  </>
)
await settle()

// Nothing is chosen, so there is no value, and nothing to clear.
assert.equal(text('one value'), 'Pick')
assert.deepEqual(props('one value')?.style, [{ d: { opacity: 0.5 } }])
assert.equal(props('one')?.role, 'ComboBox')
assert.equal(props('one')?.['aria-value'], undefined)
assert.equal(props('one')?.clears, false)
assert.equal(find('one popup'), undefined)

// It opens at the trigger, with the calendar as the picker says it is, and nothing between them.
await send('one', 'change', { open: true })
assert.deepEqual(heard(), [opened(true)])
assert.equal(props('one popup')?.anchor, props('one')?.anchor)
assert.equal(props('one popup')?.role, 'Dialog')
assert.equal(props('one popup')?.side, 'right')
assert.equal(props('one popup')?.takesKeyboard, true)
assert.equal(props('one 2026-12-09')?.disabled, true)
assert.equal(props('one 2026-12-25')?.disabled, true)
assert.equal(props('one 2026-12-24')?.disabled, false)

// A date closes it, is told once, and is the value of the trigger in full.
await send('one 2026-12-24', 'click')
assert.deepEqual(heard(), [change('2026-12-24'), opened(false)])
assert.equal(find('one popup'), undefined)
assert.equal(text('one value'), 'Dec 24, 2026')
assert.equal(props('one')?.['aria-value'], 'Thursday, December 24, 2026')
assert.equal(props('one')?.clears, true)

// The same date again closes it too.
await send('one', 'change', { open: true })
assert.equal(props('one 2026-12-24')?.selected, true)
await send('one 2026-12-24', 'click')
assert.equal(find('one popup'), undefined)
heard()

await send('one', 'clear')
assert.deepEqual(heard(), [change(null)])
assert.equal(props('one')?.['aria-value'], undefined)
assert.equal(props('one')?.clears, false)

// A range is written by both its ends, and stays open until there are two.
assert.equal(text('two value'), 'Dec 30, 2026 – Jan 2, 2027')
await send('two', 'change', { open: true })
await send('two 2026-12-10', 'click')
assert.deepEqual(heard(), [opened(true)])
assert.ok(find('two popup'))
await send('two 2026-12-12', 'click')
assert.deepEqual(heard(), [change(['2026-12-10', '2026-12-12']), opened(false)])
assert.equal(text('two value'), 'Dec 10, 2026 – Dec 12, 2026')

// The start of one that was closed then is let go.
await send('two', 'change', { open: true })
await send('two 2026-12-20', 'click')
await send('two popup', 'change', { open: false })
await send('two', 'change', { open: true })
assert.equal(props('two 2026-12-20')?.selected, false)
assert.equal(props('two 2026-12-10')?.selected, true)
await send('two popup', 'change', { open: false })
heard()

// A function writes it as it likes, and what is no date is nothing.
assert.equal(text('own value'), '2026-12-01 to 2026-12-01')
assert.equal(props('own')?.['aria-value'], 'Tuesday, December 1, 2026')
assert.equal(text('wrong value'), 'Pick')

// It opens at the month of what is chosen, whatever its first month was to be. The app has not
// stored this one, so it is not chosen, and it closes all the same.
await send('held', 'change', { open: true })
await send('held 2026-12-26', 'click')
assert.deepEqual(heard(), [opened(true), change('2026-12-26'), opened(false)])
assert.equal(text('held value'), 'Dec 24, 2026')

// One that is turned off has no calendar in front, nor when it is on again.
await send('held', 'change', { open: true })
turnOff(true)
await settle()
assert.equal(find('held popup'), undefined)
assert.equal(props('held')?.disabled, true)
assert.equal(props('held')?.invalid, true)
assert.equal(props('held')?.open, false)
turnOff(false)
await settle()
assert.equal(find('held popup'), undefined)
heard()

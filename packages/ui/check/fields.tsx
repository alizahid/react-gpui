// What a number, a code and a time are made of what is typed.

// biome-ignore-all lint/performance/noAwaitInLoops: each is done to what the one before left

import assert from 'node:assert/strict'
import { heard, props, render, send, settle, tell, ui, useState } from './host'

/** One whose app takes even numbers alone. */
function Even() {
  const [value, setValue] = useState<number | null>(2)

  return (
    <ui.NumberInput.Root
      onChange={(event) =>
        (event.value ?? 0) % 2 === 0 ? setValue(event.value) : undefined
      }
      value={value}
    >
      <ui.NumberInput.Field aria-label="even" />
    </ui.NumberInput.Root>
  )
}

render(
  <>
    <ui.NumberInput.Root
      aria-label="amount"
      defaultValue={5}
      max={10}
      min={1}
      onChange={tell}
      onSubmit={tell}
    >
      <ui.NumberInput.Decrement aria-label="less" />
      <ui.NumberInput.Field aria-label="number" />
      <ui.NumberInput.Increment aria-label="more" />
    </ui.NumberInput.Root>
    <ui.NumberInput.Root onChange={tell} step={0.1}>
      <ui.NumberInput.Field aria-label="part" />
    </ui.NumberInput.Root>
    <ui.NumberInput.Root disabled invalid>
      <ui.NumberInput.Field aria-label="off" />
      <ui.NumberInput.Increment aria-label="more of it" />
    </ui.NumberInput.Root>
    <Even />
  </>
)
await settle()

const type = (label: string, value: string) => send(label, 'change', { value })
const values = () => heard().map((event) => (event as { value: unknown }).value)

// What is typed is let be until the field is left.
assert.equal(props('number')?.value, '5')
await type('number', '50')
assert.deepEqual(heard(), [{ type: 'change', value: 50 }])
assert.equal(props('number')?.value, '50')
await send('number', 'blur')
assert.deepEqual(heard(), [{ type: 'change', value: 10 }])
assert.equal(props('number')?.value, '10')
assert.equal(props('more')?.disabled, true)
assert.equal(props('less')?.disabled, false)

// A number that has only been started is none, and one is written as it was typed.
for (const [text, value] of [
  ['', null],
  ['-', undefined],
  ['3.', 3],
  ['3.50', 3.5],
] as const) {
  await type('number', text)
  assert.deepEqual(values(), value === undefined ? [] : [value], text)
  assert.equal(props('number')?.value, text)
}

// What is no number changes nothing.
await type('number', '3.5x')
assert.equal(props('number')?.value, '3.50')
await send('number', 'submit', { value: '3.50' })
assert.deepEqual(heard(), [{ type: 'submit', value: 3.5 }])
assert.equal(props('number')?.value, '3.5')

await send('number', 'step', { by: 1 })
await send('less', 'step', {})
await send('number', 'step', { by: -10 })
assert.deepEqual(values(), [4.5, 3.5, 1])
assert.equal(props('less')?.disabled, true)

// With no digits a sum in binary has left, and from nothing where there is no number.
for (const _ of [1, 2, 3]) {
  await send('part', 'step', { by: 1 })
}
assert.deepEqual(values(), [0.1, 0.2, 0.3])
assert.equal(props('part')?.value, '0.3')
await type('part', '0.0000001')
await send('part', 'blur')
assert.equal(props('part')?.value, '0.0000001')

heard()

// A step up from over the most does not go down to it.
await type('number', '50')
await send('number', 'step', { by: 1 })
assert.equal(props('number')?.value, '50')
await send('number', 'step', { by: -1 })
assert.deepEqual(values(), [50, 10])

// The space around one that is pasted is left out.
await type('number', ' 7\n')
assert.equal(props('number')?.value, '7')
heard()

// The app has the number.
await type('even', '23')
assert.equal(props('even')?.value, '2')
await type('even', '24')
assert.equal(props('even')?.value, '24')
assert.deepEqual(
  [props('off')?.disabled, props('more of it')?.disabled],
  [true, true]
)
assert.equal(props('off')?.invalid, true)

heard()

/** One whose app has letters in capitals, and empties a code that is wrong. */
function Capitals() {
  const [value, setValue] = useState('')

  return (
    <ui.OtpInput.Root
      aria-label="capitals"
      characters="alphanumeric"
      invalid
      length={3}
      onChange={(event) => setValue(event.value.toUpperCase())}
      onComplete={(event) => setValue(event.value === 'abc' ? '' : 'YES')}
      value={value}
    >
      <ui.OtpInput.Cell aria-label="capital" index={0} />
    </ui.OtpInput.Root>
  )
}

render(
  <>
    <ui.OtpInput.Root
      aria-label="code"
      length={4}
      onChange={tell}
      onComplete={tell}
      secure
    >
      {[0, 1, 2, 3].map((index) => (
        <ui.OtpInput.Cell
          aria-label={`cell ${index}`}
          index={index}
          key={index}
        >
          {({ character }) => (
            <ui.Button aria-label={`in ${index}`} id={character} />
          )}
        </ui.OtpInput.Cell>
      ))}
    </ui.OtpInput.Root>
    <Capitals />
  </>
)
await settle()

const write = (label: string, text: string, pasted = false) =>
  send(label, 'write', { pasted, text })
const key = (name: string) => send('code', 'key', { key: name })
/** The code, with the cell that is next in brackets. */
const code = () =>
  [0, 1, 2, 3]
    .map((index) => {
      const typed = `${props('code')?.value}`[index] ?? '_'

      return props(`cell ${index}`)?.selected ? `[${typed}]` : typed
    })
    .join('')

// No cell is next until the keyboard is there.
assert.equal(code(), '____')
await send('code', 'focus')
assert.equal(code(), '[_]___')
await write('code', '1')
await write('code', '2')
assert.equal(code(), '12[_]_')
assert.deepEqual(values(), ['1', '12'])

// In the middle the next one takes the place of what is there.
await key('left')
await key('left')
assert.equal(code(), '[1]2__')
await write('code', '9')
assert.equal(code(), '9[2]__')
await key('delete')
assert.equal(code(), '9[_]__')
await key('backspace')
assert.equal(code(), '[_]___')
assert.deepEqual(values(), ['92', '9', ''])

// All of a code takes the place of what there was, and then it is complete, and full.
await write('code', '5')
heard()
await write('code', '12345', true)
assert.deepEqual(heard(), [
  { type: 'change', value: '1234' },
  { type: 'complete', value: '1234' },
])
assert.equal(code(), '1234')
await write('code', '6')
assert.deepEqual(heard(), [])
await send('cell 1', 'mouseDown', { x: 0, y: 0 })
assert.equal(code(), '1[2]34')
await key('backspace')
assert.equal(code(), '[1]34_')
await key('end')
await write('code', '78', true)
assert.deepEqual(values(), ['134', '1347', '1347'])
await send('code', 'blur')
assert.equal(code(), '1347')
// The character of a secure one is not given to what is in a cell.
assert.equal(props('in 0')?.id, '•')

// The app has it another way, and it is gone on with.
await send('capitals', 'focus')
await write('capitals', 'x')
await write('capitals', 'y')
assert.deepEqual([props('capitals')?.value, props('capitals')?.at], ['XY', 2])
await write('capitals', 'abc', true)
assert.deepEqual([props('capitals')?.value, props('capitals')?.at], ['', 0])
assert.equal(props('capital')?.selected, true)
assert.equal(props('capital')?.invalid, true)
heard()

let give: (value: string | null) => void = () => undefined

/** One whose app gives it a time from elsewhere. */
function Given() {
  const [value, setValue] = useState<string | null>('09:05')
  give = setValue

  return (
    <ui.TimeField.Root
      aria-label="given"
      hourCycle="h23"
      onChange={(event) => setValue(event.value)}
      value={value}
    >
      <ui.TimeField.Segment aria-label="given hour" part="hour" />
      <ui.TimeField.Segment aria-label="given minute" part="minute" />
    </ui.TimeField.Root>
  )
}

render(
  <>
    {(['h12', 'h23'] as const).map((hourCycle) => (
      <ui.TimeField.Root
        aria-label={hourCycle}
        defaultValue="09:05"
        hourCycle={hourCycle}
        key={hourCycle}
        onChange={tell}
        precision={hourCycle === 'h23' ? 'second' : 'minute'}
      >
        {(['hour', 'minute', 'second', 'period'] as const).map((part) => (
          <ui.TimeField.Segment
            aria-label={`${hourCycle} ${part}`}
            key={part}
            part={part}
          />
        ))}
      </ui.TimeField.Root>
    ))}
    <Given />
    <ui.TimeField.Root aria-label="fixed" value="25:00">
      <ui.TimeField.Segment aria-label="fixed hour" part="hour" />
      <ui.TimeField.Segment aria-label="fixed period" part="period" />
    </ui.TimeField.Root>
  </>
)
await settle()

const PARTS = ['hour', 'minute', 'second', 'period']
/** The keys a field is given, as the host tells of them, with the parts there are. */
const edit = async (label: string, ...keys: string[]) => {
  for (const name of keys) {
    const parts = PARTS.filter((part) => props(`${label} ${part}`))
    const next = parts[parts.indexOf(`${props(label)?.part}`) + 1] ?? null

    await send(label, 'edit', { key: name, next })
  }
}
const pick = (label: string, part: string) => send(label, 'select', { part })
const shown = (label: string) =>
  PARTS.map((part) => props(`${label} ${part}`))
    .filter((part) => part !== undefined)
    .map((part) =>
      part.selected
        ? `[${part['aria-value'] ?? '--'}]`
        : (part['aria-value'] ?? '--')
    )
    .join(' ')

// There are only the parts it has, and one is selected only while the keyboard is there.
assert.equal(shown('h12'), '09 05 AM')
assert.equal(shown('h23'), '09 05 00')
await send('h12', 'focus')
assert.equal(shown('h12'), '[09] 05 AM')

// A digit that can be the first of two waits for the other, and one that cannot goes on.
await edit('h12', '1')
assert.equal(shown('h12'), '[01] 05 AM')
await edit('h12', '2')
assert.equal(shown('h12'), '12 [05] AM')
await edit('h12', '7')
assert.equal(shown('h12'), '12 07 [AM]')
await edit('h12', 'p')
assert.equal(shown('h12'), '12 07 [PM]')
assert.deepEqual(values(), ['01:05', '00:05', '00:07', '12:07'])

// The hour is that of the day, and what is after the last is the first.
await pick('h12', 'hour')
await edit('h12', 'down')
assert.equal(shown('h12'), '[11] 07 AM')
await edit('h12', 'up', 'up')
assert.equal(shown('h12'), '[01] 07 PM')
await send('h12 minute', 'step', { by: -8 })
await send('h12 period', 'step', { by: 1 })
assert.equal(shown('h12'), '[01] 59 AM')
assert.deepEqual(values(), ['11:07', '12:07', '13:07', '13:59', '01:59'])

// The 0 of 09 is no hour yet, and two that make none are the start of another.
await edit('h12', '0')
assert.deepEqual(values(), [])
await edit('h12', '9')
assert.equal(shown('h12'), '09 [59] AM')
await send('h12 hour', 'mouseDown', { x: 0, y: 0 })
await edit('h12', '1', '5')
assert.equal(shown('h12'), '05 [59] AM')
assert.deepEqual(values(), ['09:59', '01:59', '05:59'])

// Without one of its parts it is no time, and it is one again with it.
await edit('h12', 'backspace')
assert.equal(shown('h12'), '05 [--] AM')
await edit('h12', 'backspace', 'down')
assert.equal(shown('h12'), '05 [59] AM')
assert.deepEqual(values(), [null, '05:59'])
await send('h12', 'blur')
assert.equal(shown('h12'), '05 59 AM')

await send('h23', 'focus')
await edit('h23', '2', '3', '5', '9', '0', '4')
assert.equal(shown('h23'), '23 59 [04]')
await pick('h23', 'hour')
await edit('h23', 'up')
assert.deepEqual(values().slice(-2), ['23:59:04', '00:59:04'])

// What was put in of a time is gone once the app has given it another.
await edit('given', 'backspace')
assert.equal(shown('given'), '-- 05')
give('10:00')
await settle()
give(null)
await settle()
assert.equal(shown('given'), '-- --')

// What is not a time shows none. The hours are as the system has them.
const { hour12 } = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
}).resolvedOptions()

assert.equal(shown('fixed'), hour12 ? '-- --' : '--')

// What a select and a combobox make of what Rust says is chosen, typed and typed ahead, and what
// their field and their trigger say.

import assert from 'node:assert/strict'
import {
  find,
  heard,
  props,
  render,
  send,
  settle,
  Text,
  tell,
  ui,
  useState,
} from './host'

const change = (value: unknown) => ({ type: 'change', value })
const turned = (open: boolean) => ({ open, type: 'openChange' })
const typed = (text: string) => ({ text, type: 'textChange' })
const choose = (list: string, text: string, value = text) =>
  send(list, 'choose', { text, value })

const cities = [
  ['ams', 'Amsterdam'],
  ['ber', 'Berlin'],
  ['brn', 'Bern'],
] as const

const Cities = ({ mark }: { mark: string }) =>
  cities.map(([value, name]) => (
    <ui.Select.Item aria-label={`${mark} ${value}`} key={value} value={value}>
      <Text>{name}</Text>
      <ui.Select.ItemIndicator aria-label={`${mark} ${value} mark`}>
        <Text>x</Text>
      </ui.Select.ItemIndicator>
    </ui.Select.Item>
  ))

let add: (city: string) => void = () => undefined

/** One of the app's own that stores all but Bern. */
function Stored() {
  const [value, setValue] = useState<string | null>('ber')

  return (
    <ui.Select.Root
      onChange={(event) => {
        tell(event, { openUrl: tell })

        if (event.value !== 'brn') {
          setValue(event.value)
        }
      }}
      value={value}
    >
      <ui.Select.Trigger aria-label="stored" />
      <ui.Select.Popup aria-label="stored list">
        {Cities({ mark: 'stored' })}
      </ui.Select.Popup>
    </ui.Select.Root>
  )
}

/** Chips of the app's, and a list it goes through itself. */
function Chips() {
  const [value, setValue] = useState(['brn'])
  const [found, setFound] = useState<string[]>([])
  add = (city) => setFound((all) => [...all, city])

  return (
    <ui.Combobox.Root
      aria-label="chips"
      filter={false}
      multiple
      onChange={(event) => setValue(event.value)}
      onTextChange={tell}
      value={value}
    >
      {value.map((city) => (
        <Text aria-label={`chip ${city}`} key={city}>
          {city}
        </Text>
      ))}
      <ui.Combobox.Input aria-label="chips field" />
      <ui.Combobox.Popup aria-label="chips list">
        {found.map((city) => (
          <ui.Combobox.Item key={city} value={city}>
            <Text>{city}</Text>
          </ui.Combobox.Item>
        ))}
      </ui.Combobox.Popup>
    </ui.Combobox.Root>
  )
}

/** Any text will do, and it is the app's. */
function Free() {
  const [text, setText] = useState('')

  return (
    <ui.Combobox.Root
      freeText
      onChange={tell}
      onTextChange={(event) => {
        tell(event, { openUrl: tell })
        setText(event.text.toUpperCase())
      }}
      text={text}
    >
      <ui.Combobox.Input aria-label="free field" onSubmit={tell} />
      <ui.Combobox.Popup aria-label="free list">
        <ui.Combobox.Item value="ams">
          <Text>Amsterdam</Text>
        </ui.Combobox.Item>
      </ui.Combobox.Popup>
    </ui.Combobox.Root>
  )
}

let turnOff: (off: boolean) => void = () => undefined

// The text of an item, which counts how often the item is rendered.
let rendered = 0
const oslo = {
  *[Symbol.iterator]() {
    rendered += 1
    yield 'Oslo'
  },
}

/** Two that are turned off while they are open. */
function Off() {
  const [off, setOff] = useState(false)
  turnOff = setOff

  return (
    <>
      <ui.Select.Root disabled={off} onOpenChange={tell}>
        <ui.Select.Trigger aria-label="turned" />
        <ui.Select.Popup aria-label="turned list" />
      </ui.Select.Root>
      <ui.Combobox.Root aria-label="turned box" disabled={off} invalid>
        <ui.Combobox.Input aria-label="turned field" />
        <ui.Combobox.Popup aria-label="turned box list">
          <ui.Combobox.Item value="osl">
            <Text>{oslo}</Text>
          </ui.Combobox.Item>
        </ui.Combobox.Popup>
      </ui.Combobox.Root>
    </>
  )
}

const app = (
  <>
    <ui.Select.Root onChange={tell} onOpenChange={tell}>
      <ui.Select.Trigger aria-label="city">
        <ui.Select.Value aria-label="city value" placeholder="A city" />
      </ui.Select.Trigger>
      <ui.Select.Popup aria-label="city list">
        <ui.Select.Group testID="group">
          <ui.Select.GroupLabel>
            <Text>Near</Text>
          </ui.Select.GroupLabel>
          {Cities({ mark: 'city' })}
        </ui.Select.Group>
        <ui.Select.Separator aria-label="line" />
        <ui.Select.Item disabled value="bas">
          <Text>Basel</Text>
        </ui.Select.Item>
        <ui.Select.Item text="Cairo" value="cai">
          <Text>In Egypt</Text>
        </ui.Select.Item>
      </ui.Select.Popup>
    </ui.Select.Root>
    <Stored />
    <ui.Select.Root defaultOpen defaultValue={['ams']} multiple onChange={tell}>
      <ui.Select.Trigger aria-label="several">
        <ui.Select.Value aria-label="several value" />
      </ui.Select.Trigger>
      <ui.Select.Popup aria-label="several list">
        {Cities({ mark: 'several' })}
      </ui.Select.Popup>
    </ui.Select.Root>
    <ui.Select.Root defaultOpen disabled invalid>
      <ui.Select.Trigger aria-label="off" />
      <ui.Select.Popup aria-label="off list" />
    </ui.Select.Root>
    <ui.Combobox.Root
      aria-label="town"
      defaultValue="ber"
      onChange={tell}
      onOpenChange={tell}
      onTextChange={tell}
    >
      <ui.Combobox.Input aria-label="town field" onSubmit={tell} />
      <ui.Combobox.Trigger aria-label="town button" />
      <ui.Combobox.Popup aria-label="town list">
        {Cities({ mark: 'town' })}
        <ui.Combobox.Empty aria-label="town none" />
      </ui.Combobox.Popup>
    </ui.Combobox.Root>
    <Chips />
    <Free />
    <Off />
  </>
)

render(app)
await settle()

// It is closed, and its list is not there. What is chosen has a name all the same.
assert.equal(find('city list'), undefined)
assert.equal(props('city')?.['aria-value'], undefined)
assert.equal(props('stored')?.['aria-value'], 'Berlin')
assert.equal(props('several')?.['aria-value'], 'Amsterdam')

// It opens, and closes as one is chosen.
await send('city', 'change', { open: true })
assert.deepEqual(heard(), [turned(true)])
assert.equal(props('city')?.open, true)
assert.equal(props('city list')?.align, 'start')
assert.equal(props('city list')?.['aria-multiselectable'], false)
assert.equal(props('several list')?.['aria-multiselectable'], true)
assert.equal(props('Near') !== undefined, true)
assert.equal(props('Cairo')?.text, 'Cairo')
await choose('city list', 'Berlin', 'ber')
assert.deepEqual(heard(), [change('ber'), turned(false)])
assert.equal(props('city')?.['aria-value'], 'Berlin')
assert.equal(find('city list'), undefined)

// The same again only closes it.
await send('city', 'change', { open: true })
assert.equal(props('city ber')?.selected, true)
assert.equal(props('city ber mark')?.selected, true)
assert.equal(props('city ams')?.selected, false)
heard()
await choose('city list', 'Berlin', 'ber')
assert.deepEqual(heard(), [turned(false)])

// Typed ahead while it is closed: on from what is chosen, past one that is disabled, and round.
for (const [text, next, value] of [
  ['b', true, 'brn'],
  ['b', true, 'ber'],
  ['ber', false, undefined],
  ['bern', false, 'brn'],
  ['c', true, 'cai'],
  ['b', true, 'ber'],
  ['x', true, undefined],
] as const) {
  // biome-ignore lint/performance/noAwaitInLoops: each goes on from the one before
  await send('city', 'type', { next, text })
  assert.deepEqual(heard(), value === undefined ? [] : [change(value)], text)
}

// The app's own is what the app stores.
await send('stored', 'change', { open: true })
await choose('stored list', 'Bern', 'brn')
assert.deepEqual(heard(), [change('brn')])
assert.equal(props('stored')?.['aria-value'], 'Berlin')
assert.equal(find('stored list'), undefined)

// Several stay open, and one that is chosen again is not.
await choose('several list', 'Bern', 'brn')
assert.equal(props('several')?.['aria-value'], 'Amsterdam, Bern')
await choose('several list', 'Amsterdam', 'ams')
assert.deepEqual(heard(), [change(['ams', 'brn']), change(['brn'])])
assert.equal(find('several list') !== undefined, true)
assert.equal(find('off list'), undefined)
assert.equal(props('off')?.disabled, true)
assert.equal(props('off')?.invalid, true)
assert.equal(props('turned box')?.invalid, true)

// A field shows what is chosen until something is typed, which is not chosen.
const field = () => props('town field')?.value

assert.equal(field(), 'Berlin')
await send('town field', 'change', { type: 'change', value: 'Ber' })
assert.deepEqual(heard(), [typed('Ber'), turned(true)])
assert.equal(field(), 'Ber')
assert.equal(props('town list')?.query, 'Ber')
assert.equal(props('town list')?.filter, true)
await send('town field', 'change', { type: 'change', value: 'Bern' })
assert.deepEqual(heard(), [typed('Bern')])
await choose('town list', 'Bern', 'brn')
assert.deepEqual(heard(), [change('brn'), typed(''), turned(false)])
assert.equal(field(), 'Bern')

// All of them show as it opens again, and what is typed goes as it closes.
await send('town', 'change', { open: true })
assert.equal(props('town list')?.query, '')
await send('town field', 'change', { type: 'change', value: 'x' })
heard()
await send('town list', 'change', { open: false })
assert.deepEqual(heard(), [typed(''), turned(false)])
assert.equal(field(), 'Bern')

// To empty it is to choose none.
await send('town field', 'change', { type: 'change', value: '' })
assert.deepEqual(heard(), [turned(true), change(null)])
assert.equal(field(), '')
await send('town field', 'submit', { type: 'submit', value: '' })
heard()

// Items that come later, of which a chip is made and taken off again.
await send('chips field', 'change', { type: 'change', value: 'o' })
assert.equal(props('chips list')?.filter, false)
add('osl')
await settle()
await choose('chips list', 'osl')
assert.deepEqual(heard(), [typed('o'), typed('')])
assert.equal(props('chips field')?.value, '')
assert.equal(find('chip osl') !== undefined, true)
assert.equal(find('chips list') !== undefined, true)
await send('chips field', 'backspace', {})
assert.equal(find('chip osl'), undefined)
assert.equal(find('chip brn') !== undefined, true)

// Any text stays as it closes, and is no longer the item it was.
await send('free field', 'change', { type: 'change', value: 'am' })
assert.equal(props('free field')?.value, 'AM')
assert.equal(props('free list')?.freeText, true)
await choose('free list', 'Amsterdam', 'ams')
assert.deepEqual(heard(), [typed('am'), change('ams'), typed('Amsterdam')])
assert.equal(props('free field')?.value, 'AMSTERDAM')
await send('free field', 'change', { type: 'change', value: 'AMSTER' })
assert.deepEqual(heard(), [typed('AMSTER'), change(null)])
await send('free list', 'change', { open: false })
assert.equal(props('free field')?.value, 'AMSTER')
assert.deepEqual(heard(), [])

// The items are not rendered again for each letter.
await send('turned field', 'change', { type: 'change', value: 'o' })

const once = rendered

await send('turned field', 'change', { type: 'change', value: 'os' })
assert.equal(props('turned box list')?.query, 'os')
assert.equal(rendered, once)

// Turned off, they close, and are closed still once they are on. What was typed is gone.
await send('turned', 'change', { open: true })
heard()
turnOff(true)
await settle()
assert.equal(find('turned list'), undefined)
assert.equal(find('turned box list'), undefined)
assert.equal(props('turned field')?.value, '')
turnOff(false)
await settle()
assert.equal(find('turned list'), undefined)
assert.equal(find('turned box list'), undefined)
assert.deepEqual(heard(), [])

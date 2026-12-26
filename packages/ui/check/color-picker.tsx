// What a colour is read and written as, and what each part of a picker does to it.

import assert from 'node:assert/strict'
import type { Color } from '@react-gpui/core'
import type { ColorPickerSliderInfo } from '../src/color-picker'
import type { Hsla } from '../src/hsla'
import { BLACK, read, write } from '../src/hsla'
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

let painted: ColorPickerSliderInfo = { color: '#000', colors: [] }
let hues: Color[] = []
let give: (color: Color) => void = () => undefined

const sliders = (name: string) => (
  <>
    <ui.ColorPicker.Slider channel="hue">
      {({ colors }) => {
        hues = colors

        return <ui.Slider.Thumb aria-label={`${name} hue`} />
      }}
    </ui.ColorPicker.Slider>
    {(['saturation', 'lightness', 'alpha'] as const).map((channel) => (
      <ui.ColorPicker.Slider channel={channel} key={channel}>
        <ui.Slider.Thumb aria-label={`${name} ${channel}`} />
      </ui.ColorPicker.Slider>
    ))}
    <ui.ColorPicker.Input aria-label={`${name} hex`} />
  </>
)

function Given() {
  const [color, setColor] = useState<Color>('#ABC')
  give = setColor

  return (
    <ui.ColorPicker.Root onChange={tell} value={color}>
      <ui.ColorPicker.Input aria-label="given" />
      <ui.ColorPicker.Slider channel="hue">
        <ui.Slider.Thumb aria-label="given hue" />
      </ui.ColorPicker.Slider>
    </ui.ColorPicker.Root>
  )
}

render(
  <>
    <ui.ColorPicker.Root defaultValue="#336699" onChange={tell}>
      {sliders('own')}
      <ui.ColorPicker.Slider channel="lightness">
        {(info) => {
          painted = info

          return null
        }}
      </ui.ColorPicker.Slider>
      <ui.ColorPicker.Swatch aria-label="grey" value="#808080" />
      <ui.ColorPicker.Swatch value="#F008" />
    </ui.ColorPicker.Root>
    <Given />
    <ui.ColorPicker.Root disabled>
      {sliders('off')}
      <ui.ColorPicker.Swatch aria-label="off swatch" value="#fff" />
    </ui.ColorPicker.Root>
  </>
)
await settle()

/** The slider that a thumb is in. */
const slider = (thumb: string) => find(thumb)?.parent as number
const places = () =>
  ['hue', 'saturation', 'lightness', 'alpha'].map(
    (channel) => nodes.get(slider(`own ${channel}`))?.props.value
  )
const drag = async (thumb: string, value: number) => {
  dispatch('event', {
    id: slider(thumb),
    sent: { value: [value] },
    type: 'change',
  })
  await settle()
}
const values = () => heard().map((event) => (event as { value: Color }).value)
const type = (label: string, value: string) => send(label, 'change', { value })

assert.deepEqual(places(), [210, 50, 40, 100])
assert.equal(props('own hex')?.value, '#336699')
assert.deepEqual(hues, [
  '#ff0000',
  '#ffff00',
  '#00ff00',
  '#00ffff',
  '#0000ff',
  '#ff00ff',
  '#ff0000',
])
assert.deepEqual(painted, {
  color: '#336699',
  colors: ['#000000', '#4080bf', '#ffffff'],
})

// The hue is kept while there is no saturation and so none in the colour, and moves there too.
await drag('own saturation', 0)
assert.deepEqual(values(), ['#666666'])
assert.deepEqual(places(), [210, 0, 40, 100])
await drag('own hue', 90)
assert.deepEqual(values(), [])
assert.deepEqual(places(), [90, 0, 40, 100])
await send('grey', 'click')
assert.deepEqual(values(), ['#808080'])
assert.equal(props('grey')?.selected, true)
assert.equal(props('grey')?.['aria-toggled'], true)
await drag('own saturation', 100)
assert.deepEqual(places(), [90, 100, 50, 100])
// That grey is a little lighter than half way.
assert.deepEqual(values(), ['#80ff01'])

// So is all of it while there is no light.
await drag('own lightness', 0)
await drag('own lightness', 50)
assert.deepEqual(values(), ['#000000', '#80ff00'])
assert.deepEqual(places(), [90, 100, 50, 100])
await drag('own alpha', 50)
assert.deepEqual(values(), ['#80ff0080'])
assert.equal(painted.color, '#80ff00')

// A swatch is called what it is written as, however that is.
await send('#F008', 'click')
assert.deepEqual(values(), ['#ff000088'])
assert.equal(props('#F008')?.selected, true)

// What is typed stays as it is, and is a colour once it can be no longer one.
await type('own hex', '00f')
assert.deepEqual(values(), [])
assert.deepEqual(
  [props('own hex')?.value, props('own hex')?.invalid],
  ['00f', false]
)
await type('own hex', '00ff')
await type('own hex', '00ff0')
assert.equal(props('own hex')?.invalid, true)
await type('own hex', '00FF00')
assert.deepEqual(values(), ['#00ff00'])
assert.equal(props('own hex')?.value, '00FF00')
await type('own hex', '00FF00zz')
assert.deepEqual(values(), [])
assert.equal(props('own hex')?.value, '00FF00zz')
await send('own hex', 'blur')
assert.equal(props('own hex')?.value, '#00ff00')
await type('own hex', '#12')
await drag('own lightness', 100)
assert.equal(props('own hex')?.value, '#ffffff')
await type('own hex', ' 1238')
assert.deepEqual(values(), ['#ffffff'])
await send('own hex', 'submit', { value: ' 1238' })
assert.deepEqual(values(), ['#11223388'])
assert.equal(props('own hex')?.value, '#11223388')

// The app has the colour, and what it does not store is not kept.
assert.equal(props('given')?.value, '#aabbcc')
await drag('given hue', 0)
assert.deepEqual(values(), ['#ccaaaa'])
assert.equal(props('given')?.value, '#aabbcc')
await type('given', '#ff0000')
assert.equal(props('given')?.value, '#aabbcc')
heard()
give('#00ff00')
await settle()
give('#777777')
await settle()
assert.equal(props('given')?.value, '#777777')
assert.deepEqual(values(), [])

for (const part of ['off hue', 'off alpha', 'off hex', 'off swatch']) {
  assert.equal(props(part)?.disabled, true, part)
}

// Colours of every kind come out as they went in.
for (let at = 0; at < 2 ** 24; at += at < 2 ** 16 ? 1 : 2049) {
  const color = `#${at.toString(16).padStart(6, '0')}`

  assert.equal(write(read(color, BLACK) as Hsla), color)
}

assert.deepEqual(
  ['', '#', '12', '#12345', '#1234567', '+12345', 'red', '#ggg'].map((text) =>
    read(text, BLACK)
  ),
  new Array(8).fill(undefined)
)

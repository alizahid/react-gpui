import type { Application, Color, ViewProps } from '@react-gpui/core'
import { View } from '@react-gpui/core'
import type { ReactNode } from 'react'
import { createContext, useContext, useState } from 'react'
import { Button } from './button'
import type { ControlProps, States } from './control'
import { useControlled } from './control'
import type { Hsla } from './hsla'
import { BLACK, read, write } from './hsla'
import type { InputProps } from './input'
import { Input } from './input'
import type { SliderProps } from './slider'
import { Slider } from './slider'

export interface ColorPickerEvent {
  type: 'change'
  /** The colour it is now: `#rrggbb`, or `#rrggbbaa` for one that can be seen through. */
  value: Color
}

export interface ColorPickerProps extends ViewProps {
  /**
   * The colour to start with, when it has no `value`.
   * @default '#000000'
   */
  defaultValue?: Color
  /** Turns off all of it. */
  disabled?: boolean
  /** Each time it is another colour, while a slider is dragged too. */
  onChange?: (event: ColorPickerEvent, app: Application) => void
  /**
   * The colour. With it the picker is controlled: it changes only if `onChange` stores it. Leave
   * it out and the picker keeps its own.
   */
  value?: Color
}

interface State {
  choose: (color: Hsla, app: Application) => void
  color: Hsla
  disabled?: boolean
  hex: Color
}

const InPicker = createContext<State | null>(null)

function usePicker() {
  const state = useContext(InPicker)

  if (!state) {
    throw new Error('a part of a ColorPicker is to be inside one')
  }

  return state
}

/**
 * A colour, chosen by any of what is in it: a `ColorSlider` for a part of it, a `ColorInput` to
 * type it in, or a `ColorSwatch` that is one already.
 */
export function ColorPicker({
  children,
  defaultValue = '#000000',
  disabled,
  onChange,
  value: given,
  ...props
}: ColorPickerProps) {
  const [value, setValue] = useControlled(given, defaultValue)
  const hex = write(read(value, BLACK) ?? BLACK)
  // Where the sliders are, which the colour as it is written does not say: grey has no hue, and
  // no colour has more than 256 of anything.
  const [own, setOwn] = useState({ color: BLACK, hex: '' })

  if (own.hex !== hex) {
    setOwn({ color: read(hex, own.color) ?? BLACK, hex })
  }

  const state: State = {
    choose: (color, app) => {
      const next = write(color)

      setOwn({ color, hex: next })

      if (next !== hex) {
        setValue(next)
        onChange?.({ type: 'change', value: next }, app)
      }
    },
    color: own.color,
    disabled,
    hex,
  }

  return (
    <View {...props} disabled={disabled}>
      <InPicker value={state}>{children}</InPicker>
    </View>
  )
}

export interface ColorSwatchProps extends ControlProps {
  /** The colour it is, and is painted in. */
  value: Color
}

/**
 * A colour to press. It is painted in it, unless its `style` has a `background`. `:selected` is for
 * while it is the picker's, and its name is the colour as it is written, unless you give it an
 * `aria-label`.
 */
export function ColorSwatch({
  onClick,
  style,
  value,
  ...props
}: ColorSwatchProps) {
  const { choose, color, disabled, hex } = usePicker()
  const own = read(value, color) ?? BLACK
  const state: States = { selected: write(own) === hex }

  return (
    <Button
      aria-label={value}
      aria-toggled={state.selected}
      {...props}
      {...state}
      disabled={props.disabled || disabled}
      onClick={(event, app) => {
        choose(own, app)
        onClick?.(event, app)
      }}
      style={[{ background: value }, style]}
    />
  )
}

export type ColorChannel = 'hue' | 'saturation' | 'lightness' | 'alpha'

/** What there is to paint a `ColorSlider` with. */
export interface ColorSliderInfo {
  /** The colour where the thumb is. */
  color: Color
  /**
   * The colours along it, from its `min` to its `max` and as far from one another. From each to
   * the next is a gradient in `srgb`.
   */
  colors: Color[]
}

export interface ColorSliderProps
  extends Omit<
    SliderProps,
    'children' | 'defaultValue' | 'mapping' | 'max' | 'min' | 'step' | 'value'
  > {
  /** Which part of the colour it is. */
  channel: ColorChannel
  /** What a `Slider` has in it, or a function that returns that, told of the colours along it. */
  children?: ReactNode | ((info: ColorSliderInfo) => ReactNode)
}

/** What each slider is called, how far it goes, and how many gradients it takes to paint. */
const CHANNELS = {
  alpha: { label: 'Alpha', max: 100, part: 'a', spans: 1 },
  hue: { label: 'Hue', max: 360, part: 'h', spans: 6 },
  lightness: { label: 'Lightness', max: 100, part: 'l', spans: 2 },
  saturation: { label: 'Saturation', max: 100, part: 's', spans: 1 },
} as const

/**
 * A `Slider` for a part of the colour: the `hue` in degrees, or the `saturation`, the `lightness`
 * or the `alpha` in percent. In it go a `SliderTrack` and a `SliderThumb`.
 */
export function ColorSlider({
  channel,
  children,
  onChange,
  ...props
}: ColorSliderProps) {
  const { choose, color, disabled } = usePicker()
  const { label, max, part, spans } = CHANNELS[channel]
  const unit = channel === 'hue' ? 1 : 100
  // Each hue is shown at its fullest, as in one that is grey they are all the same.
  const shown = {
    ...color,
    ...(channel === 'hue' && { l: 0.5, s: 1 }),
    ...(channel !== 'alpha' && { a: 1 }),
  }

  const inside =
    typeof children === 'function'
      ? children({
          color: write(shown),
          colors: Array.from({ length: spans + 1 }, (_, nth) =>
            write({ ...shown, [part]: ((nth / spans) * max) / unit })
          ),
        })
      : children

  return (
    <Slider
      aria-label={label}
      {...props}
      disabled={props.disabled || disabled}
      max={max}
      onChange={(event, app) => {
        choose({ ...color, [part]: event.value / unit }, app)
        onChange?.(event, app)
      }}
      value={Math.round(color[part] * unit)}
    >
      {inside}
    </Slider>
  )
}

const Field = Input as (props: InputProps & { invalid: boolean }) => ReactNode

export interface ColorInputProps
  extends Omit<InputProps, 'defaultValue' | 'secure' | 'value'> {}

/**
 * A field with the colour as it is written, to type another in: 3, 4, 6 or 8 digits, with `#` or
 * without. `:invalid` is for while what is typed is no colour, which changes nothing.
 */
export function ColorInput({
  onBlur,
  onChange,
  onSubmit,
  ...props
}: ColorInputProps) {
  const { choose, color, disabled, hex } = usePicker()
  // What is typed, and the colour it was typed for. Once that is another, it is over.
  const [typed, setTyped] = useState({ hex: '', text: '' })
  const text = typed.hex === hex ? typed.text : hex

  // Three digits are a colour only once they are all there is.
  const finish = (app: Application) => {
    const next = read(text, color)

    setTyped({ hex: '', text: '' })

    if (next && write(next) !== hex) {
      choose(next, app)
    }
  }

  return (
    <Field
      aria-label="Hex"
      {...props}
      disabled={props.disabled || disabled}
      invalid={!read(text, color)}
      onBlur={(event, app) => {
        finish(app)
        onBlur?.(event, app)
      }}
      onChange={(event, app) => {
        const next = read(event.value, color)
        const whole = next && event.value.trim().length > 5

        setTyped({ hex: whole ? write(next) : hex, text: event.value })

        if (whole) {
          choose(next, app)
        }

        onChange?.(event, app)
      }}
      onSubmit={(event, app) => {
        finish(app)
        onSubmit?.(event, app)
      }}
      value={text}
    />
  )
}

import type { Application, ViewProps } from '@react-gpui/core'
import { requireNativeComponent } from '@react-gpui/core'
import { createContext, useContext } from 'react'
import type { ControlProps, GroupProps, Handler, States } from './control'
import { Part, useControlled } from './control'

/** Where a slider is, or where a range starts and ends. */
export type SliderValue = number | [start: number, end: number]

export interface SliderEvent<Value extends SliderValue = SliderValue> {
  type: 'change' | 'release'
  /** Where it is now: a number, or both ends of a range. */
  value: Value
}

/** `5` is any number once it can be moved. */
type Moved<Value extends SliderValue> = Value extends number
  ? number
  : [start: number, end: number]

// A thumb keeps the keys that move it, so `onKeyDown` is for the thumb.
export interface SliderProps<Value extends SliderValue = number>
  extends Omit<
    GroupProps,
    | 'drag'
    | 'dragFiles'
    | 'dragPreview'
    | 'dragType'
    | 'onDragStart'
    | 'onKeyDown'
    | 'role'
  > {
  // What is `never` here goes on the thumb. TypeScript lets any `aria-*` by unless it is declared.
  'aria-description'?: never
  /** What its thumb is called, unless that has a label of its own. */
  'aria-label'?: string
  'aria-value'?: never
  /** Where it starts, when it has no `value`: a number, or two for a range. */
  defaultValue?: Value
  /** Takes no press and no key. */
  disabled?: boolean
  /**
   * How the values are laid out along it. `logarithmic` has as much room from 10 to 100 as from
   * 100 to 1000, as for a frequency. Its `min` is to be above 0.
   * @default 'linear'
   */
  mapping?: 'linear' | 'logarithmic'
  /** @default 100 */
  max?: number
  /** @default 0 */
  min?: number
  /** Each time it moves to another value, while it is dragged too. */
  onChange?: (event: SliderEvent<Moved<Value>>, app: Application) => void
  /**
   * When a press or a drag is let go, and after each key that moves it. It is for what is slow to
   * do.
   */
  onRelease?: (event: SliderEvent<Moved<Value>>, app: Application) => void
  /**
   * The way it goes. A `vertical` one has its `min` at the bottom.
   * @default 'horizontal'
   */
  orientation?: 'horizontal' | 'vertical'
  /**
   * What it goes by, counted from `min`. 0 is no steps.
   * @default 1
   */
  step?: number
  /**
   * Where it is: a number, or two for a range. With it the slider is controlled: it moves only if
   * `onChange` stores it. Leave it out and the slider keeps its own.
   */
  value?: Value
}

interface Sent {
  type: 'change' | 'release'
  /** One, or both ends of a range. */
  value: number[]
}

const Native = requireNativeComponent<
  Omit<SliderProps<SliderValue>, 'aria-label' | 'onChange' | 'onRelease'> & {
    onChange: Handler<Sent>
    onRelease: Handler<Sent>
  }
>('ui.slider')
const State = createContext<States & { 'aria-label'?: string }>({})

/**
 * A value, or a range of them, chosen along a line: by a press anywhere on it, by dragging a
 * thumb, or by the arrow keys, Page Up, Page Down, Home and End while a thumb has the keyboard.
 *
 * All of its box takes a press, so give it a height even where its `SliderTrack` is thin. In it
 * go that, with a `SliderIndicator` in it, and a `SliderThumb`, or two for a range.
 */
export function Slider<Value extends SliderValue = number>({
  'aria-label': label,
  children,
  defaultValue,
  disabled,
  max = 100,
  min = 0,
  onChange,
  onRelease,
  step = 1,
  value: given,
  ...props
}: SliderProps<Value>) {
  const [value, setValue] = useControlled<SliderValue>(
    given,
    defaultValue ?? min
  )

  return (
    <Native
      {...props}
      disabled={disabled}
      max={max}
      min={min}
      onChange={({ type, value: ends }, app) => {
        const moved = (ends.length > 1 ? ends : ends[0]) as Moved<Value>

        setValue(moved)
        onChange?.({ type, value: moved }, app)
      }}
      // What the app has it be by now, which may not be what it was just told of.
      onRelease={({ type }, app) =>
        onRelease?.({ type, value: value as Moved<Value> }, app)
      }
      step={step}
      value={value}
    >
      <State value={{ 'aria-label': label, disabled }}>{children}</State>
    </Native>
  )
}

/** The line the slider goes along. */
export function SliderTrack(props: ViewProps) {
  const { disabled } = useContext(State)

  return <Part disabled={disabled} {...props} />
}

const NativeIndicator = requireNativeComponent<ViewProps>('ui.slider-indicator')

/**
 * What of the track is chosen: from its start to the thumb, or from one thumb to the other. Put it
 * in the `SliderTrack`. The slider says where it is and how long, and its style the rest.
 */
export function SliderIndicator(props: ViewProps) {
  const { disabled } = useContext(State)

  return <NativeIndicator disabled={disabled} {...props} />
}

export interface SliderThumbProps
  extends Omit<
    ControlProps,
    | 'disabled'
    | 'drag'
    | 'dragFiles'
    | 'dragPreview'
    | 'dragType'
    | 'onDragStart'
  > {}

const NativeThumb = requireNativeComponent<SliderThumbProps>('ui.slider-thumb')

/**
 * What is dragged, with its middle where the value is. Put it in the `Slider`, beside the track. It
 * has the keyboard, so `:focus-visible` is for its style. Of two, the first is a range's start:
 * give each an `aria-label`.
 */
export function SliderThumb(props: SliderThumbProps) {
  const state = useContext(State)

  return <NativeThumb role="Slider" {...state} {...props} />
}

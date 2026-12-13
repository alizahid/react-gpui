import { type Color, parseColor } from './colors'

/** A number is pixels. Strings carry their unit. */
export type Length = number | `${number}px` | `${number}rem` | `${number}%`

/** A length that cannot be a percentage (GPUI limits font sizes, borders and radii this way). */
export type AbsoluteLength = number | `${number}px` | `${number}rem`

export type Shadow = {
  color: Color
  offsetX?: number
  offsetY?: number
  blur?: number
  spread?: number
}

type Align = 'flex-start' | 'flex-end' | 'start' | 'end' | 'center' | 'baseline' | 'stretch'

type Distribute =
  | 'flex-start'
  | 'flex-end'
  | 'start'
  | 'end'
  | 'center'
  | 'stretch'
  | 'space-between'
  | 'space-around'
  | 'space-evenly'

type Overflow = 'visible' | 'hidden' | 'clip' | 'scroll'

export type Cursor =
  | 'default'
  | 'pointer'
  | 'text'
  | 'vertical-text'
  | 'crosshair'
  | 'grab'
  | 'grabbing'
  | 'not-allowed'
  | 'copy'
  | 'alias'
  | 'context-menu'
  | 'col-resize'
  | 'row-resize'
  | 'ew-resize'
  | 'ns-resize'
  | 'nesw-resize'
  | 'nwse-resize'
  | 'n-resize'
  | 's-resize'
  | 'e-resize'
  | 'w-resize'

/** Every style property the host understands. The names are CSS's; the values are what GPUI can draw. */
export type StyleProperties = {
  // Layout
  /** A `<View>` is `flex` with `flexDirection: 'column'` unless told otherwise. */
  display: 'flex' | 'block' | 'none'
  position: 'relative' | 'absolute'
  inset: Length | 'auto'
  top: Length | 'auto'
  right: Length | 'auto'
  bottom: Length | 'auto'
  left: Length | 'auto'
  overflow: Overflow
  overflowX: Overflow
  overflowY: Overflow
  visibility: 'visible' | 'hidden'

  // Flexbox
  /** `flex: 1` is grow 1, shrink 1, basis 0. */
  flex: number
  flexDirection: 'row' | 'column' | 'row-reverse' | 'column-reverse'
  flexWrap: 'nowrap' | 'wrap' | 'wrap-reverse'
  flexGrow: number
  flexShrink: number
  flexBasis: Length | 'auto'
  alignItems: Align
  alignSelf: Align
  alignContent: Distribute
  justifyContent: Distribute
  gap: Length
  rowGap: Length
  columnGap: Length

  // Size
  width: Length | 'auto'
  height: Length | 'auto'
  minWidth: Length | 'auto'
  minHeight: Length | 'auto'
  maxWidth: Length | 'auto'
  maxHeight: Length | 'auto'
  aspectRatio: number

  // Spacing
  margin: Length | 'auto'
  marginInline: Length | 'auto'
  marginBlock: Length | 'auto'
  marginTop: Length | 'auto'
  marginRight: Length | 'auto'
  marginBottom: Length | 'auto'
  marginLeft: Length | 'auto'
  padding: Length
  paddingInline: Length
  paddingBlock: Length
  paddingTop: Length
  paddingRight: Length
  paddingBottom: Length
  paddingLeft: Length

  // Border
  borderWidth: AbsoluteLength
  borderTopWidth: AbsoluteLength
  borderRightWidth: AbsoluteLength
  borderBottomWidth: AbsoluteLength
  borderLeftWidth: AbsoluteLength
  borderColor: Color
  borderStyle: 'solid' | 'dashed'
  borderRadius: AbsoluteLength
  borderTopLeftRadius: AbsoluteLength
  borderTopRightRadius: AbsoluteLength
  borderBottomRightRadius: AbsoluteLength
  borderBottomLeftRadius: AbsoluteLength

  // Paint
  backgroundColor: Color
  opacity: number
  boxShadow: Shadow | Shadow[]
  cursor: Cursor

  // Text. These are inherited by children, as in CSS.
  color: Color
  fontFamily: string
  fontSize: AbsoluteLength
  fontWeight: 'normal' | 'bold' | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900
  fontStyle: 'normal' | 'italic'
  /** A number is pixels, not a multiplier. Use a percentage (`'150%'`) for a multiple of the font size. */
  lineHeight: Length
  textAlign: 'left' | 'center' | 'right'
  textDecorationLine: 'none' | 'underline' | 'line-through'
  textDecorationColor: Color
  whiteSpace: 'normal' | 'nowrap'
  textOverflow: 'clip' | 'ellipsis'
  lineClamp: number
}

/**
 * Window-width breakpoints, in pixels. Add your own names by augmenting this interface
 * and passing the same names to `<App breakpoints>`:
 *
 * ```ts
 * declare module 'react-gpui' {
 *   interface Breakpoints { tablet: number }
 * }
 * ```
 */
export interface Breakpoints {
  sm: number
  md: number
  lg: number
  xl: number
  '2xl': number
}

const pseudo = {
  ':hover': 'hover',
  ':active': 'active',
  ':focus': 'focus',
  ':focus-visible': 'focusVisible',
  ':focus-within': 'focusWithin',
} as const

export type PseudoClass = keyof typeof pseudo

export type MediaQuery = `@media (min-width: ${number}px)`

/**
 * A value, or a value per condition in StyleX syntax:
 *
 * ```ts
 * backgroundColor: { default: 'blue', ':hover': 'red', md: 'green' }
 * ```
 *
 * Breakpoints are minimum window widths; the widest one that matches wins.
 */
export type Conditional<T> =
  | T
  | ({ default?: Conditional<T> } & { [K in PseudoClass | keyof Breakpoints | MediaQuery]?: Conditional<T> })

export type Style = { [K in keyof StyleProperties]?: Conditional<StyleProperties[K]> }

/** A style, or a list of them merged left to right. Falsy entries are skipped. */
export type StyleProp = Style | false | null | undefined | StyleProp[]

// --- Normalising for the host ---

export const defaultBreakpoints: Breakpoints = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 }

let breakpoints: Record<string, number> = { ...defaultBreakpoints }

export function setBreakpoints(custom?: Partial<Breakpoints>) {
  breakpoints = { ...defaultBreakpoints, ...custom }
}

/** One group of declarations and the condition they apply under. This is the shape the host reads. */
type Rule = { s?: string; w?: number; d: Record<string, unknown> }

const colors = new Set(['backgroundColor', 'borderColor', 'color', 'textDecorationColor'])

function flatten(style: StyleProp, into: Record<string, unknown>) {
  if (!style) return

  if (Array.isArray(style)) for (const item of style) flatten(item, into)
  else Object.assign(into, style)
}

function value(property: string, input: unknown): unknown {
  if (colors.has(property)) return parseColor(input as string)

  if (property === 'boxShadow')
    return [input].flat().map((shadow) => ({ ...(shadow as Shadow), color: parseColor((shadow as Shadow).color) }))

  return input
}

function isConditions(property: string, input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input) && !(property === 'boxShadow' && 'color' in input)
}

export function normalizeStyle(style: StyleProp): Rule[] {
  const flat: Record<string, unknown> = {}
  const rules = new Map<string, Rule>()

  flatten(style, flat)

  const add = (property: string, input: unknown, state?: string, width?: number) => {
    if (input === undefined || input === null) return

    if (!isConditions(property, input)) {
      const key = `${state ?? ''}/${width ?? 0}`
      const rule = rules.get(key) ?? { s: state, w: width, d: {} }

      rule.d[property] = value(property, input)
      rules.set(key, rule)

      return
    }

    for (const [condition, inner] of Object.entries(input)) {
      if (condition === 'default') add(property, inner, state, width)
      else if (condition in pseudo) add(property, inner, pseudo[condition as PseudoClass], width)
      else if (condition in breakpoints) add(property, inner, state, breakpoints[condition])
      else {
        const media = /^@media \(min-width: ([\d.]+)px\)$/.exec(condition)

        if (!media) throw new Error(`react-gpui: unknown style condition "${condition}" on ${property}`)

        add(property, inner, state, Number(media[1]))
      }
    }
  }

  for (const [property, input] of Object.entries(flat)) add(property, input)

  // The host applies rules in order, so narrower breakpoints go first and wider ones override them.
  return [...rules.values()].sort((a, b) => (a.w ?? 0) - (b.w ?? 0))
}

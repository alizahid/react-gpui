import type { Color } from './colors'
import { parseColor } from './colors'

/** A number is pixels. Strings carry their unit. */
export type Length = number | `${number}px` | `${number}rem` | `${number}%`

/** A length that cannot be a percentage (GPUI limits font sizes, borders and radii this way). */
export type AbsoluteLength = number | `${number}px` | `${number}rem`

export interface Shadow {
  blur?: number
  color: Color
  /** Draws the shadow inside the box instead of around it. */
  inset?: boolean
  offsetX?: number
  offsetY?: number
  spread?: number
}

/** A gradient between two colours, which is as many as GPUI draws. */
export interface LinearGradient {
  /** Degrees, clockwise from pointing up, as in CSS. Defaults to 180: top to bottom. */
  angle?: number
  /** Mixing in `oklab` avoids the muddy middle that `srgb`, the default, can give. */
  colorSpace?: 'srgb' | 'oklab'
  colors: [Color, Color]
  /** Where along the line the first colour ends, from 0 to 1. Defaults to 0. */
  from?: number
  /** Where along the line the second colour starts, from 0 to 1. Defaults to 1. */
  to?: number
  type: 'linear-gradient'
}

/** Diagonal stripes. */
export interface SlashPattern {
  color: Color
  /** The gap between stripes, in pixels. Defaults to 8. */
  interval?: number
  type: 'slash'
  /** The width of a stripe, in pixels. Defaults to 2. */
  width?: number
}

export interface CheckerboardPattern {
  color: Color
  /** The side of a square, in pixels. Defaults to 8. */
  size?: number
  type: 'checkerboard'
}

export type BackgroundImage =
  | LinearGradient
  | SlashPattern
  | CheckerboardPattern

type GridTrackMinimum = '0' | 'min-content' | 'max-content'

/**
 * GPUI's grids have equal tracks. A number is that many: `3` is `repeat(3, minmax(0, 1fr))`.
 * The CSS form lets the tracks be at least as wide as their content instead.
 */
export type GridTemplate =
  | number
  | `repeat(${number}, minmax(${GridTrackMinimum}, 1fr))`

/** A grid line number (negative counts from the end), a span, or `auto`. */
export type GridLine = number | 'auto' | `span ${number}`

/** `start / end`, or a start alone, which leaves the end `auto`. */
export type GridLines = GridLine | `${GridLine} / ${GridLine}`

type Align =
  | 'flex-start'
  | 'flex-end'
  | 'start'
  | 'end'
  | 'center'
  | 'baseline'
  | 'stretch'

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

/**
 * Every style property the host understands. The names are CSS's; the values are what GPUI can draw.
 * The text properties are inherited by children, as in CSS.
 */
export interface StyleProperties {
  alignContent: Distribute
  alignItems: Align
  alignSelf: Align
  aspectRatio: number
  backgroundColor: Color
  /** Replaces `backgroundColor` rather than sitting on top of it: GPUI has one fill per element. */
  backgroundImage: BackgroundImage
  borderBottomLeftRadius: AbsoluteLength
  borderBottomRightRadius: AbsoluteLength
  borderBottomWidth: AbsoluteLength
  borderColor: Color
  borderLeftWidth: AbsoluteLength
  borderRadius: AbsoluteLength
  borderRightWidth: AbsoluteLength
  borderStyle: 'solid' | 'dashed'
  borderTopLeftRadius: AbsoluteLength
  borderTopRightRadius: AbsoluteLength
  borderTopWidth: AbsoluteLength
  borderWidth: AbsoluteLength
  bottom: Length | 'auto'
  boxShadow: Shadow | Shadow[]
  color: Color
  columnGap: Length
  cursor: Cursor
  /** A `<View>` is `flex` with `flexDirection: 'column'` unless told otherwise. */
  display: 'flex' | 'grid' | 'block' | 'none'
  /** `flex: 1` is grow 1, shrink 1, basis 0. */
  flex: number
  flexBasis: Length | 'auto'
  flexDirection: 'row' | 'column' | 'row-reverse' | 'column-reverse'
  flexGrow: number
  flexShrink: number
  flexWrap: 'nowrap' | 'wrap' | 'wrap-reverse'
  /**
   * A font, then any to fall back on for characters it lacks: `'Inter, "Apple Color Emoji"'`.
   * A font is named by its family, and is one installed on the system or a file in the app's
   * `assets` directory.
   */
  fontFamily: string
  /** OpenType features in CSS syntax: `'"tnum", "liga" 0'`. */
  fontFeatureSettings: string
  fontSize: AbsoluteLength
  fontStyle: 'normal' | 'italic' | 'oblique'
  fontWeight:
    | 'normal'
    | 'bold'
    | 100
    | 200
    | 300
    | 400
    | 500
    | 600
    | 700
    | 800
    | 900
  gap: Length
  gridColumn: GridLines
  gridColumnEnd: GridLine
  gridColumnStart: GridLine
  gridRow: GridLines
  gridRowEnd: GridLine
  gridRowStart: GridLine
  gridTemplateColumns: GridTemplate
  gridTemplateRows: GridTemplate
  height: Length | 'auto'
  inset: Length | 'auto'
  justifyContent: Distribute
  left: Length | 'auto'
  lineClamp: number
  /** A number is pixels, not a multiplier. Use a percentage (`'150%'`) for a multiple of the font size. */
  lineHeight: Length
  margin: Length | 'auto'
  marginBlock: Length | 'auto'
  marginBottom: Length | 'auto'
  marginInline: Length | 'auto'
  marginLeft: Length | 'auto'
  marginRight: Length | 'auto'
  marginTop: Length | 'auto'
  maxHeight: Length | 'auto'
  maxWidth: Length | 'auto'
  minHeight: Length | 'auto'
  minWidth: Length | 'auto'
  /**
   * How an `<Image>` fills a box that is not its shape. `contain`, which is what it does unless
   * told, shows all of it; `cover` fills the box and crops what does not fit; `fill` stretches
   * it; `none` keeps its own size, from the top left corner, and crops the rest; and
   * `scale-down` is `none` for an image that fits and `contain` for one that does not.
   */
  objectFit: 'contain' | 'cover' | 'fill' | 'none' | 'scale-down'
  opacity: number
  overflow: Overflow
  overflowX: Overflow
  overflowY: Overflow
  padding: Length
  paddingBlock: Length
  paddingBottom: Length
  paddingInline: Length
  paddingLeft: Length
  paddingRight: Length
  paddingTop: Length
  position: 'relative' | 'absolute'
  right: Length | 'auto'
  rowGap: Length
  /**
   * A view whose `overflow` is `scroll` shows a thumb over its content while the pointer is on
   * it. A length keeps that much space free of content beside it, and `none` hides the thumb.
   */
  scrollbarWidth: AbsoluteLength | 'none'
  textAlign: 'left' | 'center' | 'right'
  textDecorationColor: Color
  textDecorationLine: 'none' | 'underline' | 'line-through'
  /** `wavy` applies to underlines only. */
  textDecorationStyle: 'solid' | 'wavy'
  /** In pixels. */
  textDecorationThickness: number
  /** `ellipsis` cuts with "…". Any other string is the text to cut with, as in CSS. */
  textOverflow: 'clip' | 'ellipsis' | (string & {})
  /** Which part of the text is cut. Not in CSS. Defaults to `end`. */
  textOverflowPosition: 'start' | 'middle' | 'end'
  top: Length | 'auto'
  visibility: 'visible' | 'hidden'
  whiteSpace: 'normal' | 'nowrap'
  width: Length | 'auto'
  /**
   * Paints the element over everything without a `zIndex`, and over those with a lower one,
   * wherever it is in the tree. A whole number, 0 or more.
   *
   * Being in front, it takes the pointer from what is under it: those views are not hovered
   * and hear no press, click or move while the pointer is on it, the views it is inside
   * included. The wheel still scrolls a view under it.
   *
   * It is not quite CSS's: the order is across the whole window rather than within a parent,
   * an ancestor's `overflow` no longer clips the element, and it cannot be set under a state
   * such as `:hover`.
   */
  zIndex: number | 'auto'
}

/**
 * Window-width breakpoints, in pixels. Add your own names by augmenting this interface
 * and passing the same names to `<App breakpoints>`:
 *
 * ```ts
 * declare module '@react-gpui/core' {
 *   interface Breakpoints { tablet: number }
 * }
 * ```
 */
export interface Breakpoints {
  '2xl': number
  lg: number
  md: number
  sm: number
  xl: number
}

const pseudo = {
  ':hover': 'hover',
  ':active': 'active',
  ':focus': 'focus',
  ':focus-visible': 'focusVisible',
  ':focus-within': 'focusWithin',
  ':disabled': 'disabled',
  // Not CSS's either: the pointer is on, or a button is held on, the nearest `<View group>`
  // this is inside. GPUI's `group_hover` and `group_active`. With a name, as `GroupState` is,
  // it is the nearest `<View group="name">`.
  ':group-hover': 'groupHover',
  ':group-active': 'groupActive',
  // The same while something is dragged over that group. GPUI's `group_drag_over`.
  ':group-drag-over': 'groupDragOver',
  // Not CSS's: any `<View>`, while something is dragged over it. GPUI's `drag_over`. GPUI knows
  // of a drag over a view only once text is laid out, so no drag state here changes text.
  ':drag-over': 'dragOver',
  // The same for a `<View>` with an `onDrop` or an `onDropFiles`, told apart: something it would
  // take, or something it would not. These two override `:drag-over`, in whatever order a style
  // names them.
  ':drag-accept': 'dragAccept',
  ':drag-reject': 'dragReject',
  // Not CSS's: a `<View>` from the right press that called its `onContextMenu`, for as long as
  // the menu it opened is there.
  ':context-menu': 'contextMenu',
} as const

export type PseudoClass = keyof typeof pseudo

/** What the pointer does to the nearest `<View group="name">` around a view. */
export type GroupState = `:group-${'hover' | 'active' | 'drag-over'}(${string})`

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
  | ({
      default?: Conditional<T>
    } & {
      [K in
        | PseudoClass
        | GroupState
        | keyof Breakpoints
        | MediaQuery]?: Conditional<T>
    })

export type Style = {
  [K in keyof StyleProperties]?: Conditional<StyleProperties[K]>
}

/** A style, or a list of them merged left to right. Falsy entries are skipped. */
export type StyleProp =
  | Style
  | SheetStyle
  | false
  | null
  | undefined
  | StyleProp[]

// --- StyleSheet ---

/**
 * What a style in a `StyleSheet` can depend on. It belongs to a window, so two windows of one
 * app can differ.
 */
export interface Runtime {
  platform: 'linux' | 'macos' | 'windows'
  /** The system's appearance. */
  theme: 'dark' | 'light'
  window: {
    /** Whether this is the window in front, the one the keyboard goes to. */
    active: boolean
    fullscreen: boolean
    height: number
    /**
     * The box around the window's close, minimize and zoom buttons where they sit over its
     * content, in pixels from the window's top left corner, for a title bar of your own to keep
     * clear of. It is `null` where there is nothing to keep clear of: on Windows and Linux, in
     * a window without `titlebarTransparent`, in full screen, and until the window has opened.
     * A component reads the same from `useTrafficLights()`.
     */
    trafficLights: {
      height: number
      width: number
      x: number
      y: number
    } | null
    width: number
  }
}

const RESOLVE: unique symbol = Symbol('resolve')

/**
 * A style from `StyleSheet.create`. react-gpui works it out where it is used, for the window it
 * is in, so it cannot be read or spread. To add to one, put both in a `style` list.
 */
export interface SheetStyle {
  readonly [RESOLVE]: (runtime: Runtime) => Style | undefined
}

type Sheet = Record<string, Style | ((...args: never[]) => Style)>

/** A `StyleSheet`: each style as it was written, an object or a function of your own arguments. */
export type Styles<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => unknown
    ? (...args: A) => SheetStyle
    : SheetStyle
}

export const StyleSheet = {
  /**
   * Styles by name, as an object or as a function of the runtime:
   *
   * ```ts
   * const styles = StyleSheet.create((runtime) => ({
   *   main: { backgroundColor: runtime.theme === 'dark' ? 'black' : 'white' },
   *   button: (selected: boolean) => ({ opacity: selected ? 1 : 0.5 }),
   * }))
   *
   * <View style={styles.main} />
   * <View style={styles.button(true)} />
   * ```
   *
   * When the runtime changes, say the system turns dark, the styles follow without the
   * components that use them rendering again. For the window's width, a breakpoint condition
   * such as `{ default: 8, md: 16 }` is cheaper: it never runs JavaScript.
   */
  create<T extends Sheet>(styles: T | ((runtime: Runtime) => T)): Styles<T> {
    // A window gets a new runtime object whenever its runtime changes, so one sheet per object.
    const made = new WeakMap<Runtime, T>()

    const at = (runtime: Runtime) => {
      if (typeof styles !== 'function') {
        return styles
      }

      let sheet = made.get(runtime)

      if (!sheet) {
        sheet = styles(runtime)
        made.set(runtime, sheet)
      }

      return sheet
    }

    const pick = (key: string, args: never[]): SheetStyle => ({
      [RESOLVE]: (runtime) => {
        const entry = at(runtime)[key]

        return typeof entry === 'function' ? entry(...args) : entry
      },
    })

    // The names are not known until the function has run, so each is looked up when it is used.
    return new Proxy(
      {},
      {
        get: (_, key) =>
          typeof key === 'string'
            ? Object.assign(
                (...args: never[]) => pick(key, args),
                pick(key, [])
              )
            : undefined,
      }
    ) as Styles<T>
  },
}

// --- Normalising for the host ---

export const defaultBreakpoints: Breakpoints = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  '2xl': 1536,
}

let breakpoints: Record<string, number> = {
  ...defaultBreakpoints,
}

export function setBreakpoints(custom?: Partial<Breakpoints>) {
  breakpoints = {
    ...defaultBreakpoints,
    ...custom,
  }
}

/** One group of declarations and the condition they apply under. This is the shape the host reads. */
interface Rule {
  d: Record<string, unknown>
  s?: string
  w?: number
}

const colors = new Set([
  'backgroundColor',
  'borderColor',
  'color',
  'textDecorationColor',
])

function flatten(
  style: StyleProp,
  into: Record<string, unknown>,
  runtime: () => Runtime
) {
  if (!style) {
    return
  }

  if (Array.isArray(style)) {
    for (const item of style) {
      flatten(item, into, runtime)
    }
  } else if (RESOLVE in style) {
    const resolved = style[RESOLVE](runtime())

    flatten(resolved, into, runtime)
  } else {
    Object.assign(into, style)
  }
}

function value(property: string, input: unknown): unknown {
  if (colors.has(property)) {
    return parseColor(input as string)
  }

  if (property === 'boxShadow') {
    return [input].flat().map((shadow) => ({
      ...(shadow as Shadow),
      color: parseColor((shadow as Shadow).color),
    }))
  }

  if (property === 'backgroundImage') {
    const image = input as BackgroundImage

    return image.type === 'linear-gradient'
      ? {
          ...image,
          colors: image.colors.map(parseColor),
        }
      : {
          ...image,
          color: parseColor(image.color),
        }
  }

  if (property === 'zIndex') {
    if (
      input !== 'auto' &&
      !(Number.isInteger(input) && (input as number) >= 0)
    ) {
      throw new Error(
        `react-gpui: zIndex must be "auto" or a whole number, 0 or more, not ${input}`
      )
    }

    return input
  }

  if (property === 'fontFamily') {
    return (input as string)
      .split(',')
      .map((family) => family.replace(QUOTES, ''))
  }

  if (property === 'fontFeatureSettings') {
    return fontFeatures(input as string)
  }

  return input
}

const QUOTES = /^\s*["']?|["']?\s*$/gu
const FEATURE = /^["'](?<tag>[\w ]{4})["'](?:\s+(?<setting>on|off|\d+))?$/u

/** `'"tnum", "liga" 0'` as `[["tnum", 1], ["liga", 0]]`. */
function fontFeatures(input: string): [string, number][] {
  if (input.trim() === 'normal') {
    return []
  }

  return input.split(',').map((feature) => {
    const { tag, setting = 'on' } = FEATURE.exec(feature.trim())?.groups ?? {}

    if (!tag) {
      throw new Error(
        `react-gpui: "${input}" is not a fontFeatureSettings value`
      )
    }

    return [
      tag,
      {
        on: 1,
        off: 0,
      }[setting] ?? Number(setting),
    ]
  })
}

function isConditions(
  property: string,
  input: unknown
): input is Record<string, unknown> {
  return (
    typeof input === 'object' &&
    input !== null &&
    !Array.isArray(input) &&
    !(property === 'boxShadow' && 'color' in input) &&
    !(property === 'backgroundImage' && 'type' in input)
  )
}

const MEDIA = /^@media \(min-width: (?<width>[\d.]+)px\)$/u
const GROUP =
  /^(?<state>:group-(?:hover|active|drag-over))\((?<name>[^()]+)\)$/u

/** The state and minimum window width that a condition narrows a declaration to. */
function narrow(
  property: string,
  condition: string,
  state?: string,
  width?: number
): [state?: string, width?: number] {
  if (condition === 'default') {
    return [state, width]
  }
  if (condition in pseudo) {
    return [pseudo[condition as PseudoClass], width]
  }
  if (condition in breakpoints) {
    return [state, breakpoints[condition]]
  }

  const group = GROUP.exec(condition)?.groups

  if (group) {
    return [`${pseudo[group.state as PseudoClass]}:${group.name}`, width]
  }

  const media = MEDIA.exec(condition)?.groups

  if (!media) {
    throw new Error(
      `react-gpui: unknown style condition "${condition}" on ${property}`
    )
  }

  return [state, Number(media.width)]
}

/** `runtime` is asked for only when the style has a `StyleSheet` style in it. */
export function normalizeStyle(
  style: StyleProp,
  runtime: () => Runtime
): Rule[] {
  const flat: Record<string, unknown> = {}
  const rules = new Map<string, Rule>()

  flatten(style, flat, runtime)

  const add = (
    property: string,
    input: unknown,
    state?: string,
    width?: number
  ) => {
    if (input === undefined || input === null) {
      return
    }

    if (!isConditions(property, input)) {
      // The host decides what paints last before it knows what the pointer is over.
      if (property === 'zIndex' && state) {
        throw new Error(`react-gpui: zIndex cannot depend on :${state}`)
      }

      const key = `${state ?? ''}/${width ?? 0}`
      const rule = rules.get(key) ?? {
        s: state,
        w: width,
        d: {},
      }

      rule.d[property] = value(property, input)
      rules.set(key, rule)

      return
    }

    for (const [condition, inner] of Object.entries(input)) {
      add(property, inner, ...narrow(property, condition, state, width))
    }
  }

  for (const [property, input] of Object.entries(flat)) {
    add(property, input)
  }

  // GPUI has one place on a view for a group's hover, and one for a group's press. The host
  // keeps one for a group's drag too.
  const followed: Record<string, string> = {}

  for (const { s: state } of rules.values()) {
    const [kind, name = ''] = state?.split(':') ?? []

    if (kind?.startsWith('group')) {
      if ((followed[kind] ?? name) !== name) {
        throw new Error(
          `react-gpui: one style cannot follow two groups for ${Object.keys(pseudo).find((key) => pseudo[key as PseudoClass] === kind)}. Put a view inside it for the second.`
        )
      }

      followed[kind] = name
    }
  }

  // The host applies rules in order, so narrower breakpoints go first and wider ones override them.
  return [...rules.values()].sort((a, b) => (a.w ?? 0) - (b.w ?? 0))
}

/** The two ends of an `animation` or a `spring`. */
export interface Motion {
  /**
   * The styles it starts from. A property only `to` names starts from the view's own style.
   * Plain values: no `:hover`, no breakpoints.
   */
  from?: Style
  /** The styles it goes to. A property only `from` names goes to the view's own style. */
  to?: Style
}

/** What a style says with no state and at any width. */
const plain = (rules: Rule[]) =>
  Object.assign(
    {},
    ...rules.filter((rule) => !(rule.s || rule.w)).map((rule) => rule.d)
  ) as Rule['d']

/**
 * An `animation` or a `spring` as the host takes it: both ends naming the same properties, each
 * with a value. An end that leaves a property out has what the view was left with: its own
 * style, or in a list of animations what the one before went to, which is kept by the ones
 * after. A property that is then still on one side alone is an error, as nothing can be gone
 * to or from.
 */
export function normalizeMotion<M extends Motion>(
  name: string,
  motion: M | M[],
  own: Rule[],
  runtime: () => Runtime
) {
  const held = plain(own)
  const moved = new Set<string>()
  const step = ({ from, to, ...rest }: M) => {
    const [start, end] = [from, to].map((side) => {
      const rules = normalizeStyle(side, runtime)

      if (rules.some((rule) => rule.s || rule.w)) {
        throw new Error(
          `react-gpui: the styles of \`${name}\` take no conditions. Give each property one value.`
        )
      }

      return plain(rules)
    })
    const ends = {
      from: {} as Rule['d'],
      to: {} as Rule['d'],
    }

    for (const property of new Set([
      ...moved,
      ...Object.keys(start),
      ...Object.keys(end),
    ])) {
      ends.from[property] = start[property] ?? held[property]
      ends.to[property] = end[property] ?? held[property]

      if (
        ends.from[property] === undefined ||
        ends.to[property] === undefined
      ) {
        throw new Error(
          `react-gpui: \`${name}\` has nothing to take ${property} ${ends.from[property] === undefined ? 'from' : 'to'}. Give it in the view's own style, or on both sides.`
        )
      }

      held[property] = ends.to[property]
      moved.add(property)
    }

    return {
      ...rest,
      ...ends,
    }
  }

  return Array.isArray(motion) ? motion.map(step) : step(motion)
}

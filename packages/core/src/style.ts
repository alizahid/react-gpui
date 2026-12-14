import type { StyleFields } from './style.gen'
import { fields } from './style.gen'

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
 * color: { default: '#00f', ':hover': '#f00', md: '#0f0' }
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
    } & {
      // A value with fields is not a value per condition, so one that leaves a field out is an
      // error and not a set of conditions with none given.
      [K in FieldOf<T>]?: never
    })

type FieldOf<T> = T extends readonly unknown[]
  ? never
  : T extends object
    ? keyof T
    : never

/**
 * A style is GPUI's own, laid flat: its fields by their names in camelCase, or by CSS's where
 * that is the better name, with its values, an enum's names in kebab-case. The types are
 * generated from GPUI. A bare number is a length in pixels.
 *
 * ```ts
 * { padding: 8, width: '50%', flexDirection: 'row', fontSize: 14, cursor: 'pointing-hand' }
 * ```
 */
export type Style = {
  [K in keyof StyleFields]?: Conditional<StyleFields[K]>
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
   *   main: { background: runtime.theme === 'dark' ? '#000' : '#fff' },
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

/** A style, as GPUI reads one, and the condition it applies under. This is what the host reads. */
interface Rule {
  d: Record<string, unknown>
  s?: string
  w?: number
}

type Fields = Record<string, unknown>

const UPPER = /[A-Z]/gu
const WORD = /(?:^|-)(?<letter>[a-z])/gu

const snake = (name: string) =>
  name.replace(UPPER, (letter) => `_${letter.toLowerCase()}`)

/** A name as GPUI has it: `row-reverse` is `RowReverse`, and `truncateStart` `TruncateStart`. */
const pascal = (name: string) =>
  name.replace(WORD, (_, letter: string) => letter.toUpperCase())

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether this is a value per condition, `{ default: 8, md: 16 }`, and not a value with fields. */
function isConditions(input: unknown): input is Fields {
  const names = isFields(input) ? Object.keys(input) : []

  return (
    names.length > 0 &&
    names.every(
      (name) =>
        name === 'default' ||
        name.startsWith(':') ||
        name.startsWith('@media') ||
        name in breakpoints
    )
  )
}

/**
 * A value as GPUI reads it, by its form in `style.gen.ts`: a number as pixels where it is a
 * length, the name of one of an enum's as GPUI spells it, and the names of fields in
 * snake_case. The rest is GPUI's already.
 */
function wire(value: unknown, form: unknown): unknown {
  if (value === null || value === undefined || !form) {
    return value
  }
  if (form === 'px') {
    return typeof value === 'number' ? `${value}px` : value
  }
  if (form === 'name') {
    // A name that holds a value is a field: `{ truncate: '…' }`.
    return typeof value === 'string'
      ? pascal(value)
      : Object.fromEntries(
          Object.entries(value).map(([name, held]) => [pascal(name), held])
        )
  }
  if (Array.isArray(form)) {
    return (value as unknown[]).map((item) => wire(item, form[0]))
  }

  return Object.fromEntries(
    Object.entries(value).map(([name, inner]) => [
      snake(name),
      wire(inner, (form as Fields)[name]),
    ])
  )
}

/** GPUI's `grid_cols` and `grid_rows`: a number is that many equal tracks. */
const tracks = (value: unknown) =>
  typeof value === 'number'
    ? {
        minSize: 'zero',
        repeat: value,
      }
    : value

/** The values written shorter than GPUI has them, each as GPUI's own helper makes it. */
const shorter: Record<string, (value: never, path: string) => unknown> = {
  // GPUI's `flex_1`.
  flex: (_, path) => (path === 'flex_basis' ? '0%' : 1),
  // GPUI's is a tag and a number each. A tag alone is that feature on.
  fontFeatureSettings: (features: (string | [string, number])[]) =>
    Object.fromEntries(
      features.map((feature) =>
        typeof feature === 'string' ? [feature, 1] : feature
      )
    ),
  gridColumns: tracks,
  gridRows: tracks,
}

const AUTO = {
  end: 'Auto',
  start: 'Auto',
}

/** A style's keys as the fields of GPUI's they set, which is what the host reads. */
function declare(flat: Fields): Fields {
  const out: Record<string, Fields> = {}
  // What sets more fields goes first, so that `paddingTop` is over `padding` however written.
  const order = Object.keys(flat).sort(
    (a, b) => (fields[b]?.length ?? 2) - (fields[a]?.length ?? 2)
  )

  for (const property of order) {
    const [form, ...paths] = fields[property] ?? [0, snake(property)]

    for (const path of paths) {
      const value = wire(
        shorter[property]?.(flat[property] as never, path) ?? flat[property],
        form
      )
      const [first, second] = path.split('.')

      if (second) {
        out[first] ??= {}
        out[first][second] = value
      } else {
        out[first] = value as Fields
      }
    }
  }

  // GPUI's `grid_location_mut`: what is not given of a place in a grid is left to the grid.
  if (out.grid_location) {
    const { column, row } = out.grid_location as Record<string, Fields>

    out.grid_location = {
      column: {
        ...AUTO,
        ...column,
      },
      row: {
        ...AUTO,
        ...row,
      },
    }
  }

  return out
}

function flatten(style: StyleProp, into: Fields, runtime: () => Runtime) {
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
  const flat: Fields = {}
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

    if (!isConditions(input)) {
      const key = `${state ?? ''}/${width ?? 0}`
      const rule = rules.get(key) ?? {
        s: state,
        w: width,
        d: {},
      }

      rule.d[property] = input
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
  return [...rules.values()]
    .map((rule) => ({
      ...rule,
      d: declare(rule.d),
    }))
    .sort((a, b) => (a.w ?? 0) - (b.w ?? 0))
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

/** Every value in a style the host reads, by where it is: `size.width`. */
function leaves(value: Fields, into: Fields = {}, at = ''): Fields {
  for (const [name, inner] of Object.entries(value)) {
    if (isFields(inner)) {
      leaves(inner, into, `${at}${name}.`)
    } else {
      into[`${at}${name}`] = inner
    }
  }

  return into
}

/** And back. */
function nest(flat: Fields): Fields {
  const out: Fields = {}

  for (const [path, value] of Object.entries(flat)) {
    const names = path.split('.')
    const last = names.pop() as string
    let at = out

    for (const name of names) {
      at[name] ??= {}
      at = at[name] as Fields
    }

    at[last] = value
  }

  return out
}

/** The key that sets one field of GPUI's, to say which a motion is missing. */
const keyOf = (path: string) =>
  Object.keys(fields).find(
    (key) => fields[key].length === 2 && fields[key][1] === path
  ) ?? path

/** What a style says with no state and at any width, value by value. */
const plain = (rules: Rule[]) =>
  Object.assign(
    {},
    ...rules.filter((rule) => !(rule.s || rule.w)).map((rule) => leaves(rule.d))
  ) as Fields

/**
 * An `animation` or a `spring` as the host takes it: both ends holding the same values, each
 * with one to go from and one to go to. An end that leaves a value out has what the view was
 * left with: its own style, or in a list of animations what the one before went to, which is
 * kept by the ones after. A value that is then still on one side alone is an error, as
 * nothing can be gone to or from.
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
      from: {} as Fields,
      to: {} as Fields,
    }

    for (const path of new Set([
      ...moved,
      ...Object.keys(start),
      ...Object.keys(end),
    ])) {
      ends.from[path] = start[path] ?? held[path]
      ends.to[path] = end[path] ?? held[path]

      if (ends.from[path] === undefined || ends.to[path] === undefined) {
        throw new Error(
          `react-gpui: \`${name}\` has nothing to take ${keyOf(path)} ${ends.from[path] === undefined ? 'from' : 'to'}. Give it in the view's own style, or on both sides.`
        )
      }

      held[path] = ends.to[path]
      moved.add(path)
    }

    return {
      ...rest,
      from: nest(ends.from),
      to: nest(ends.to),
    }
  }

  return Array.isArray(motion) ? motion.map(step) : step(motion)
}

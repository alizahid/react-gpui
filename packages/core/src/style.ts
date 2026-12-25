import { call } from './host'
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
  /** @default 1536 */
  '2xl': number
  /** @default 1024 */
  lg: number
  /** @default 768 */
  md: number
  /** @default 640 */
  sm: number
  /** @default 1280 */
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

/**
 * What a component of a package is in, such as a checkbox that is checked: each is a prop of it
 * that is `true`. More than one can hold, and then the one further down here wins.
 */
const flags = {
  ':open': 'open',
  ':outside': 'outside',
  ':today': 'today',
  ':in-range': 'inRange',
  ':checked': 'checked',
  ':indeterminate': 'indeterminate',
  ':pressed': 'pressed',
  ':selected': 'selected',
  ':highlighted': 'highlighted',
  ':dragging': 'dragging',
  ':entering': 'entering',
  ':exiting': 'exiting',
  ':invalid': 'invalid',
} as const

const FLAGS: string[] = Object.values(flags)

export type PseudoClass = keyof typeof flags | keyof typeof pseudo

/** What the pointer does to the nearest `<View group="name">` around a view. */
export type GroupState = `:group-${'hover' | 'active' | 'drag-over'}(${string})`

export type MediaQuery = `@media (min-width: ${number}px)`

/** A system an app runs on. */
export type Platform = 'linux' | 'macos' | 'windows'

let system: Platform | undefined

/** The system the app is on. The host is asked once, the first time something depends on it. */
export function currentPlatform() {
  system ??= call<{
    platform: Platform
  }>('runtime').platform

  return system
}

/**
 * A value, or a value per condition in StyleX syntax:
 *
 * ```ts
 * color: { default: '#00f', ':hover': '#f00', md: '#0f0' }
 * ```
 *
 * Breakpoints are minimum window widths; the widest one that matches wins. A system's name,
 * `macos`, `windows` or `linux`, is the value on that system, in place of `default`:
 *
 * ```ts
 * height: { default: 40, macos: 28 }
 * ```
 */
export type Conditional<T> =
  | T
  | ({
      default?: Conditional<T>
    } & {
      [K in
        | PseudoClass
        | GroupState
        | Platform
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
 * A style is read once for the object it is, so make a new one to change it, as with any prop.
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
  Style | SheetStyle | false | null | undefined | StyleProp[]

// --- StyleSheet ---

/**
 * What a style in a `StyleSheet` can depend on. It belongs to a window, so two windows of one
 * app can differ.
 */
export interface Runtime {
  platform: Platform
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

const defaultBreakpoints = {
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
  // What a name narrows a style to has changed, so the rules worked out before are no use.
  seen = new WeakMap()
}

/** A style, as GPUI reads one, and the condition it applies under. This is what the host reads. */
export interface Rule {
  d: Record<string, unknown>
  /** The props that have to be `true`, by name and in order. */
  is?: string[]
  s?: string
  w?: number
}

type Fields = Record<string, unknown>

const PLATFORMS: Record<Platform, true> = {
  linux: true,
  macos: true,
  windows: true,
}

const UPPER = /[A-Z]/gu
const WORD = /(?:^|-)(?<letter>[a-z])/gu

/** A function of a name, worked out once for each name: a style has few, and has them often. */
function once(convert: (name: string) => string) {
  const known = new Map<string, string>()

  return (name: string) => {
    let converted = known.get(name)

    if (converted === undefined) {
      converted = convert(name)
      known.set(name, converted)
    }

    return converted
  }
}

const snake = once((name) =>
  name.replace(UPPER, (letter) => `_${letter.toLowerCase()}`)
)

/** A name as GPUI has it: `row-reverse` is `RowReverse`, and `truncateStart` `TruncateStart`. */
const pascal = once((name) =>
  name.replace(WORD, (_, letter: string) => letter.toUpperCase())
)

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether this is a value per condition, `{ default: 8, md: 16 }`, and not a value with fields. */
function isConditions(input: unknown): input is Fields {
  if (!isFields(input)) {
    return false
  }

  const names = Object.keys(input)

  for (const name of names) {
    if (
      !(
        name === 'default' ||
        name.startsWith(':') ||
        name.startsWith('@media') ||
        name in PLATFORMS ||
        name in breakpoints
      )
    ) {
      return false
    }
  }

  return names.length > 0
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

/** What a key sets: the form of its value, and the fields of GPUI's, each as where it is. */
interface Key {
  form: unknown
  short?: (value: never, path: string) => unknown
  targets: {
    first: string
    path: string
    second?: string
  }[]
}

const keys = new Map<string, Key>()

for (const [name, [form, ...paths]] of Object.entries(fields)) {
  keys.set(name, {
    form,
    short: shorter[name],
    targets: paths.map((path) => {
      const [first, second] = path.split('.')

      return {
        first,
        path,
        second,
      }
    }),
  })
}

/** A key that is not in the table is a field of GPUI's by its own name. */
function keyOf(name: string) {
  let key = keys.get(name)

  if (!key) {
    key = {
      form: 0,
      targets: [
        {
          first: snake(name),
          path: snake(name),
        },
      ],
    }
    keys.set(name, key)
  }

  return key
}

function set(out: Record<string, Fields>, key: Key, written: unknown) {
  const { form, short, targets } = key
  const plain = short ? undefined : wire(written, form)

  for (const target of targets) {
    const value = short
      ? wire(short(written as never, target.path), form)
      : plain
    const { first, second } = target

    if (second) {
      const inside = out[first]

      if (inside) {
        inside[second] = value
      } else {
        out[first] = {
          [second]: value,
        }
      }
    } else {
      out[first] = value as Fields
    }
  }
}

/** A style's keys as the fields of GPUI's they set, which is what the host reads. */
function declare(flat: Fields): Fields {
  const out: Record<string, Fields> = {}
  const names = Object.keys(flat)
  let wide: string[] | undefined

  // What sets more fields goes first, so that `paddingTop` is over `padding` however written.
  for (const name of names) {
    if (keyOf(name).targets.length > 1) {
      wide ??= []
      wide.push(name)
    }
  }

  if (wide) {
    if (wide.length > 1) {
      wide.sort((a, b) => keyOf(b).targets.length - keyOf(a).targets.length)
    }

    for (const name of wide) {
      set(out, keyOf(name), flat[name])
    }
  }

  for (const name of names) {
    const key = keyOf(name)

    if (key.targets.length === 1) {
      set(out, key, flat[name])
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

/** What a declaration is narrowed to: a state, a minimum window width and the props it needs. */
type Under = [state?: string, width?: number, is?: string[]]

const NOTHING: Under = []

/** What a condition narrows a declaration to, inside what it is narrowed to already. */
function narrow(property: string, condition: string, under: Under): Under {
  const [state, width, is] = under

  if (condition === 'default') {
    return under
  }
  if (condition in pseudo) {
    return [pseudo[condition as keyof typeof pseudo], width, is]
  }
  if (condition in flags) {
    const names = new Set(is).add(flags[condition as keyof typeof flags])

    return [state, width, [...names].sort()]
  }
  if (condition in breakpoints) {
    return [state, breakpoints[condition], is]
  }

  const group = GROUP.exec(condition)?.groups

  if (group) {
    const kind = pseudo[group.state as keyof typeof pseudo]

    return [`${kind}:${group.name}`, width, is]
  }

  const media = MEDIA.exec(condition)?.groups

  if (!media) {
    throw new Error(
      `react-gpui: unknown style condition "${condition}" on ${property}`
    )
  }

  return [state, Number(media.width), is]
}

/**
 * The rules of the styles that have been seen, by the object each one is. A style that is used
 * again, one kept outside a component or one of a `StyleSheet`, costs a lookup.
 */
let seen = new WeakMap<object, Rule[]>()

/** `runtime` is asked for only when the style has a `StyleSheet` style in it. */
export function normalizeStyle(
  style: StyleProp,
  runtime: () => Runtime
): Rule[] {
  if (!style) {
    return []
  }
  if (Array.isArray(style)) {
    const flat: Fields = {}

    flatten(style, flat, runtime)

    return rulesOf(flat)
  }
  if (RESOLVE in style) {
    return normalizeStyle(style[RESOLVE](runtime()), runtime)
  }

  let rules = seen.get(style)

  if (!rules) {
    rules = rulesOf(style)
    seen.set(style, rules)
  }

  return rules
}

function rulesOf(flat: Fields): Rule[] {
  const rules: Rule[] = []
  // The rule with no condition, which is all most styles have, and the rest by their conditions.
  let base: Rule | undefined
  let narrowed: Map<string, Rule> | undefined

  /** Each value of a value per condition, under what its condition narrows it to. */
  const each = (property: string, input: Fields, under: Under) => {
    let systems = false

    for (const condition of Object.keys(input)) {
      if (condition in PLATFORMS) {
        systems = true
      } else {
        add(property, input[condition], narrow(property, condition, under))
      }
    }

    // The value for this system goes last, so that it is the one kept whatever order the
    // style names its conditions in. The values for the other systems are left out.
    if (systems) {
      add(property, input[currentPlatform()], under)
    }
  }

  const add = (property: string, input: unknown, under: Under) => {
    if (input === undefined || input === null) {
      return
    }

    if (typeof input === 'object' && isConditions(input)) {
      each(property, input, under)

      return
    }

    const [state, width, is] = under
    const key = state || width || is ? `${state}/${width}/${is}` : undefined
    let rule = key ? narrowed?.get(key) : base

    if (!rule) {
      rule = {
        is,
        s: state,
        w: width,
        d: {},
      }
      rules.push(rule)

      if (key) {
        narrowed ??= new Map()
        narrowed.set(key, rule)
      } else {
        base = rule
      }
    }

    rule.d[property] = input
  }

  for (const property of Object.keys(flat)) {
    add(property, flat[property], NOTHING)
  }

  for (const rule of rules) {
    rule.d = declare(rule.d)
  }

  if (!narrowed) {
    return rules
  }

  // GPUI has one place on a view for a group's hover, and one for a group's press. The host
  // keeps one for a group's drag too.
  const followed: Record<string, string> = {}

  for (const { s: state } of rules) {
    const [kind, name = ''] = state?.split(':') ?? []

    if (kind?.startsWith('group')) {
      if ((followed[kind] ?? name) !== name) {
        throw new Error(
          `react-gpui: one style cannot follow two groups for ${Object.keys(pseudo).find((key) => pseudo[key as keyof typeof pseudo] === kind)}. Put a view inside it for the second.`
        )
      }

      followed[kind] = name
    }
  }

  // The host applies rules in order, so narrower breakpoints go first and wider ones override
  // them. What a component is in goes over both, and two things it is in over either.
  return rules.sort((a, b) => weight(a) - weight(b) || (a.w ?? 0) - (b.w ?? 0))
}

/** Where a rule goes by what a component has to be in for it: each state is over all before it. */
const weight = ({ is }: Rule) =>
  is?.reduce((sum, name) => sum + 2 ** FLAGS.indexOf(name), 0) ?? 0

const isPlain = (rule: Rule) => !(rule.s || rule.w || rule.is)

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
const nameOf = (path: string) =>
  Object.keys(fields).find(
    (key) => fields[key].length === 2 && fields[key][1] === path
  ) ?? path

/** What a style says with no state and at any width, value by value. */
const plain = (rules: Rule[]) =>
  Object.assign(
    {},
    ...rules.filter(isPlain).map((rule) => leaves(rule.d))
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

      if (!rules.every(isPlain)) {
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
          `react-gpui: \`${name}\` has nothing to take ${nameOf(path)} ${ends.from[path] === undefined ? 'from' : 'to'}. Give it in the view's own style, or on both sides.`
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

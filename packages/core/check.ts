// The package's self-check: `bun run test`. It runs in Bun, so it covers the logic, not the host.

import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'bun'
import schema from './app.schema.json' with { type: 'json' }
import type { Config } from './bin/app'
import {
  config,
  desktop,
  document,
  info,
  plist,
  publicEnv,
  signer,
  slugOf,
  windowed,
  wrong,
} from './bin/app'
import { licenses } from './bin/licenses'
import { AppState, removeWindow, setWindowActive } from './src/app-state'
import { linearColorStop, linearGradient } from './src/background'
import { deviceIntl } from './src/intl'
import type { RowsEvent } from './src/rows'
import { around, begin, hear, kept } from './src/rows'
import type { Runtime } from './src/style'
import { normalizeMotion, normalizeStyle, StyleSheet } from './src/style'
import { currentTheme, setSystemTheme, setTheme, subscribe } from './src/theme'

const ELSEWHERE = /inside <Window id="main">/u
const HIDDEN = /\["hidden",\d+,true\]/u

// Conditions nest, and rules come out narrowest breakpoint first.
const rules = normalizeStyle({
  borderColor: {
    default: '#fff',
    ':hover': '#000',
    md: {
      default: '#f00',
      ':hover': '#0f0',
    },
    '@media (min-width: 900px)': '#00f',
  },
})

assert.deepEqual(
  rules.map((rule) => [rule.s, rule.w, rule.d.border_color]),
  [
    [undefined, undefined, '#fff'],
    ['hover', undefined, '#000'],
    [undefined, 768, '#f00'],
    ['hover', 768, '#0f0'],
    [undefined, 900, '#00f'],
  ]
)

// What a component is in goes over the breakpoints, whatever order a style has them in. Two of
// those together are one rule, whichever is written inside the other, and go over either.
assert.deepEqual(
  normalizeStyle({
    opacity: {
      ':invalid': 6,
      ':selected': {
        default: 4,
        ':checked': 5,
      },
      ':checked': {
        default: 1,
        ':hover': 2,
        lg: 3,
        ':selected': 5,
      },
      md: 0,
    },
  }).map((rule) => [rule.is, rule.s, rule.w, rule.d.opacity]),
  [
    [undefined, undefined, 768, 0],
    [['checked'], undefined, undefined, 1],
    [['checked'], 'hover', undefined, 2],
    [['checked'], undefined, 1024, 3],
    [['selected'], undefined, undefined, 4],
    [['checked', 'selected'], undefined, undefined, 5],
    [['invalid'], undefined, undefined, 6],
  ]
)

const all = (value: unknown) => ({
  top: value,
  right: value,
  bottom: value,
  left: value,
})
const gradient = linearGradient(
  90,
  linearColorStop('#f00', 0),
  linearColorStop('#00f', 1)
)

// A length that is none, as a division by zero makes, is as if it was not given.
assert.equal(
  JSON.stringify(
    normalizeStyle({
      height: Number.POSITIVE_INFINITY,
      top: Number.NaN,
      width: 8,
    })
  ),
  '[{"d":{"size":{"width":"8px"},"inset":{}}}]'
)

// A style goes to the host as GPUI reads one: each key in the field of GPUI's it sets, a number
// as pixels where it is a length, and the names of an enum's as GPUI spells them.
assert.deepEqual(
  normalizeStyle({
    background: {
      default: gradient,
    },
    borderRadius: 6,
    boxShadow: [
      {
        blurRadius: 4,
        color: '#000',
        inset: true,
        offset: {
          x: 2,
          y: 2,
        },
        spreadRadius: 0,
      },
    ],
    cursor: 'pointing-hand',
    flex: 1,
    flexDirection: 'row-reverse',
    fontFeatureSettings: ['tnum', ['ss01', 2]],
    fontSize: 14,
    gridColumns: 3,
    gridColumn: {
      end: {
        span: 2,
      },
      start: 'auto',
    },
    gridRows: {
      minSize: 'min-content',
      repeat: 2,
    },
    padding: {
      default: 8,
      md: '1rem',
    },
    paddingTop: 0,
    paddingX: 4,
    textOverflow: {
      truncateMiddle: '…',
    },
    underline: {
      thickness: 1,
      wavy: false,
    },
    width: '50%',
  }),
  [
    {
      is: undefined,
      s: undefined,
      w: undefined,
      d: {
        background: gradient,
        box_shadow: [
          {
            blur_radius: 4,
            color: '#000',
            inset: true,
            offset: {
              x: 2,
              y: 2,
            },
            spread_radius: 0,
          },
        ],
        corner_radii: {
          bottom_left: '6px',
          bottom_right: '6px',
          top_left: '6px',
          top_right: '6px',
        },
        flex_basis: '0%',
        flex_direction: 'RowReverse',
        flex_grow: 1,
        flex_shrink: 1,
        grid_cols: {
          min_size: 'Zero',
          repeat: 3,
        },
        grid_location: {
          column: {
            end: {
              Span: 2,
            },
            start: 'Auto',
          },
          // The axis that is not given is left to the grid, as GPUI's own helpers leave it.
          row: {
            end: 'Auto',
            start: 'Auto',
          },
        },
        grid_rows: {
          min_size: 'MinContent',
          repeat: 2,
        },
        mouse_cursor: 'PointingHand',
        // What sets fewer of GPUI's fields goes over what sets more, however they are written.
        padding: {
          bottom: '8px',
          left: '4px',
          right: '4px',
          top: '0px',
        },
        size: {
          width: '50%',
        },
        text: {
          font_features: {
            ss01: 2,
            tnum: 1,
          },
          font_size: '14px',
          text_overflow: {
            TruncateMiddle: '…',
          },
          underline: {
            thickness: 1,
            wavy: false,
          },
        },
      },
    },
    {
      is: undefined,
      s: undefined,
      w: 768,
      d: {
        padding: all('1rem'),
      },
    },
  ]
)
// In a list, a later style's keys go over an earlier one's, and the rest of those stay.
assert.deepEqual(
  normalizeStyle([
    {
      color: '#111',
      fontSize: 12,
      padding: 8,
    },
    {
      color: '#222',
      paddingTop: 0,
    },
  ])[0].d,
  {
    padding: {
      ...all('8px'),
      top: '0px',
    },
    text: {
      color: '#222',
      font_size: '12px',
    },
  }
)
assert.throws(
  () =>
    normalizeStyle({
      borderColor: {
        ':nope': '#fff',
      },
    } as never),
  /unknown style condition ":nope" on borderColor/u
)

// The polyfills only fill gaps, so take Bun's own away before loading them.
Reflect.deleteProperty(globalThis, 'DOMException')
Reflect.deleteProperty(globalThis, 'crypto')
Reflect.deleteProperty(globalThis, 'structuredClone')

// The host, which gives the same random bytes every time.
Object.assign(globalThis, {
  __host: (op: string, payload?: string) =>
    op === 'random'
      ? JSON.stringify(new Array(JSON.parse(payload ?? '0')).fill(7))
      : undefined,
})

// What core's own entry loads for every app.
await import('./src/polyfills')

// Random bytes fill what is given, whatever its elements. More than the web gives at once is
// refused, and so is an array that is not of integers, each by the web's name for it.
// A library that finds no `window` takes the app for a server.
assert.equal((globalThis as { window?: unknown }).window, globalThis)
// Bun has a `navigator` of its own, so this is only that one is there to be read.
assert.ok((globalThis as { navigator?: unknown }).navigator)

// `Intl` without a polyfill says what the device is set to, and formats nothing. A formatter a
// polyfill puts there takes the device's language over the first it is given, as near as it can.
const intl = deviceIntl({
  hourCycle: 'h12',
  locale: 'de-CH',
  timeZone: 'Europe/Zurich',
}) as {
  DateTimeFormat: (...args: unknown[]) => Intl.DateTimeFormat
  NumberFormat: {
    __defaultLocale?: string
    __addLocaleData: (l: string) => void
  }
}
const device = intl.DateTimeFormat().resolvedOptions()
assert.equal(device.locale, 'de-CH')
assert.equal(device.timeZone, 'Europe/Zurich')
assert.equal(device.hourCycle, 'h12')
assert.throws(() => intl.DateTimeFormat('de'), /polyfill/u)

const available = new Set<string>()
Object.defineProperty(intl, 'NumberFormat', {
  value: {
    availableLocales: available,
    __addLocaleData: (locale: string) => available.add(locale),
  },
})
for (const [given, taken] of [
  ['ar', undefined],
  ['en', 'en'],
  ['de', 'de'],
  ['ja', 'de'],
  ['de-CH', 'de-CH'],
] as const) {
  intl.NumberFormat.__addLocaleData(given)
  assert.equal(intl.NumberFormat.__defaultLocale, taken)
}

assert.deepEqual([...crypto.getRandomValues(new Uint16Array(2))], [1799, 1799])
assert.throws(() => crypto.getRandomValues(new Uint8Array(65_537)), {
  name: 'QuotaExceededError',
})
assert.throws(() => crypto.getRandomValues(new Float32Array(1)), {
  name: 'TypeMismatchError',
})
assert.equal(crypto.randomUUID(), '07070707-0707-4707-8707-070707070707')

// A copy has all that it is a copy of, sharing what that shares, and what the web does not copy
// is refused by the web's name for it.
{
  const bytes = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8)
  const given = {
    bytes,
    error: new TypeError('no', {
      cause: new DOMException('stopped', 'AbortError'),
    }),
    map: new Map([['at', new Set([new Date(0)])]]),
    part: new DataView(bytes.buffer, 2, 4),
  }
  const copy = structuredClone(given)

  assert.deepEqual(copy.map, given.map)
  assert.deepEqual([...copy.bytes], [...bytes])
  assert.notEqual(copy.bytes.buffer, bytes.buffer)
  assert.equal(copy.part.buffer, copy.bytes.buffer)
  assert.equal(copy.part.byteLength, 4)
  assert(copy.error instanceof TypeError)
  assert(copy.error.cause instanceof DOMException)
  assert.equal(copy.error.cause.code, 20)

  for (const refused of [
    () => 1,
    Symbol('no'),
    Promise.resolve(),
    new WeakMap(),
  ]) {
    assert.throws(() => structuredClone(refused), {
      name: 'DataCloneError',
    })
  }
}

// A StyleSheet's styles are worked out for the runtime they are used in, once per runtime.
const dark: Runtime = {
  platform: 'macos',
  theme: 'dark',
  window: {
    width: 800,
    height: 600,
    active: true,
    fullscreen: false,
  },
}
const light: Runtime = {
  ...dark,
  theme: 'light',
}
let made = 0
const sheet = StyleSheet.create((runtime) => {
  made += 1

  return {
    main: {
      background: runtime.theme === 'dark' ? '#000' : '#fff',
    },
    button: (selected: boolean) => ({
      background: selected ? '#f0f' : '#0ff',
      padding: runtime.window.width / 100,
    }),
  }
})
const declarations = (
  style: Parameters<typeof normalizeStyle>[0],
  runtime: Runtime
) => normalizeStyle(style, () => runtime)[0].d

assert.deepEqual(declarations(sheet.main, dark), {
  background: '#000',
})
assert.deepEqual(declarations(sheet.main, light), {
  background: '#fff',
})
assert.deepEqual(declarations(sheet.button(true), dark), {
  background: '#f0f',
  padding: all('8px'),
})
// In a list a sheet's style merges like any other, and what comes after it wins.
assert.deepEqual(
  declarations(
    [
      sheet.button(false),
      {
        padding: 2,
      },
    ],
    dark
  ),
  {
    background: '#0ff',
    padding: all('2px'),
  }
)
assert.equal(made, 2)
// A sheet can be a plain object, and a style without one never asks for the runtime.
assert.deepEqual(
  declarations(
    StyleSheet.create({
      a: {
        gap: 4,
      },
    }).a,
    dark
  ),
  {
    gap: {
      height: '4px',
      width: '4px',
    },
  }
)
normalizeStyle(
  {
    gap: 4,
  },
  () => assert.fail('asked for the runtime')
)

// The theme is the system's until the app chooses one, and the host is told of the choice.
const calls: string[] = []
let changes = 0

Object.assign(globalThis, {
  __host: (op: string, payload?: string) => {
    calls.push(`${op} ${payload}`)

    return op === 'runtime' ? '{"theme":"dark","platform":"macos"}' : undefined
  },
})
subscribe(() => {
  changes += 1
})
assert.equal(currentTheme(), 'dark')
setTheme('light')
setTheme('light')
assert.equal(currentTheme(), 'light')
setSystemTheme('light')
setTheme('system')
assert.equal(currentTheme(), 'light')
assert.deepEqual(calls, [
  'runtime undefined',
  'theme "light"',
  'theme "system"',
])
assert.equal(changes, 3)

// A style has a value for each system, which is the one kept on that system, wherever it is
// named and whatever else narrows it. The host above says this is macOS.
assert.deepEqual(
  normalizeStyle({
    height: {
      macos: 28,
      default: 40,
      windows: 32,
    },
    width: {
      default: 1,
      linux: 2,
    },
    opacity: {
      ':hover': {
        default: 0.5,
        macos: 0.8,
      },
    },
  }).map(({ s, d }) => [s, Object.keys(d).sort()]),
  [
    [undefined, ['size']],
    ['hover', ['opacity']],
  ]
)
assert.deepEqual(
  normalizeStyle({
    opacity: {
      macos: 0.8,
      default: 0.5,
    },
  })[0].d,
  normalizeStyle({
    opacity: 0.8,
  })[0].d
)
assert.deepEqual(
  normalizeStyle({
    opacity: {
      default: 0.5,
      windows: 0.8,
    },
  })[0].d,
  normalizeStyle({
    opacity: 0.5,
  })[0].d
)

// A component in a window hears where the host says its traffic lights are, once per change.
{
  const { createElement } = await import('react')
  const { useTrafficLights, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const seen: unknown[] = []
  const lights = {
    height: 14,
    width: 60,
    x: 18,
    y: 20,
  }
  const say = async (trafficLights: object | null) => {
    ;(
      globalThis as unknown as {
        __dispatch: (...args: string[]) => void
      }
    ).__dispatch(
      'event',
      // The window is the first thing made, and the only one.
      JSON.stringify({
        id: 1,
        trafficLights,
        type: 'runtime',
      })
    )

    // Long enough for React to render what the event changed.
    await new Promise((resolve) => setTimeout(resolve, 10))
  }

  function Probe() {
    seen.push(useTrafficLights())

    return null
  }

  render(createElement(Window, null, createElement(Probe)))
  await say(null)
  assert.match(calls.at(-1) ?? '', /^commit .*"window"/u)
  await say(lights)
  await say({
    ...lights,
  })
  await say(null)
  assert.deepEqual(seen, [null, lights, null])
  render(null)
  await say(null)
}

// `useWindow` gives the window's `ref` its handle, and has it from the first render.
{
  const { createElement, createRef } = await import('react')
  const { useWindow, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const ref = createRef<unknown>()
  const seen: unknown[] = []

  function Probe() {
    seen.push(useWindow())

    return null
  }

  const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

  render(createElement(Window, { ref } as never, createElement(Probe)))
  await settled()
  assert.ok(ref.current)
  assert.equal(seen[0], ref.current)
  assert.doesNotMatch(calls.at(-1) ?? '', /"self"/u)
  render(null)
  await settled()
}

// A window opens at the root of the host's tree from wherever it is rendered. One with an `id`
// opens when `openWindow` says so, once for each thing it is opened with, and answers it.
{
  const react = await import('react')
  const { App, useWindow, View, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const { openWindow } = await import('./src/windows')
  const { createElement, StrictMode, Suspense, useState } = react
  const from = calls.length
  const said: unknown[] = []
  const settled = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms))
  const open = (id: string, params?: unknown) =>
    openWindow(id, params).then(
      (answer) => said.push([id, answer]),
      (error: Error) => said.push(error.message)
    )

  /** The ids and titles of the windows at the root, from every commit since the start. */
  const windows = () => {
    const root = new Set<number>()
    const names = new Map<number, string>()

    for (const [kind, id, child] of calls
      .slice(from)
      .filter((call) => call.startsWith('commit '))
      .flatMap((call) => JSON.parse(call.slice(7)))) {
      if (kind === 'props' && child.title) {
        names.set(id, child.title)
      } else if (id === 0) {
        root[kind === 'remove' ? 'delete' : 'add'](child)
      }
    }

    return [...root].map((id) => [id, names.get(id)] as const)
  }
  const titles = () => windows().map(([, title]) => title)

  /** What the host says once a window has closed, by its button or by `close()`. */
  const closed = async (title: string) => {
    const [id] = windows().find(([, its]) => its === title) ?? []
    const host = globalThis as unknown as {
      __dispatch: (...args: string[]) => void
    }

    host.__dispatch('event', JSON.stringify({ id, type: 'close' }))
    await settled()
  }
  const asked = (action: string) =>
    calls.slice(from).filter((call) => call.includes(`"action":"${action}"`))
      .length

  const closers = new Map<string, (...args: unknown[]) => void>()
  let early = true
  let again: (waits: boolean) => void = () => undefined
  let nest: (open: boolean) => void = () => undefined
  let start: (act: () => Promise<void>) => void = () => undefined

  // What is around the app loads, and so do the windows in it, as with a locale that is changed.
  function Loads({ children }: { children?: unknown }) {
    const [waits, setWaits] = useState(false)

    again = setWaits

    if (waits) {
      react.use(new Promise(() => undefined))
    }

    return children as never
  }

  function Rename() {
    const window = useWindow('rename' as never) as unknown as ReturnType<
      typeof useWindow
    > & { params: { name: string } }

    closers.set(window.params.name, window.close)
    // It is not in the other one, whose params it would take for its own.
    assert.throws(
      // biome-ignore lint/correctness/useHookAtTopLevel: it only reads a context
      () => useWindow('main' as never),
      ELSEWHERE
    )

    return null
  }

  // It asks as soon as it can, and stands before the window it asks for.
  function Early() {
    react.useEffect(() => {
      if (early) {
        early = false
        open('number', 0)
      }
    }, [])

    return null
  }

  function Loading() {
    return react.use(new Promise<never>(() => undefined))
  }

  function Main() {
    const [nested, setNested] = useState(false)
    const [, transition] = react.useTransition()

    nest = setNested
    start = transition

    return createElement(
      View,
      null,
      nested
        ? createElement(Window, {
            onClose: () => setNested(false),
            title: 'In',
          })
        : null
    )
  }

  const window = (props: object, children?: unknown) =>
    createElement(Window as never, props as never, children as never)
  const closes: string[] = []
  let back: () => void = () => undefined
  const app = (extra?: unknown) =>
    createElement(
      StrictMode,
      null,
      createElement(
        Suspense,
        { fallback: null },
        createElement(
          Loads,
          null,
          createElement(
            App,
            null,
            createElement(Early),
            window(
              { id: 'main', initial: true, title: 'Main' },
              createElement(Main)
            ),
            window(
              {
                id: 'rename',
                onClose: () => {
                  closes.push('rename')
                  back()
                },
                title: ({ name }: { name: string }) => `Rename ${name}`,
              },
              createElement(Rename)
            ),
            window({ id: 'number', title: String }, createElement(Loading)),
            extra as never
          )
        )
      )
    )

  // The first is there from the start, and the others once they are asked for.
  render(app())
  await settled()
  assert.deepEqual(titles(), ['Main', '0'])
  await closed('0')

  // Asked for twice, it comes to the front, and the answer goes to the one who asked last.
  open('rename', { name: 'Ada' })
  open('rename', { name: 'Ada' })
  await settled()
  open('rename', { name: 'Ada' })
  await settled()
  assert.deepEqual(titles(), ['Main', 'Rename Ada'])
  assert.equal(asked('focus'), 1)

  // Opened with something else, it is another window. A value is told from another as well.
  open('number', 1)
  open('number', 2)
  open('rename', { name: 'Bob' })
  await settled()
  assert.deepEqual(titles(), ['Main', 'Rename Ada', 'Rename Bob', '1', '2'])
  // The host opens them by their ids, so that the one asked for last is in front.
  assert.deepEqual(
    windows()
      .sort(([a], [b]) => a - b)
      .map(([, title]) => title),
    ['Main', 'Rename Ada', '1', '2', 'Rename Bob']
  )
  // What is in one of them is still loading, which hides none of the others.
  assert.doesNotMatch(calls.slice(from).join(''), HIDDEN)
  await closed('1')
  await closed('2')
  said.length = 0

  closers.get('Ada')?.('Eve')
  closers.get('Ada')?.('Too late')
  await settled()
  // It answers at once, so that what is opened next is on its way before this one is gone.
  assert.deepEqual(said, [
    ['rename', undefined],
    ['rename', undefined],
    ['rename', 'Eve'],
  ])
  assert.equal(asked('close'), 1)
  // One on its way out is not brought back.
  open('rename', { name: 'Ada' })
  await settled()
  assert.deepEqual(titles(), ['Main', 'Rename Ada', 'Rename Bob', 'Rename Ada'])
  await closed('Rename Ada')
  await closed('Rename Ada')
  assert.deepEqual(titles(), ['Main', 'Rename Bob'])

  // A button that closes the window gives it an event, which is not an answer.
  closers.get('Bob')?.({ type: 'click' }, { window: {} })
  await closed('Rename Bob')
  assert.deepEqual(said.at(-1), ['rename', undefined])
  assert.deepEqual(closes, ['rename', 'rename', 'rename'])

  // The user closes one: nothing is the answer, and it can be opened again.
  open('rename', { name: 'Ada' })
  await settled()
  await closed('Rename Ada')
  assert.equal(said.length, 6)
  assert.deepEqual(said.at(-1), ['rename', undefined])

  // It is gone by the time `onClose` hears of it, which may open it again.
  open('rename', { name: 'Ada' })
  await settled()
  back = () => {
    back = () => undefined
    open('rename', { name: 'Ada' })
  }
  await closed('Rename Ada')
  assert.deepEqual(titles(), ['Main', 'Rename Ada'])
  await closed('Rename Ada')

  // One without an `id` is open while it is rendered, here inside another.
  nest(true)
  await settled()
  assert.deepEqual(titles(), ['Main', 'In'])
  await closed('In')
  assert.deepEqual(titles(), ['Main'])

  // A transition that waits for the answer does not hold back the window that gives it.
  start(async () => {
    await open('rename', { name: 'Ada' })
  })
  await settled()
  assert.deepEqual(titles(), ['Main', 'Rename Ada'])
  await closed('Rename Ada')

  // `initial` is for the first time alone: a window that was closed is not opened again when what
  // is around it has loaded.
  await closed('Main')
  assert.deepEqual(titles(), [])
  open('rename', { name: 'Ada' })
  await settled()
  said.length = 0
  again(true)
  await settled()
  // It comes to the front while what is around it loads, too.
  open('rename', { name: 'Ada' })
  assert.equal(asked('focus'), 2)
  again(false)
  await settled()
  assert.deepEqual(titles(), ['Rename Ada'])
  // One that was open still is, and has not been answered.
  assert.deepEqual(said, [])
  await closed('Rename Ada')

  // Of two with one `id`, neither is it. One that is taken out leaves the other.
  said.length = 0
  render(app(window({ id: 'main', title: 'Other' })))
  await settled()
  open('main')
  open('gone')
  await settled()
  assert.deepEqual(said, [
    'react-gpui: more than one <Window id="main"> is rendered',
    'react-gpui: no <Window id="gone"> is rendered',
  ])
  render(app())
  await settled()
  open('main')
  open('rename', { name: 'Ada' })
  await settled()
  assert.deepEqual(titles(), ['Main', 'Rename Ada'])

  // Taken out while it is open, it closes, and whoever waits for it is told.
  said.length = 0
  render(null)
  await settled()
  assert.deepEqual(titles(), [])
  assert.deepEqual(said, [
    ['main', undefined],
    ['rename', undefined],
  ])
}

// The app is in front while any of its windows is, and going from one to another is not leaving.
{
  const seen: string[] = []
  const settled = () => new Promise((resolve) => setTimeout(resolve, 150))
  const listener = AppState.addEventListener('change', (state) =>
    seen.push(state)
  )

  setWindowActive(101, true)
  await settled()
  setWindowActive(101, false)
  setWindowActive(102, true)
  await settled()
  assert.deepEqual(seen, [])
  setWindowActive(102, false)
  await settled()
  assert.equal(AppState.currentState, 'background')
  setWindowActive(101, true)
  await settled()
  assert.deepEqual(seen, ['background', 'active'])
  listener.remove()
  setWindowActive(101, false)
  await settled()
  assert.deepEqual(seen, ['background', 'active'])
}

// A window says it of itself: another window of the app in front is leaving it.
{
  const { windowApp } = await import('./src/app')
  const seen: string[] = []
  const settled = () => new Promise((resolve) => setTimeout(resolve, 20))
  const { window: handle } = windowApp(103)
  const listener = handle.addEventListener('change', (state) =>
    seen.push(state)
  )

  // A window that has just opened is not in front yet, which is not leaving.
  setWindowActive(103, false)
  await settled()
  setWindowActive(103, true)
  await settled()
  assert.deepEqual(seen, [])
  setWindowActive(103, false)
  setWindowActive(104, true)
  await settled()
  assert.equal(handle.currentState, 'background')
  setWindowActive(103, true)
  await settled()
  removeWindow(103)
  await settled()
  assert.equal(handle.currentState, 'background')
  assert.deepEqual(seen, ['background', 'active', 'background'])
  listener.remove()
  removeWindow(104)
  assert.equal(windowApp(0).window.currentState, 'background')
}

// What a tooltip shows goes to the host as a node of its own, not as a prop, and giving a view
// one or taking it away leaves what is in the view mounted.
{
  const { createElement, useEffect } = await import('react')
  const { Text, View, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  let mounts = 0

  function Child() {
    useEffect(() => {
      mounts += 1
    }, [])

    return createElement(View)
  }

  const show = async (tooltip?: string) => {
    const from = calls.length

    render(
      createElement(
        Window,
        null,
        createElement(
          View,
          {
            tooltip: tooltip && createElement(Text, null, tooltip),
            tooltipDelay: 100,
          },
          createElement(Child)
        )
      )
    )
    await new Promise((resolve) => setTimeout(resolve, 10))

    return calls.slice(from).join('\n')
  }

  let sent = await show('Save')

  assert.match(sent, /\["create",\d+,"tooltip"\]/u)
  assert.match(sent, /"tooltipDelay":100/u)
  assert.doesNotMatch(sent, /"tooltip":/u)
  sent = await show()
  assert.match(sent, /^commit \[\["remove",\d+,\d+\]\]$/u)
  await show('Save')
  assert.equal(mounts, 1)
  render(null)
  await show()
  render(null)
}

// What is anchored is a node of its own, with where it goes as props, and a press outside it
// comes back to its handler.
{
  const { createElement } = await import('react')
  const { Anchored, View, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const from = calls.length
  const pressed: string[] = []

  render(
    createElement(
      Window,
      null,
      createElement(
        View,
        {
          // The right button's press says where, for the menu that opens there.
          onContextMenu: (event) =>
            pressed.push(`${event.type} ${event.x},${event.y}`),
        },
        createElement(Anchored, {
          anchor: 'top-left',
          attach: 'bottom-left',
          offset: {
            y: 4,
          },
          onMouseDownOut: (event) => pressed.push(event.type),
        })
      )
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 10))

  const sent = calls.slice(from).join('\n')
  const id = Number(
    /\["create",(?<id>\d+),"anchored"\]/u.exec(sent)?.groups?.id
  )

  assert.ok(id)
  assert.match(
    sent,
    /"anchor":"top-left","attach":"bottom-left","offset":\{"y":4\}/u
  )
  assert.match(sent, /"events":\["mouseDownOut"\]/u)

  const view = Number(
    /\["props",(?<id>\d+),\{"focusable":false,"events":\["contextMenu"\]/u.exec(
      sent
    )?.groups?.id
  )

  assert.ok(view)

  for (const event of [
    {
      id,
      type: 'mouseDownOut',
    },
    {
      id: view,
      type: 'contextMenu',
      x: 30,
      y: 40,
    },
  ]) {
    ;(
      globalThis as unknown as {
        __dispatch: (...args: string[]) => void
      }
    ).__dispatch('event', JSON.stringify(event))
  }

  assert.deepEqual(pressed, ['mouseDownOut', 'contextMenu 30,40'])
  render(null)
}

// `<MenuBar>`'s items become the host's menus, and a chosen item calls its own `onClick`.
{
  const { createElement } = await import('react')
  const { MenuBar } = await import('./src/menu-bar')
  const { render } = await import('./src/reconciler')
  const from = calls.length
  const chosen: string[] = []

  render(
    createElement(MenuBar, {
      items: [
        {
          label: 'File',
          items: [
            {
              label: 'Export',
              items: [
                {
                  label: 'PDF',
                  meta: true,
                  onClick: (event) => chosen.push(event.type),
                  shift: true,
                  shortcut: 'E',
                },
              ],
            },
            'separator',
          ],
        },
      ],
    })
  )
  await new Promise((resolve) => setTimeout(resolve, 10))

  const sent = calls.slice(from).join('\n')

  for (const kind of [
    'menubar',
    'menu',
    'submenu',
    'menuitem',
    'menuseparator',
  ]) {
    assert.match(sent, new RegExp(`\\["create",\\d+,"${kind}"\\]`, 'u'))
  }
  assert.match(sent, /"shortcut":"shift-secondary-e"/u)

  const item = Number(
    /\["create",(?<id>\d+),"menuitem"\]/u.exec(sent)?.groups?.id
  )

  ;(
    globalThis as unknown as { __dispatch: (...args: string[]) => void }
  ).__dispatch('event', JSON.stringify({ id: item, type: 'click', window: 0 }))
  assert.deepEqual(chosen, ['click'])
  render(null)
}

// What a view carries when it is dragged stays in JavaScript: the host is told only that there
// is something, and of what kind. The view it is dropped on gets the very thing.
{
  const { createElement } = await import('react')
  const { View, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const dispatch = (event: object) =>
    (
      globalThis as unknown as {
        __dispatch: (...args: string[]) => void
      }
    ).__dispatch('event', JSON.stringify(event))
  const from = calls.length
  const task = {
    run: () => 'ran',
  }
  const dropped: unknown[] = []

  render(
    createElement(
      Window,
      null,
      createElement(View, {
        drag: task,
        dragFiles: ['assets/a.png'],
        dragPreview: createElement(View, {
          style: {
            width: 7,
          },
        }),
        dragType: 'task',
        onDragEnd: (event) => dropped.push('end', event.dragType),
        onDragStart: (event) => dropped.push('start', event.dragType),
      }),
      createElement(View, {
        accept: ['task', 'note'],
        onDragMove: (event) => dropped.push(event.value, event.bounds.width),
        onDrop: (event) => dropped.push(event.value, event.dragType, event.x),
        onDropFiles: (event) => dropped.push(event.paths),
        style: {
          opacity: {
            ':drag-over': 0.8,
            ':drag-accept': 0.5,
            ':drag-reject': 0.2,
          },
        },
      })
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 10))

  const sent = calls.slice(from).join('\n')
  const source = Number(
    /\["props",(?<id>\d+),\{"drag":true,"dragFiles":\["assets\/a\.png"\],"dragType":"task"/u.exec(
      sent
    )?.groups?.id
  )
  const target = Number(
    /\["props",(?<id>\d+),\{"accept":\["task","note"\],"style":\[\{"s":"dragOver","d":\{"opacity":0\.8\}\},\{"s":"dragAccept","d":\{"opacity":0\.5\}\},\{"s":"dragReject","d":\{"opacity":0\.2\}\}\],.*"events":\["dragMove","drop","dropFiles"\]/u.exec(
      sent
    )?.groups?.id
  )

  assert.ok(source, sent)
  assert.ok(target, sent)
  assert.match(sent, /\["create",\d+,"preview"\]/u)
  assert.ok(sent.includes('{"style":[{"d":{"size":{"width":"7px"}}}],'), sent)

  dispatch({
    id: source,
    type: 'dragStart',
  })
  assert.deepEqual(dropped.splice(0), ['start', 'task'])
  dispatch({
    id: target,
    type: 'dragMove',
    bounds: {
      width: 56,
    },
  })
  assert.deepEqual(dropped.splice(0), [task, 56])
  dispatch({
    id: target,
    type: 'drop',
    x: 12,
    y: 34,
  })
  dispatch({
    id: target,
    type: 'dropFiles',
    paths: ['/tmp/a.png'],
  })
  assert.equal(dropped[0], task)
  assert.deepEqual(dropped.splice(0).slice(1), ['task', 12, ['/tmp/a.png']])
  // It hears that the drag is over, also when what the drop did has taken it away.
  render(null)
  await new Promise((resolve) => setTimeout(resolve, 10))
  dispatch({
    id: source,
    type: 'dragEnd',
  })
  assert.deepEqual(dropped, ['end', 'task'])
}

// A `StyleSheet` style that takes arguments reaches the host again when they change. It is an
// object with a symbol for its only key, which once made every two of them look the same.
{
  const { createElement } = await import('react')
  const { View, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const styles = StyleSheet.create({
    item: (width: number) => ({
      width,
    }),
  })
  const shown = async (width: number) => {
    const from = calls.length

    render(
      createElement(
        Window,
        null,
        createElement(View, {
          style: styles.item(width),
        })
      )
    )
    await new Promise((resolve) => setTimeout(resolve, 10))

    return calls.slice(from).join('\n')
  }

  assert.ok((await shown(1)).includes('"width":"1px"'))
  assert.ok((await shown(2)).includes('"width":"2px"'))
  render(null)
}

// An `animation` and a `spring` reach the host with two ends that name the same properties: the
// view's own style is what an end leaves out, and a spring's `phase` is a number.
{
  const { createElement } = await import('react')
  const { View, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const none = (() => {
    throw new Error('no runtime needed')
  }) as never
  const own = normalizeStyle(
    {
      background: {
        default: '#fff',
        ':hover': '#000',
      },
      opacity: 1,
    },
    none
  )

  assert.deepEqual(
    normalizeMotion(
      'animation',
      {
        duration: 200,
        from: {
          opacity: 0,
          width: 10,
        },
        to: {
          background: '#f00',
          width: '50%',
        },
      },
      own,
      none
    ),
    {
      duration: 200,
      from: {
        background: '#fff',
        opacity: 0,
        size: {
          width: '10px',
        },
      },
      to: {
        background: '#f00',
        opacity: 1,
        size: {
          width: '50%',
        },
      },
    }
  )
  assert.throws(
    () =>
      normalizeMotion(
        'spring',
        {
          to: {
            flexGrow: 2,
          },
        },
        own,
        none
      ),
    /`spring` has nothing to take flexGrow from/u
  )
  for (const condition of [':hover', ':checked']) {
    assert.throws(
      () =>
        normalizeMotion(
          'animation',
          {
            to: {
              opacity: {
                [condition]: 0,
              },
            },
          } as never,
          own,
          none
        ),
      /take no conditions/u
    )
  }

  // A list is a chain: a step starts where the one before went to, and keeps what it moved.
  assert.deepEqual(
    normalizeMotion(
      'animation',
      [
        {
          duration: 100,
          to: {
            flexGrow: 200,
          },
        },
        {
          duration: 50,
          from: {
            opacity: 0,
          },
        },
        {
          duration: 25,
          repeat: true,
          to: {
            flexGrow: 20,
          },
        },
      ],
      normalizeStyle(
        {
          opacity: 1,
          flexGrow: 10,
        },
        none
      ),
      none
    ),
    [
      {
        duration: 100,
        from: {
          flex_grow: 10,
        },
        to: {
          flex_grow: 200,
        },
      },
      {
        duration: 50,
        from: {
          opacity: 0,
          flex_grow: 200,
        },
        to: {
          opacity: 1,
          flex_grow: 200,
        },
      },
      {
        duration: 25,
        from: {
          opacity: 1,
          flex_grow: 200,
        },
        repeat: true,
        to: {
          opacity: 1,
          flex_grow: 20,
        },
      },
    ]
  )

  const from = calls.length

  render(
    createElement(
      Window,
      null,
      createElement(View, {
        animation: {
          duration: 300,
          easing: 'ease-in-out',
          from: {
            opacity: 0,
          },
          repeat: 'synced',
        },
        spring: {
          damping: 20,
          phase: true,
          stiffness: 200,
          to: {
            height: 80,
          },
        },
        style: {
          opacity: 1,
          height: 40,
        },
      })
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 10))

  const sent = calls.slice(from).join('\n')

  assert.ok(
    sent.includes(
      '"animation":{"duration":300,"easing":"ease-in-out","repeat":"synced","from":{"opacity":0},"to":{"opacity":1}}'
    ),
    sent
  )
  assert.ok(
    sent.includes(
      '"spring":{"damping":20,"phase":1,"stiffness":200,"from":{"size":{"height":"40px"}},"to":{"size":{"height":"80px"}}}'
    ),
    sent
  )
  render(null)
}

// The clipboard gives an image as a `data:` URI and files as their paths, and nothing of a kind
// it does not hold.
{
  const { Clipboard } = await import('./src/clipboard')
  const from = calls.length
  const image = Clipboard.readImage()
  const files = Clipboard.readFiles()
  const text = Clipboard.readText()
  const asked = calls
    .slice(from)
    .map((sent) => JSON.parse(sent.slice(sent.indexOf(' '))))
  const answer = (index: number, value: unknown) =>
    (
      globalThis as unknown as {
        __dispatch: (...args: string[]) => void
      }
    ).__dispatch(
      'answer',
      JSON.stringify({
        id: asked[index].id,
        value,
      })
    )

  assert.deepEqual(
    asked.map((sent) => sent.what),
    ['image', 'files', 'text']
  )
  answer(0, 'data:image/png;base64,iVBORw==')
  answer(1, null)
  answer(2, null)
  assert.equal(await image, 'data:image/png;base64,iVBORw==')
  assert.deepEqual(await files, [])
  assert.equal(await text, '')
  Clipboard.writeImage('assets/logo.png')
  assert.equal(calls.at(-1), 'clipboardWriteImage "assets/logo.png"')
}

// A click on a notification from before anything listened is for the first that does, once.
{
  const { Notifications } = await import('./src/notifications')
  const click = (tag: string, actionId: string | null) =>
    (
      globalThis as unknown as {
        __dispatch: (...args: string[]) => void
      }
    ).__dispatch(
      'notification',
      JSON.stringify({
        actionId,
        tag,
      })
    )
  const heard: unknown[] = []

  Notifications.show({
    tag: 'build',
    title: 'Built',
  })
  assert.equal(
    calls.at(-1),
    'showSystemNotification {"tag":"build","title":"Built"}'
  )
  Notifications.dismiss('build')
  assert.equal(calls.at(-1), 'dismissSystemNotification "build"')
  click('early', null)

  const first = Notifications.addListener((response) => heard.push(response))

  await Promise.resolve()

  const second = Notifications.addListener(() => heard.push('second'))

  await Promise.resolve()
  click('late', 'open')
  first.remove()
  second.remove()
  click('after', null)
  assert.deepEqual(heard, [
    {
      actionId: undefined,
      tag: 'early',
    },
    {
      actionId: 'open',
      tag: 'late',
    },
    'second',
  ])
}

// A dialog is asked for with its options and answered by its id: the paths chosen, nothing for
// a save that was cancelled, the index of an alert's button, or the reason there was none.
{
  const { Alert } = await import('./src/alert')
  const { Files } = await import('./src/files')
  const from = calls.length
  const picked = {
    name: 'a.txt',
    path: '/tmp/a.txt',
    size: 3,
    type: 'text/plain',
  }
  const opened = Files.pick({
    multiple: true,
  })
  const saved = Files.getPath()
  const pressed = Alert.alert({
    message: 'Sure?',
  })
  const refused = Alert.alert({
    buttons: [
      'Delete',
      {
        label: 'Abbrechen',
        role: 'cancel',
      },
    ],
    message: 'Sure?',
  })
  const sent = calls.slice(from).map((call) => ({
    op: call.slice(0, call.indexOf(' ')),
    ...JSON.parse(call.slice(call.indexOf(' '))),
  }))
  const answer = (index: number, settled: object) =>
    (
      globalThis as unknown as {
        __dispatch: (...args: string[]) => void
      }
    ).__dispatch(
      'answer',
      JSON.stringify({
        id: sent[index].id,
        ...settled,
      })
    )

  assert.deepEqual(
    sent.map(({ id: _, ...rest }) => rest),
    [
      {
        op: 'openDialog',
        multiple: true,
      },
      {
        op: 'saveDialog',
      },
      {
        op: 'alert',
        buttons: ['OK'],
        message: 'Sure?',
      },
      {
        op: 'alert',
        buttons: [
          'Delete',
          {
            label: 'Abbrechen',
            role: 'cancel',
          },
        ],
        message: 'Sure?',
      },
    ]
  )
  answer(0, {
    value: [picked],
  })
  answer(1, {
    value: null,
  })
  answer(2, {
    value: 0,
  })
  answer(3, {
    error: 'alert: no window is open',
  })
  assert.deepEqual(await opened, [picked])
  assert.equal(await saved, undefined)
  assert.equal(await pressed, 0)
  await assert.rejects(refused, /no window/u)
}

// What is inside an `<Svg>` reaches the host as it is written: SVG's elements, with SVG's
// attributes. A `style` in there is not one of ours, and a tooltip's is.
{
  const { createElement } = await import('react')
  const { Svg, View, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const from = calls.length
  const Tick = () =>
    createElement('path', {
      d: 'M5 12l5 5L20 7',
      strokeWidth: 2,
      style: {
        fill: 'red',
      },
    })

  render(
    createElement(
      Window,
      null,
      createElement(
        Svg,
        {
          style: {
            color: '#f00',
          },
          tooltip: createElement(View, {
            style: {
              width: 5,
            },
          }),
          viewBox: '0 0 24 24',
        },
        createElement('g', null, createElement(Tick), 'tick')
      )
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 10))

  const sent = calls.slice(from).join('\n')

  for (const kind of ['svg', 'g', 'path', 'raw', 'tooltip', 'view']) {
    assert.match(sent, new RegExp(`\\["create",\\d+,"${kind}"\\]`, 'u'))
  }

  assert.ok(
    sent.includes('{"d":"M5 12l5 5L20 7","strokeWidth":2,"events":[]}'),
    sent
  )
  assert.ok(
    sent.includes(
      '{"style":[{"d":{"text":{"color":"#f00"}}}],"viewBox":"0 0 24 24","events":[]}'
    ),
    sent
  )
  assert.ok(sent.includes('{"style":[{"d":{"size":{"width":"5px"}}}],'), sent)
  render(null)
}

// What the pointer does to the group a view is in is a state of the view.
assert.deepEqual(
  normalizeStyle({
    opacity: {
      default: 0,
      ':group-hover': 1,
      ':group-active': 0.5,
    },
  }).map((rule) => [rule.s, rule.d.opacity]),
  [
    [undefined, 0],
    ['groupHover', 1],
    ['groupActive', 0.5],
  ]
)

// A group with a name is another group, and a view follows one for its hover.
assert.deepEqual(
  normalizeStyle({
    opacity: {
      ':group-hover(card)': 1,
      md: {
        ':group-hover(card)': 0.5,
      },
      ':group-active': 0,
    },
  }).map((rule) => rule.s),
  ['groupHover:card', 'groupActive', 'groupHover:card']
)
assert.throws(
  () =>
    normalizeStyle({
      borderColor: {
        ':group-hover': '#f00',
        ':group-hover(card)': '#00f',
      },
    }),
  /two groups for :group-hover\./u
)
assert.deepEqual(
  normalizeStyle({
    opacity: {
      ':group-drag-over': 0.5,
    },
    borderColor: {
      ':group-drag-over': '#f00',
    },
  }).map((rule) => rule.s),
  ['groupDragOver']
)
assert.throws(
  () =>
    normalizeStyle({
      borderColor: {
        ':group-drag-over': '#f00',
        ':group-drag-over(card)': '#00f',
      },
    }),
  /two groups for :group-drag-over\./u
)

// A call to a package's Rust half goes to the host under the module's name.
{
  const { native } = await import('./src/host')

  native('storage').call('set', {
    key: 'a',
  })
  assert.equal(calls.at(-1), 'storage.set {"key":"a"}')

  // One that is answered later is a promise, settled by the answer that has its id.
  const files = native('files')
  const dispatch = (
    globalThis as unknown as {
      __dispatch: (...args: string[]) => void
    }
  ).__dispatch
  const answer = (payload: object) =>
    dispatch('native', JSON.stringify(payload))
  const id = (index: number) =>
    JSON.parse((calls.at(index) ?? '').slice('native '.length)).id as number
  const picked = files.callAsync<string>('pick', {
    many: false,
  })
  const refused = files.callAsync('save')

  assert.match(
    calls.at(-2) ?? '',
    /^native \{"id":\d+,"method":"pick","module":"files","payload":\{"many":false\}\}$/u
  )
  answer({
    error: 'files has no save',
    id: id(-1),
  })
  answer({
    id: id(-2),
    value: '/a.txt',
  })
  assert.equal(await picked, '/a.txt')
  await assert.rejects(refused, /^Error: files has no save$/u)

  // An event reaches whoever listens for it from that module, until they stop.
  const heard: unknown[] = []
  const send = (module: string, event: string, payload: unknown) =>
    dispatch(
      'nativeEvent',
      JSON.stringify({
        event,
        module,
        payload,
      })
    )
  const stop = files.on('changed', (payload) => {
    heard.push(payload)
    stop()
  })

  files.on('changed', (payload) => heard.push(payload))
  send('files', 'changed', 1)
  send('storage', 'changed', 2)
  send('files', 'moved', 3)
  send('files', 'changed', 4)
  assert.deepEqual(heard, [1, 1, 4])
}

// An app's host is the stock one and the crate of each package it depends on that has one.
// What such a package has to load before the app is loaded, and TypeScript is told of its globals.
{
  const { env, link, setups } = await import('./bin/link')
  const app = realpathSync(mkdtempSync(join(tmpdir(), 'react-gpui-')))
  const put = (path: string, text: string) => {
    mkdirSync(join(app, dirname(path)), {
      recursive: true,
    })
    writeFileSync(join(app, path), text)
  }

  put(
    'package.json',
    JSON.stringify({
      name: '@acme/My App',
      dependencies: {
        greet: '1',
        plain: '1',
        wraps: '1',
      },
    })
  )
  put('node_modules/@react-gpui/host/package.json', '{}')
  put(
    'node_modules/@react-gpui/host/Cargo.toml',
    '[package]\nrust-version = "1.100.0"'
  )
  put('node_modules/plain/package.json', '{}')
  put(
    'node_modules/greet/package.json',
    '{"name":"greet","version":"1.0.0","react-gpui":{"crate":"native","setup":"./setup","types":"./globals"}}'
  )
  put('node_modules/greet/setup.js', '')
  // A package the app does not name, which one it does name depends on, is linked too, ahead
  // of the one that needs it. Only its types are left out: the app cannot import it.
  put(
    'node_modules/wraps/package.json',
    '{"name":"wraps","dependencies":{"deep":"1"},"react-gpui":{"setup":"./setup"}}'
  )
  put('node_modules/wraps/setup.js', '')
  put(
    'node_modules/wraps/node_modules/deep/package.json',
    '{"name":"deep","version":"1.0.0","dependencies":{"wraps":"1"},"react-gpui":{"crate":"native","setup":"./setup","types":"./globals"}}'
  )
  put('node_modules/wraps/node_modules/deep/setup.js', '')
  put(
    'node_modules/wraps/node_modules/deep/native/Cargo.toml',
    '[package]\nname = "deep-native"'
  )
  assert.deepEqual(setups(app), [
    join(app, 'node_modules/greet/setup.js'),
    join(app, 'node_modules/wraps/node_modules/deep/setup.js'),
    join(app, 'node_modules/wraps/setup.js'),
  ])
  env(app)
  assert.match(
    readFileSync(join(app, 'react-gpui-env.d.ts'), 'utf8'),
    /\n\n\/\/\/ <reference types="greet\/globals" \/>\n$/u
  )
  assert.throws(() => link(app), /greet has no crate/u)
  put(
    'node_modules/greet/native/Cargo.toml',
    '[package]\nname = "greet-native"'
  )

  const linked = link(app)

  assert.ok('manifest' in linked)

  const { crates, manifest, name, target, toolchain } = linked
  const written = readFileSync(manifest, 'utf8')

  assert.equal(manifest, join(app, '.react-gpui/Cargo.toml'))
  // The crates are what `react-gpui start` watches, to build the host again when one changes.
  assert.deepEqual(crates, [
    join(app, 'node_modules/@react-gpui/host'),
    join(app, 'node_modules/greet/native'),
    join(app, 'node_modules/wraps/node_modules/deep/native'),
  ])
  assert.equal(name, 'app-acme-My-App')
  // The host is in no workspace here, so cargo builds where it would anyway.
  assert.equal(target, join(app, '.react-gpui/target'))
  assert.equal(toolchain, '1.100.0')
  assert.match(written, /^name = "app-acme-My-App"$/mu)
  assert.ok(
    written.includes(
      `react-gpui = { path = ${JSON.stringify(join(app, 'node_modules/@react-gpui/host'))} }\ngreet-native = { path = ${JSON.stringify(join(app, 'node_modules/greet/native'))} }\ndeep-native = { path = ${JSON.stringify(join(app, 'node_modules/wraps/node_modules/deep/native'))} }\n`
    )
  )
  assert.ok(written.includes('[profile.dev.package."*"]\nopt-level = 3\n'))
  assert.ok(
    written.endsWith(
      `[patch.crates-io]\nreact-gpui = { path = ${JSON.stringify(join(app, 'node_modules/@react-gpui/host'))} }\n`
    )
  )
  assert.doesNotMatch(written, /plain/u)
  assert.match(
    readFileSync(join(app, '.react-gpui/src/main.rs'), 'utf8'),
    /react_gpui::main\("acme-My-App", &\[greet_native::module, deep_native::module\]\);/u
  )

  // A host built ahead for this system is the app's, once it has all of that Rust in it, from
  // the line of releases the app's package is in. The host's package says what it was built with.
  const chip = process.platform === 'win32' ? 'x64' : process.arch
  const ahead = `node_modules/@react-gpui/host-${process.platform}-${chip}`
  const built = (described: object) => {
    put('node_modules/@react-gpui/host/package.json', JSON.stringify(described))

    return link(app)
  }

  put(`${ahead}/package.json`, '{}')
  const host = process.platform === 'win32' ? 'react-gpui.exe' : 'react-gpui'

  put(`${ahead}/${host}`, '')
  assert.ok(
    'manifest' in
      built({
        version: '1.0.0',
      })
  )
  assert.ok(
    'manifest' in
      built({
        devDependencies: {
          greet: '*',
        },
        version: '1.1.0',
      })
  )
  assert.deepEqual(
    built({
      devDependencies: {
        deep: '*',
        greet: '*',
      },
      version: '1.0.5',
    }),
    {
      binary: join(app, ahead, host),
    }
  )

  // One that was built before the Rust of a package last changed does not have it. A release of
  // only the package's JavaScript is no reason to build another.
  const released = (rust: string) => {
    put(
      'node_modules/greet/package.json',
      JSON.stringify({
        ...JSON.parse(
          readFileSync(join(app, 'node_modules/greet/package.json'), 'utf8')
        ),
        'react-gpui': {
          crate: 'native',
          rust,
        },
      })
    )

    return link(app)
  }

  put(
    `${ahead}/package.json`,
    JSON.stringify({
      rust: {
        greet: '1.0.9',
      },
    })
  )
  assert.ok('binary' in released('1.0.9'))
  assert.ok('manifest' in released('1.0.10'))
  rmSync(app, {
    recursive: true,
  })
}

// The licences of what a host is built from: a crate's own files, or the text of one it offers
// and leaves out. One with neither is named, which stops the host that is published.
{
  const folder = mkdtempSync(join(tmpdir(), 'react-gpui-'))
  const text = `Permission is granted. ${'As is. '.repeat(100)}`
  const crate = (
    name: string,
    license: string | null,
    files: Record<string, string>,
    source: string | null = 'registry'
  ) => {
    for (const [file, said] of Object.entries({
      'Cargo.toml': '',
      ...files,
    })) {
      mkdirSync(dirname(join(folder, name, file)), {
        recursive: true,
      })
      writeFileSync(join(folder, name, file), said)
    }

    return {
      authors: [`${name}'s author`],
      id: name,
      license,
      manifest_path: join(folder, name, 'Cargo.toml'),
      name,
      source,
      version: '1.0.0',
    }
  }
  const found = licenses({
    packages: [
      crate('app', null, {}, null),
      crate('both', 'ISC', {
        LICENSE: text,
        'src/licence.rs': 'code',
        'tests/LICENSE': 'of a test',
        'third_party/c/LICENSE': 'of the C in it',
      }),
      crate('same', 'ISC', {
        'LICENSE.md': text.replaceAll('. ', '.\n'),
      }),
      crate('offers', 'Zlib OR MIT', {}),
      crate('needs-both', '(Zlib OR MIT OR ISC) AND ISC', {}),
      crate('only-named', 'ISC', {
        AUTHORS: `By ${text}`,
        LICENSE: 'ISC',
      }),
      // A package's crate, with the licence beside its `package.json`, and an app's own.
      crate(
        'package/native',
        'MIT',
        {
          '../license': `Of the package. ${text}`,
        },
        null
      ),
      crate('own/native', null, {}, null),
    ],
    resolve: {
      root: 'app',
    },
  })

  assert.deepEqual(found.missing, ['needs-both 1.0.0', 'only-named 1.0.0'])
  assert.doesNotMatch(found.text, /app 1|code|of a test/u)
  assert.match(found.text, /\nboth 1\.0\.0: ISC\n/u)
  assert.match(found.text, /\nown\/native 1\.0\.0\n/u)
  assert.match(
    found.text,
    /\nboth 1\.0\.0 \(LICENSE\)\nsame 1\.0\.0 \(LICENSE\.md\)\n\nPermission/u
  )
  assert.match(found.text, /third_party\/c\/LICENSE\)\n\nof the C in it/u)
  assert.match(
    found.text,
    /offers 1\.0\.0 \(MIT\)\n\nCopyright \(c\) offers's author\n\nPermission is hereby/u
  )
  assert.match(found.text, /native 1\.0\.0 \(license\)\n\nOf the package/u)
  rmSync(folder, {
    recursive: true,
  })
}

// The build command finds the entry in `src` or in the root, and bundles the assets beside it.
for (const folder of ['src', '.']) {
  const app = mkdtempSync(join(tmpdir(), 'react-gpui-'))

  mkdirSync(join(app, folder, 'assets'), {
    recursive: true,
  })
  // The bundle loads @react-gpui/core before the app, so the app must have it installed.
  mkdirSync(join(app, 'node_modules/@react-gpui'), {
    recursive: true,
  })
  symlinkSync(import.meta.dir, join(app, 'node_modules/@react-gpui/core'))
  symlinkSync(
    join(import.meta.dir, 'node_modules/react'),
    join(app, 'node_modules/react')
  )
  writeFileSync(
    join(app, folder, 'index.tsx'),
    `function Name({ of }) { return <b>{of.name}</b> }
     globalThis.Name = Name
     globalThis.ran = true`
  )
  writeFileSync(join(app, folder, 'assets', 'logo.txt'), 'logo')

  const build = spawnSync([
    'bun',
    join(import.meta.dir, 'bin/react-gpui.ts'),
    'build',
    app,
  ])

  assert.equal(build.exitCode, 0, build.stderr.toString())

  const bundle = readFileSync(join(app, 'dist/index.js'), 'utf8')

  assert.match(bundle, /ran = true/u)
  // The React Compiler has been over the app's components: it gives each one parameter.
  assert.match(bundle, /function Name\(t0\)/u)
  assert.equal(readFileSync(join(app, 'dist/assets/logo.txt'), 'utf8'), 'logo')
  // What `app.json` says goes beside the bundle, for the host: here, what an app with none has.
  assert.deepEqual(
    JSON.parse(readFileSync(join(app, 'dist/app.json'), 'utf8')),
    {
      linux: {},
      macos: {},
      name: 'App',
      scheme: [],
      slug: 'app',
      version: '1.0.0',
      windows: {},
    }
  )

  // A host that is to be built, on a computer without Rust, says so and no more.
  const host = join(app, 'node_modules/@react-gpui/host')

  mkdirSync(host)
  writeFileSync(join(host, 'package.json'), '{}')
  writeFileSync(join(host, 'Cargo.toml'), '')
  writeFileSync(join(app, 'package.json'), '{}')

  const start = spawnSync(
    [
      process.execPath,
      join(import.meta.dir, 'bin/react-gpui.ts'),
      'start',
      app,
    ],
    {
      env: {
        ...process.env,
        PATH: '',
      },
    }
  )

  assert.equal(start.exitCode, 1)
  assert.match(
    start.stderr.toString(),
    /^react-gpui: .* needs Rust; see .*\n$/u
  )
  rmSync(app, {
    recursive: true,
  })
}

const empty = mkdtempSync(join(tmpdir(), 'react-gpui-'))

assert.equal(
  spawnSync(['bun', join(import.meta.dir, 'bin/react-gpui.ts'), 'build', empty])
    .exitCode,
  1
)
rmSync(empty, {
  recursive: true,
})

// `start` refuses a platform it does not know, and one this machine is not, before opening anything.
const other = process.platform === 'linux' ? 'windows' : 'linux'

for (const [platform, code] of [
  ['beos', 2],
  [other, 1],
] as const) {
  const start = spawnSync([
    'bun',
    join(import.meta.dir, 'bin/react-gpui.ts'),
    'start',
    join(import.meta.dir, '../../examples/kitchen-sink'),
    '--platform',
    platform,
  ])

  assert.equal(start.exitCode, code, start.stderr.toString())
}

// The lists: which rows they make, as the host tells where they are and their rows change.
{
  const rows = (length: number, from = 0) =>
    Array.from(
      {
        length,
      },
      (_, index) => `row ${from + index}`
    )
  /** A list whose rows are 20 high in a view of 200, and are measured 60 further on. */
  const list = (keys: string[], tail = false) => {
    let keyOf = (index: number) => keys[index]
    let place = begin(keys.length, tail, 13, keyOf)

    return {
      before: () => place.before,
      hear: (event: Partial<RowsEvent> & { start: number }) => {
        const last = place

        place = hear(
          place,
          {
            before: place.before,
            count: place.count,
            ...event,
          },
          keyOf,
          (height, rowsIn) => (height + 60) / (height / rowsIn)
        )

        return place !== last
      },
      made: () => around(place),
      put: (next: string[]) => {
        keyOf = (index) => next[index]
        place = kept(place, next.length, keyOf)
        // Rendered again, it is where it was.
        assert.equal(kept(place, next.length, keyOf), place)
      },
    }
  }
  const showing = (start: number, end = start + 10) => ({
    end,
    focused: null,
    height: 200,
    start,
    tail: false,
  })
  const span = (indexes: number[]) => `${indexes[0]}..${indexes.at(-1)}`

  // As many as are measured on either side, and no more than there are.
  const plain = list(rows(1000))

  assert.equal(span(plain.made()), '0..23')
  plain.hear(showing(0))
  plain.hear({
    start: 500,
  })
  assert.equal(span(plain.made()), '480..519')
  plain.hear(showing(995, 1000))
  assert.equal(plain.made().at(-1), 999)

  // It renders again when it has come a few rows, and not for each of them.
  assert.equal(plain.hear(showing(500)), true)
  assert.equal(plain.hear(showing(503, 514)), false)
  assert.equal(plain.hear(showing(504, 515)), true)

  // A count that is no number is no reason to render again and again.
  const broken = kept(begin(3, false, 13, undefined), Number.NaN, undefined)
  assert.equal(kept(broken, Number.NaN, undefined), broken)

  // One with nothing in it, and then something.
  const none = list([])

  assert.deepEqual(none.made(), [])
  none.put(rows(5))
  assert.equal(span(none.made()), '0..4')

  // Rows put before the first are counted, a few or many, and so are those taken from there.
  for (const [next, before] of [
    [rows(1010, -10), 10],
    [rows(4000, -3000), 3000],
    // A log that is kept as long as it was.
    [rows(1000, 25), -25],
    // Some before and some after.
    [rows(1100, -40), 40],
    // At the end, which is no reason to move.
    [rows(1200), 0],
    // Every other one gone, and the one after it with them. It is known by row 496.
    [rows(1000).filter((_, index) => index % 2 === 0), -248],
    // Nothing that was there, and all that was there the other way round.
    [rows(1000, 5000), 0],
    [rows(1000).reverse(), 0],
  ] as const) {
    const moving = list(rows(1000))

    moving.hear(showing(500))
    moving.put([...next])
    assert.equal(moving.before(), before)
    assert.ok(moving.made().includes(500 + before))

    // What the host says until it has drawn them is of the rows there were.
    moving.hear({
      before: 0,
      count: 1000,
      start: 520,
    })
    assert.equal(moving.before(), before)
    assert.ok(moving.made().includes(520 + before))

    // More come before it is heard of again.
    for (let more = 1; more <= 50; more += 1) {
      moving.put([...rows(more, 9000).reverse(), ...next])
    }

    assert.equal(moving.before(), before + 50)
    assert.ok(moving.made().includes(570 + before))
  }

  // At its end it stays there, however many come.
  const chat = list(rows(1000), true)

  assert.equal(span(chat.made()), '984..999')
  chat.hear({
    ...showing(990, 1000),
    tail: true,
  })
  chat.put(rows(1300))
  assert.ok(chat.made().includes(1290))
  assert.equal(chat.made().at(-1), 1299)

  // The row with the keyboard is made wherever the list is, and wherever the row goes.
  const typed = list(rows(1000))

  typed.hear({
    ...showing(0),
    focused: 3,
  })
  typed.hear({
    start: 500,
  })
  assert.deepEqual(typed.made().slice(0, 2), [3, 480])
  typed.put(rows(1010, -10))
  assert.equal(typed.made()[0], 13)
  // One between it and the view goes.
  typed.put(rows(1010, -10).filter((key) => key !== 'row 100'))
  assert.equal(typed.made()[0], 13)
  typed.hear(showing(510))
  assert.notEqual(typed.made()[0], 13)
}

// `app.json`: what the schema lets through, and what macOS is told from it.
{
  assert.equal(slugOf('@acme/notes'), 'acme-notes')
  assert.equal(slugOf(undefined), 'app')

  assert.equal(
    wrong(
      {
        identifier: 'com.example.notes',
        macos: {
          infoPlist: {
            anything: [1, true],
          },
        },
        scheme: ['notes', 'notes-dev'],
      },
      schema
    ),
    undefined
  )
  assert.equal(
    wrong(
      {
        scheme: 'notes',
      },
      schema
    ),
    undefined
  )
  assert.match(
    wrong(
      {
        identifer: 'com.example.notes',
      },
      schema
    ) ?? '',
    /app\.json has no identifer/u
  )
  assert.match(
    wrong(
      {
        identifier: 'notes',
      },
      schema
    ) ?? '',
    /app\.json\.identifier cannot be "notes"/u
  )
  assert.match(
    wrong(
      {
        scheme: ['notes', 'My App'],
      },
      schema
    ) ?? '',
    /app\.json\.scheme\[1\] cannot be "My App"/u
  )
  assert.match(
    wrong(
      {
        macos: {
          category: 7,
        },
      },
      schema
    ) ?? '',
    /app\.json\.macos\.category must be string, not number/u
  )

  assert.equal(
    plist({
      'a<b': ['x & y', true, 2, 1.5],
    }),
    '<dict><key>a&#60;b</key><array><string>x &#38; y</string><true/><integer>2</integer><real>1.5</real></array></dict>'
  )

  // What an app is entitled to is a key and what it is set to, written as the file `codesign`
  // is given.
  assert.match(
    wrong(
      {
        macos: {
          entitlements: true,
        },
      },
      schema
    ) ?? '',
    /app\.json\.macos\.entitlements must be object, not boolean/u
  )
  assert.match(
    document({
      'com.apple.security.device.camera': true,
    }),
    /^<\?xml .*<plist version="1\.0"><dict><key>com\.apple\.security\.device\.camera<\/key><true\/><\/dict><\/plist>\n$/su
  )

  const told = info(
    {
      identifier: 'com.example.notes',
      macos: {
        infoPlist: {
          CFBundleName: 'Other',
        },
      },
      linux: {},
      name: 'Notes',
      scheme: ['notes'],
      slug: 'notes',
      version: '1.2',
      windows: {},
    },
    'Notes'
  )

  // The build is the version unless it is given, and `infoPlist` has the last word.
  assert.equal(told.CFBundleVersion, '1.2')
  assert.equal(told.CFBundleName, 'Other')
  assert.deepEqual(told.CFBundleURLTypes, [
    {
      CFBundleURLName: 'com.example.notes',
      CFBundleURLSchemes: ['notes'],
    },
  ])
  assert.equal('CFBundleIconFile' in told, false)

  // An icon for every system, and a system's own in its place: each is found from the app,
  // and only what its system takes is let through. One that is not there is said at once.
  const app = realpathSync(mkdtempSync(join(tmpdir(), 'react-gpui-')))
  const write = (described: object) =>
    writeFileSync(join(app, 'app.json'), JSON.stringify(described))

  for (const file of ['all.png', 'win.ico', 'tux.svg']) {
    writeFileSync(join(app, file), '')
  }

  mkdirSync(join(app, 'Mark.icon'))
  write({
    icon: 'all.png',
    linux: {
      icon: 'tux.svg',
    },
    macos: {
      icon: 'Mark.icon',
    },
    windows: {
      icon: 'win.ico',
    },
  })

  const own = config(app)

  assert.equal(own.icon, join(app, 'all.png'))
  assert.equal(own.linux.icon, join(app, 'tux.svg'))
  assert.equal(own.windows.icon, join(app, 'win.ico'))

  // One made in Icon Composer goes by its own name.
  const composed = info(own, 'Notes')

  assert.equal(composed.CFBundleIconFile, 'Mark')
  assert.equal(composed.CFBundleIconName, 'Mark')
  write({
    icon: 'all.png',
  })

  const shared = info(config(app), 'Notes')

  assert.equal(shared.CFBundleIconFile, 'icon')
  assert.equal('CFBundleIconName' in shared, false)
  write({
    windows: {
      icon: 'Mark.icon',
    },
  })
  assert.throws(
    () => config(app),
    /app\.json\.windows\.icon cannot be "Mark\.icon"/u
  )
  write({
    linux: {
      icon: 'gone.png',
    },
  })
  assert.throws(() => config(app), /there is no icon at .*gone\.png/u)
  rmSync(app, {
    recursive: true,
  })
}

// A Linux desktop knows an app by its slug, which is what its windows say they are of.
assert.equal(
  desktop(
    {
      name: 'Notes',
      slug: 'acme-notes',
    } as Config,
    '/opt/acme-notes/acme-notes',
    'acme-notes'
  ),
  `[Desktop Entry]
Type=Application
Name=Notes
Exec=/opt/acme-notes/acme-notes
Icon=acme-notes
StartupWMClass=acme-notes
Terminal=false
`
)

// A packaged Windows program opens no console window: the number that says which kind it is
// is 92 bytes into the header that the program says the place of.
{
  const program = Buffer.alloc(512)

  program.write('MZ', 'latin1')
  program.writeUInt32LE(128, 0x3c)
  program.writeUInt16LE(3, 128 + 0x5c)
  assert.equal(windowed(program).readUInt16LE(128 + 0x5c), 2)
  assert.throws(() => windowed(Buffer.alloc(512)), /not a Windows program/u)
}

// A Mac app is signed with the one Developer ID Application certificate in the keychain, or
// the one that is named, and notarized only with a certificate and credentials.
{
  const hash = (letter: string) => letter.repeat(40)
  const listing = (...names: string[]) =>
    names
      .map(
        (name, index) =>
          `  ${index + 1}) ${hash('ABCDEF'[index] ?? 'A')} "${name}"`
      )
      .join('\n')
  const development = 'Apple Development: Ada (AAAAAAAAAA)'
  const first = 'Developer ID Application: Ada (BBBBBBBBBB)'
  const second = 'Developer ID Application: Acme (CCCCCCCCCC)'

  assert.deepEqual(signer(false, {}, listing(development)), {
    identity: undefined,
    name: undefined,
    profile: undefined,
  })
  assert.deepEqual(signer(false, {}, listing(development, first)), {
    identity: hash('B'),
    name: first,
    profile: undefined,
  })
  // The same certificate in two keychains is one certificate.
  assert.equal(
    signer(
      false,
      {},
      `${listing(development, first)}\n${listing(development, first)}`
    ).identity,
    hash('B')
  )
  assert.throws(
    () => signer(false, {}, listing(development, first, second)),
    /has 2 Developer ID Application certificates/u
  )
  assert.equal(
    signer(
      false,
      {
        APPLE_SIGNING_IDENTITY: second,
      },
      listing(development, first, second)
    ).identity,
    second
  )
  assert.throws(
    () =>
      signer(
        true,
        {
          APPLE_KEYCHAIN_PROFILE: 'notary',
        },
        listing(development)
      ),
    /no Developer ID Application certificate/u
  )
  assert.throws(
    () => signer(true, {}, listing(first)),
    /APPLE_KEYCHAIN_PROFILE/u
  )
  assert.equal(
    signer(
      true,
      {
        APPLE_KEYCHAIN_PROFILE: 'notary',
      },
      listing(first)
    ).profile,
    'notary'
  )
}

// An app's variables: its `.env` files for the mode, then what the shell set. A value Bun
// loaded from a file of another mode does not count as the shell's.
{
  const root = mkdtempSync(join(tmpdir(), 'react-gpui-env-'))
  const file = (name: string, text: string) =>
    writeFileSync(join(root, name), text)

  file('.env', 'PUBLIC_A=base\nPUBLIC_B="two words" # note\nSECRET=no\n')
  file('.env.development', 'PUBLIC_A=dev\n')
  file('.env.production', 'PUBLIC_A=prod\n')

  const variables = publicEnv(root, {
    PUBLIC_A: 'dev',
    PUBLIC_C: 'shell',
    HOME: '/',
  })

  assert.deepEqual(variables('production'), {
    'process.env.PUBLIC_A': '"prod"',
    'process.env.PUBLIC_B': '"two words"',
    'process.env.PUBLIC_C': '"shell"',
  })

  // Read again for each bundle, so that a change shows without a restart.
  file('.env.local', 'PUBLIC_A=mine\n')
  assert.equal(variables('development')['process.env.PUBLIC_A'], '"mine"')

  rmSync(root, {
    recursive: true,
  })
}

// The host hears of what React puts on the screen and of nothing else. A render that suspends is
// thrown away without a word, and whatever the host had of it would stay for good.
{
  const sent: unknown[][] = []

  Object.assign(globalThis, {
    __host: (op: string, payload: string) => {
      if (op === 'commit') {
        sent.push(...JSON.parse(payload))
      }
    },
  })

  const { createElement: h, Suspense, use } = await import('react')
  const { render } = await import('./src/reconciler')
  // React holds back what replaces a fallback for up to 300 ms.
  const settle = () => new Promise((resolve) => setTimeout(resolve, 400))
  const texts = () =>
    sent.filter(([op]) => op === 'text').map(([, , text]) => text)
  let wake: (text: string) => void = () => undefined
  const late = new Promise<string>((resolve) => {
    wake = resolve
  })
  const Late = () => use(late)

  render(
    h(
      Suspense,
      {
        fallback: h('view', null, 'wait'),
      },
      h('view', null, 'early', h(Late))
    )
  )
  await settle()
  assert.deepEqual(texts(), ['wait'])

  wake('late')
  await settle()
  assert.deepEqual(texts(), ['wait', 'early', 'late'])

  // Each is made once, and is somewhere in the tree. Text has no props to send.
  const created = sent.filter(([op]) => op === 'create')
  const placed = sent.filter(([op]) => op === 'append' || op === 'insert')

  assert.equal(created.length, 5)
  assert.deepEqual(
    new Set(placed.map(([, , id]) => id)),
    new Set(created.map(([, id]) => id))
  )
  assert.equal(sent.filter(([op]) => op === 'props').length, 2)
}

// What a package draws goes to the host by its own name, with what any view has. An event of its
// own can have the name of one of the host's.
{
  const sent: unknown[][] = []

  Object.assign(globalThis, {
    __host: (op: string, payload: string) => {
      if (op === 'commit') {
        sent.push(...JSON.parse(payload))
      }

      return op === 'draws' ? String(payload === '"ui.dialog"') : undefined
    },
  })

  const { createElement: h } = await import('react')
  const { requireNativeComponent } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const Dialog = requireNativeComponent<{
    animation?: object
    anchor?: unknown
    dragging: boolean
    onClose?: (event: unknown) => void
    onDragStart?: (event: unknown) => void
    open?: boolean
    style: object
    tooltip?: string
  }>('ui.dialog')
  const closed: unknown[] = []

  // @ts-expect-error: the host is told what a component listens to by this name.
  requireNativeComponent<{ events: string[] }>('ui.dialog')
  assert.throws(
    () => requireNativeComponent('ui.other')({}),
    /no package built into this app's host draws "ui.other"/u
  )
  render(
    h(Dialog, {
      dragging: true,
      onClose: (event) => closed.push(event),
      onDragStart: (event) => closed.push(event),
      style: { opacity: { default: 1, ':open': 0.5 } },
      tooltip: 'more',
    })
  )
  await new Promise((resolve) => setTimeout(resolve, 50))

  const [, id] =
    sent.find(([op, , kind]) => op === 'create' && kind === 'ui.dialog') ?? []
  const [, , props] =
    sent.find(([op, node]) => op === 'props' && node === id) ?? []

  assert.deepEqual(props, {
    dragging: true,
    events: ['close', 'dragStart'],
    style: [{ d: { opacity: 1 } }, { d: { opacity: 0.5 }, is: ['open'] }],
  })
  assert.ok(sent.some(([op, , kind]) => op === 'create' && kind === 'tooltip'))

  const { __dispatch: dispatch } = globalThis as unknown as {
    __dispatch: (kind: string, payload: string) => void
  }

  // What a package sends reaches the handler as it is, also by the names the host has.
  dispatch('event', JSON.stringify({ id, type: 'close', sent: null }))
  dispatch(
    'event',
    JSON.stringify({ id, type: 'dragStart', sent: { id: 'a', value: 3 } })
  )
  assert.deepEqual(closed, [
    { type: 'close' },
    { id: 'a', type: 'dragStart', value: 3 },
  ])

  // An animation ends on the style of the state the component is in.
  const style = { opacity: { default: 1, ':open': 0.5 } }
  const animation = { duration: 100, from: { opacity: 0 } }
  const ends = async (open: boolean, opacity: number) => {
    sent.length = 0
    render(h(Dialog, { animation, dragging: true, open, style }))
    await new Promise((resolve) => setTimeout(resolve, 50))

    const [, , next] = sent.find(([op]) => op === 'props') ?? []

    return JSON.stringify(next).includes(`"to":{"opacity":${opacity}}`)
  }

  assert.ok(await ends(true, 0.5))
  assert.ok(await ends(false, 1))

  // A prop that cannot be sent is reported by the component it is on, and what comes after it
  // still is sent.
  const { error } = console
  const reported: unknown[] = []
  const anchor: { self?: unknown } = {}

  anchor.self = anchor
  console.error = (...args: unknown[]) => reported.push(args[0])
  sent.length = 0
  render(h(Dialog, { anchor, dragging: true, style }))
  await new Promise((resolve) => setTimeout(resolve, 50))
  console.error = error
  assert.deepEqual(reported, ['<ui.dialog>:'])
  assert.ok(await ends(true, 0.5))
}

// All that is asked for before a frame is called in it, once the host is told, and what those
// ask for is for the next. This is last: it puts the app's own globals in place of Bun's.
{
  const { console: bun } = globalThis
  const asked: string[] = []
  const logged: string[] = []
  const ran: string[] = []

  Object.assign(globalThis, {
    __host: (op: string, payload: string) => {
      asked.push(op)

      if (op === 'log') {
        logged.push(JSON.parse(payload).message)
      }

      return op === 'now' ? '0' : undefined
    },
    HermesInternal: {
      // As Hermes calls it, of a promise that nobody caught in time.
      enablePromiseRejectionTracker: (tracker: {
        onHandled: (id: number) => void
        onUnhandled: (id: number, error: unknown) => void
      }) => {
        tracker.onUnhandled(0, 'no server')
        tracker.onHandled(0)
      },
    },
  })
  await import('./src/runtime')
  assert.deepEqual(logged, ['Uncaught (in promise): no server'])

  const { __dispatch: dispatch, requestAnimationFrame: frame } =
    globalThis as unknown as {
      __dispatch: (kind: string, payload: string) => void
      requestAnimationFrame: (fn: () => void) => number
    }

  frame(() => {
    ran.push('first')
    cancelAnimationFrame(third)
    frame(() => ran.push('next'))
  })
  frame(() => {
    throw new Error('one of them fails')
  })
  const third = frame(() => ran.push('cancelled'))
  frame(() => ran.push('last'))
  dispatch('frame', 'null')
  assert.deepEqual(ran, ['first', 'last'])
  dispatch('frame', 'null')
  dispatch('frame', 'null')
  assert.deepEqual(ran, ['first', 'last', 'next'])
  assert.equal(asked.filter((op) => op === 'frame').length, 2)
  globalThis.console = bun
}

console.log('react-gpui: all checks passed')

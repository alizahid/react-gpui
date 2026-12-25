// What can be checked from code, run on launch. Each check shows here and prints to the
// terminal. It opens and closes the other windows as it goes.

import type {
  FocusHandle,
  ViewHandle,
  VisibleRangeEvent,
  WindowHandle,
} from '@react-gpui/core'
import { app, Text, View } from '@react-gpui/core'
import { storage } from '@react-gpui/storage'
import type { RefObject } from 'react'
import { useEffect, useRef, useState } from 'react'
import { actions, commands, fuzzy, search } from './commands'
import type { State } from './index'
import { PANEL, ROW } from './palette'
import { seen, until } from './probe'
import { Bar, Button, colors } from './ui'

function expect(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw new Error(message)
  }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Whether the list shows this row. */
const shows = (row: number) => (range: VisibleRangeEvent) =>
  range.start <= row && row < range.end

interface Props {
  home: RefObject<WindowHandle | null>
  patch: (next: Partial<State>) => void
}

const checks: Record<string, (props: Props) => Promise<string> | string> = {
  'fuzzy: ranking': () => {
    expect(fuzzy('xyz', 'open window') === null, 'matched nothing')
    expect(fuzzy('opwi', 'open window')?.hits.join() === '0,1,5,6', 'hits')
    const [best] = search('hide oth', [])
    expect(best?.command.id === 'hide-others', `best is ${best?.command.title}`)
    expect(search('react git', [])[0]?.command.id === 'github', 'react git')
    const [first] = search('', ['quit'])
    expect(first?.command.id === 'quit', 'recent is not first')
    return 'substring, letters in order, recents'
  },
  'fuzzy: speed': () => {
    const queries = ['o', 'op', 'open', 'opwinfi', 'zzzz', '']
    const times = queries.map((query) => {
      const started = performance.now()
      const { length } = search(query, [])
      return `"${query}" ${length} in ${(performance.now() - started).toFixed(1)}ms`
    })
    return `${commands.length} commands: ${times.join(', ')}`
  },
  'actions call the app': () => {
    const calls: string[] = []
    const call = (name: string) => () => {
      calls.push(name)
    }
    const fake = {
      ...app,
      openUrl: call('openUrl'),
      hideOthers: call('hideOthers'),
      showAll: call('showAll'),
      hide: call('hide'),
      quit: call('quit'),
    }
    for (const command of actions) {
      command.run({
        app: fake,
        openPreferences: call('preferences'),
        confirmQuit: call('confirm'),
      })
    }
    expect(
      calls.join() === 'openUrl,hideOthers,showAll,hide,preferences,confirm',
      calls.join()
    )
    return `${calls.join()} (the real ones are not run)`
  },
  'storage keeps recents': () => {
    const before = storage.get<string[]>('recent')
    storage.set('recent', ['github'])
    const kept = storage.get<string[]>('recent')
    storage.set('recent', before ?? [])
    expect(kept?.[0] === 'github', `${kept}`)
    return 'round-trip'
  },
  'popUp palette opens at its size': async ({ patch }) => {
    patch({ open: true, query: '', selected: 0 })
    await until('palette.open')
    const size = await until<{ width: number; height: number }>('palette.size')
    expect(size.width === 640 && size.height === 420, JSON.stringify(size))
    return `${size.width}×${size.height}`
  },
  'palette: traffic lights moved away': async () => {
    const lights = await until<{ x: number } | null>(
      'palette.lights',
      (value) => value !== null
    )
    expect(lights?.x === -100, JSON.stringify(lights))
    return 'reported at x -100 (look at the window to see them gone)'
  },
  'ref.focus() on a view takes the field’s keyboard': async () => {
    const { button } = await until<{ button: FocusHandle }>('palette.refs')
    button.focus()
    await until('button.focused', () => true, 1000)
    await until('palette.blurred', () => true, 1000)
    return 'view onFocus, field onBlur (so autoFocus had given it the keyboard)'
  },
  'ref.focus() on the field takes it back': async () => {
    const { search: field } = await until<{ search: FocusHandle }>(
      'palette.refs'
    )
    const early = seen.has('palette.focused')
    seen.delete('palette.focused')
    field.focus()
    await until('button.blurred', () => true, 1000)
    await until('palette.focused', () => true, 1000)
    seen.set('autofocus.said', early)
    return 'view onBlur, field onFocus'
  },
  'autoFocus calls onFocus': () => {
    expect(
      seen.get('autofocus.said'),
      'the field took the keyboard and said nothing'
    )
    return 'onFocus'
  },
  'list scrolls to the selection': async ({ patch }) => {
    patch({ selected: 3000 })
    await until('palette.visible', shows(3000))
    patch({ selected: 0 })
    await until('palette.visible', shows(0))
    return `row 3000 and back, rows of ${ROW}px`
  },
  'list shows the top of new results': async ({ patch }) => {
    patch({ selected: 500 })
    await until('palette.visible', shows(500))
    patch({ query: 'open note', selected: 0 })
    await until('palette.visible', shows(0))
    patch({ query: '' })
    return 'row 0'
  },
  'spring opens the action panel': async ({ patch }) => {
    for (const key of [...seen.keys()].filter((k) => k.startsWith('panel.'))) {
      seen.delete(key)
    }
    patch({ actions: true })
    await until(`panel.${PANEL}`)
    const steps = [...seen.keys()].filter((key) => key.startsWith('panel.'))
    patch({ actions: false })
    await until('panel.0')
    expect(steps.length > 3, `jumped: ${steps.join()}`)
    return `${steps.length} heights seen on the way to ${PANEL}`
  },
  'HUD: a transparent popUp that leaves focus alone': async ({ patch }) => {
    seen.delete('palette.blurred')
    patch({ hud: 'Checking' })
    await until('hud.open')
    await sleep(300)
    const blurred = seen.has('palette.blurred')
    patch({ hud: '' })
    expect(!blurred, 'the search field lost the keyboard')
    return 'palette kept the keyboard'
  },
  'floating window opens': async ({ patch }) => {
    patch({ preferences: true })
    await until('preferences.open')
    await sleep(200)
    patch({ preferences: false })
    return 'painted, then closed'
  },
  'dialog window opens': async ({ patch }) => {
    patch({ confirm: true })
    await until('confirm.open')
    await sleep(300)
    patch({ confirm: false })
    return 'painted, then closed'
  },
  'window can be reopened': async ({ patch }) => {
    patch({ open: false })
    await sleep(200)
    seen.delete('palette.open')
    patch({ open: true })
    await until('palette.open')
    const { button } = await until<{ button: FocusHandle }>('palette.refs')
    seen.delete('palette.blurred')
    button.focus()
    await until('palette.blurred', () => true, 1000)
    patch({ open: false })
    return 'opened anew, with the keyboard in its field'
  },
  'window handle: setTitle': async ({ home }) => {
    expect(home.current, 'no ref')
    home.current.setTitle('Palette: checking')
    await sleep(100)
    home.current.setTitle('Palette')
    return 'called (not read back: there is no getter)'
  },
}

interface Result {
  detail: string
  ok: boolean
}

export function Checks(props: Props) {
  const [results, setResults] = useState<Record<string, Result>>({})
  const list = useRef<ViewHandle>(null)
  const running = useRef(false)

  const run = async () => {
    if (running.current) {
      return
    }
    running.current = true
    setResults({})
    let passed = 0
    for (const [name, check] of Object.entries(checks)) {
      let result: Result
      try {
        // biome-ignore lint/performance/noAwaitInLoops: one at a time, they share windows
        result = { ok: true, detail: await check(props) }
        passed += 1
      } catch (error) {
        result = { ok: false, detail: String(error) }
      }
      console.log(
        `[check] ${result.ok ? 'PASS' : 'FAIL'} ${name}: ${result.detail}`
      )
      setResults((all) => ({ ...all, [name]: result }))
    }
    console.log(`[check] done: ${passed}/${Object.keys(checks).length}`)
    props.patch({
      actions: false,
      confirm: false,
      hud: '',
      open: false,
      preferences: false,
    })
    running.current = false
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when first shown
  useEffect(() => {
    // The home window has to be open before another can be.
    const timer = setTimeout(run, 500)
    return () => clearTimeout(timer)
  }, [])

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View
        ref={list}
        style={{ flex: 1, gap: 6, overflow: 'scroll', fontSize: 12 }}
      >
        <View style={{ alignItems: 'start' }}>
          <Button label="Run checks again" onPress={run} />
        </View>
        {Object.entries(results).map(([name, { ok, detail }]) => (
          <View key={name} style={{ flexDirection: 'row', gap: 8 }}>
            <Text style={{ color: ok ? colors.good : colors.bad, width: 36 }}>
              {ok ? 'PASS' : 'FAIL'}
            </Text>
            <Text style={{ width: 240 }}>{name}</Text>
            <Text style={{ color: colors.muted, flex: 1, minWidth: 0 }}>
              {detail}
            </Text>
          </View>
        ))}
      </View>
      <Bar target={list} />
    </View>
  )
}

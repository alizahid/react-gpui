// What can be checked from code, in real windows. Each check shows here and prints to the
// terminal. What needs a key or a click is not here.
//
// macOS does not draw a window that is covered, minimized or on another Space, so nothing in
// one is laid out until it shows again, and only the window in use hears focus. A check that
// fails for want of either is skipped, and says so: leave the windows in front to run them all.

import type {
  FocusHandle,
  ListHandle,
  ViewHandle,
  WindowHandle,
} from '@react-gpui/core'
import {
  List,
  native,
  StyleSheet,
  Text,
  TextBox,
  useTheme,
  useWindowSize,
  View,
  Window,
} from '@react-gpui/core'
import { storage } from '@react-gpui/storage'
import { dataFolder, onSaved, readText, writeText } from 'notes-module'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { parse } from './markdown'
import { blank, find, titleOf } from './notes'
import { Button, styles } from './ui'

function expect(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw new Error(message)
  }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

const LINE = 20
const text = { fontSize: 14, lineHeight: LINE }
const unicode = 'naïve 日本語 👩‍👩‍👧 🇵🇰\nمرحبا بالعالم\nשלום עולם'
const themes: string[] = []
const probe = StyleSheet.create(({ theme }) => {
  themes.push(theme)

  return { box: { height: 4, opacity: theme === 'dark' ? 1 : 0.5 } }
})

/** The checks that need their window drawn, and those that need it in use as well. */
const DRAWN =
  /^(?:TextBox|scroll|ref\.|controlled|List|second window: remSize)/u
const IN_USE = /^(?:ref\.|controlled)/u

/** Whether the checks window is the one in use, and whether it has been all of this check. */
const use = { now: true, since: true }
const watch = StyleSheet.create(({ window }) => {
  use.now = window.active
  use.since &&= window.active

  return { box: {} }
})

interface Stage {
  /** Renders beside the checks window: another window. */
  open: (node: ReactNode) => void
  setTheme: (theme: 'light' | 'dark' | 'system') => void
  /** Renders in the checks window, in place of what was there. */
  show: (node: ReactNode) => void
  theme: () => string
}

/** Resolves with what the rendered node gives back. */
const given = <T,>(render: (done: (value: T) => void) => void) =>
  new Promise<T>(render)

/** A field as tall as its text, and how tall that came out. */
const height = (stage: Stage, key: string, value: string) =>
  given<number>((done) =>
    stage.show(
      <View
        key={key}
        onLayout={(event) => done(event.height)}
        style={{ width: 300, flexShrink: 0 }}
      >
        <TextBox autoResize multiline style={text} value={value} />
      </View>
    )
  )

/**
 * Whether the window that `put` renders in draws what is put in it. Asked twice over, since a
 * new window draws once even if it is covered.
 */
async function draws(put: (node: ReactNode) => void) {
  const once = () =>
    Promise.race([
      given<boolean>((done) =>
        put(
          <View
            key={`drawn ${performance.now()}`}
            onLayout={() => done(true)}
            style={{ height: 1 }}
          />
        )
      ),
      sleep(1000).then(() => false),
    ])

  return (await once()) && (await once())
}

/** Why a check that failed could not have passed, if it could not. */
async function hindered(name: string, stage: Stage) {
  if (IN_USE.test(name) && !use.since) {
    return 'the window was not the one in use'
  }

  if (!DRAWN.test(name)) {
    return
  }

  // One that draws in a window of its own is asked about a window like it.
  const drawn = await draws(
    name.startsWith('second window')
      ? (node) =>
          stage.open(
            <Window height={200} key="drawn" title="drawn" width={360}>
              {node}
            </Window>
          )
      : stage.show
  )

  stage.open(null)

  return drawn ? undefined : 'the window was covered, so it was not drawn'
}

function Size({ done }: { done: (size: string) => void }) {
  const size = useWindowSize()

  return (
    <View
      onLayout={() => done(`${size.width}x${size.height}`)}
      style={styles.app}
    >
      <Text>A second window</Text>
    </View>
  )
}

const checks: Record<string, (stage: Stage) => Promise<string>> = {
  'native module: write, read, event': async () => {
    const path = `${dataFolder()}/checks/note.md`
    const saved: string[] = []
    const stop = onSaved((at) => saved.push(at))

    await writeText(path, unicode)
    const got = await readText(path)
    await sleep(50)
    stop()
    expect(got === unicode, `read back ${JSON.stringify(got)}`)
    expect(saved.join() === path, `saved events: ${saved}`)

    return path
  },
  'native module: errors': async () => {
    const said = await readText('/nowhere/at/all.md').catch(String)

    expect(said.includes('could not read'), said)

    for (const call of [
      () => native('notes').call('nope'),
      () => native('nope').call('nope'),
    ]) {
      let threw = false

      try {
        call()
      } catch {
        threw = true
      }

      expect(threw, 'did not throw')
    }

    return said
  },
  'native module: 1 MB round trip': async () => {
    const path = `${dataFolder()}/checks/big.md`
    const big = 'é日👍 '.repeat(100_000)
    const started = performance.now()

    await writeText(path, big)
    expect((await readText(path)) === big, 'differs')

    return `${big.length} characters in ${Math.round(performance.now() - started)}ms`
  },
  'storage: unicode, encrypted on disk': async () => {
    storage.set('check', { unicode })
    const kept = storage.get<{ unicode: string }>('check')
    // Reading it as text fails, which also says that the file is there.
    const read = await readText(`${dataFolder()}/storage.bin`).catch(String)

    storage.delete('check')
    expect(kept?.unicode === unicode, 'differs')
    expect(read.includes('valid UTF-8'), 'storage.bin reads as text')
    expect(storage.get('check') === undefined, 'not deleted')

    return 'written when set returns'
  },
  'markdown, titles, search': () => {
    const kinds = parse('# A\n\n- b\n> c\n```\n# d\n```\ne')
      .map((block) => block.kind)
      .join()

    expect(kinds === 'h1,item,quote,code,text', kinds)
    expect(titleOf('\n## Café\nmore') === 'Café', 'title')
    expect(find([blank('ÉCOLE')], 'école').length === 1, 'not found')

    return Promise.resolve('ok')
  },
  'TextBox: rows of unicode text': async (stage) => {
    const three = await height(stage, 'three', unicode)
    const wrapped = await height(stage, 'wrapped', '日本語テキスト'.repeat(20))

    expect(three === 3 * LINE, `three lines are ${three}px`)
    expect(wrapped > LINE, `CJK did not wrap: ${wrapped}px`)

    return `3 lines ${three}px, long CJK line ${wrapped / LINE} rows`
  },
  'TextBox: 5000 lines': async (stage) => {
    const body = Array.from({ length: 5000 }, (_, at) => `line ${at}`)
    const started = performance.now()
    const tall = await height(stage, 'long', body.join('\n'))
    const took = Math.round(performance.now() - started)

    expect(tall === 5000 * LINE, `${tall}px`)

    return `laid out in ${took}ms`
  },
  'scroll: a long field, to its end': async (stage) => {
    const view = { current: null as ViewHandle | null }
    const at = await given<{ y: number; maxY: number }>((done) =>
      stage.show(
        <View
          key="scroll"
          onScroll={done}
          ref={view}
          style={{ height: 100, overflow: 'scroll' }}
        >
          <View
            onLayout={() =>
              view.current?.scrollTo({ y: Number.POSITIVE_INFINITY })
            }
            style={{ flexShrink: 0 }}
          >
            <TextBox
              autoResize
              multiline
              style={text}
              value={'x\n'.repeat(100)}
            />
          </View>
        </View>
      )
    )

    expect(at.y > 0 && at.y === at.maxY, `${at.y} of ${at.maxY}`)

    return `at ${at.y}px`
  },
  'ref.focus(), ref.blur(), and the text the host holds': async (stage) => {
    const field = { current: null as FocusHandle | null }
    const events: string[] = []

    stage.show(
      <TextBox
        key="focus"
        multiline
        onBlur={() => events.push('blur')}
        onFocus={(event) => events.push(event.value)}
        ref={field}
        style={text}
        value={unicode}
      />
    )
    await sleep(100)
    field.current?.focus()
    await sleep(200)
    field.current?.blur()
    await sleep(200)
    expect(events[0] === unicode, `focus said ${JSON.stringify(events[0])}`)
    expect(events[1] === 'blur', `then ${events[1]}`)

    return 'focused with its text whole, then blurred'
  },
  'controlled value changed by code': async (stage) => {
    const field = { current: null as FocusHandle | null }
    let held = ''
    const render = (value: string) =>
      stage.show(
        <TextBox
          key="controlled"
          onFocus={(event) => {
            held = event.value
          }}
          ref={field}
          style={text}
          value={value}
        />
      )

    render('before')
    await sleep(100)
    render('after ✓')
    await sleep(100)
    field.current?.focus()
    await sleep(200)
    expect(held === 'after ✓', `the field holds ${JSON.stringify(held)}`)

    return 'the field follows'
  },
  'ref.focus() and another scrollIntoView() together': async (stage) => {
    const field = { current: null as FocusHandle | null }
    const other = { current: null as ViewHandle | null }
    let focused = false

    stage.show(
      <View key="two">
        <TextBox
          onFocus={() => {
            focused = true
          }}
          ref={field}
          style={text}
        />
        <View ref={other} style={{ height: 4 }} />
      </View>
    )
    await sleep(100)
    field.current?.focus()
    other.current?.scrollIntoView()
    await sleep(300)
    expect(focused, 'focus() was dropped: the host keeps one request a frame')

    return 'both done'
  },
  'List: 1000 notes, scrollToIndex': async (stage) => {
    const list = { current: null as ListHandle | null }
    const rendered = new Set<number>()

    stage.show(
      <List
        data={Array.from({ length: 1000 }, (_, id) => ({ id }))}
        key="list"
        ref={list}
        renderItem={({ item }) => {
          rendered.add(item.id)

          return <Text>Note {item.id}</Text>
        }}
        style={{ height: 100 }}
      />
    )
    await sleep(200)
    const first = rendered.size

    list.current?.scrollToIndex({ index: 900 })
    await sleep(300)
    expect(first > 0 && first < 100, `${first} rendered at first`)
    expect(rendered.has(900), 'item 900 never rendered')

    return `${first} rendered at first, then got to 900`
  },
  'second window: opens, useWindowSize, title': async (stage) => {
    const handle = { current: null as WindowHandle | null }
    const size = await given<string>((done) =>
      stage.open(
        <Window
          height={200}
          key="second"
          ref={handle}
          title="Second"
          width={360}
        >
          <Size done={done} />
        </Window>
      )
    )

    // Not in `onLayout` itself: the host does not know the window yet, and drops the call.
    await sleep(100)
    handle.current?.setTitle('Second, renamed ✓')
    await sleep(100)
    stage.open(null)
    expect(size === '360x200', size)

    return size
  },
  'second window: remSize is what 1rem is': async (stage) => {
    const widths: number[] = []
    // Renders the window, then waits up to two seconds for its new size.
    const render = async (remSize?: number) => {
      const before = widths.length

      stage.open(
        <Window
          height={200}
          key="rem"
          remSize={remSize}
          title="rem"
          width={360}
        >
          <View
            onLayout={(event) => widths.push(event.width)}
            style={{ height: '1rem', width: '2rem' }}
          />
        </Window>
      )

      for (let i = 0; i < 40 && widths.length === before; i += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: waiting for a frame
        await sleep(50)
      }
    }

    await render(20)
    await render(32)
    await render()
    stage.open(null)
    expect(widths.join() === '40,64,32', `2rem was ${widths}`)

    return '40px, 64px, then 32px without the prop'
  },
  'window closed natively, then asked for again': async (stage) => {
    const handle = { current: null as WindowHandle | null }
    let layouts = 0
    let closes = 0
    const drawn = () => layouts
    const render = (key: string) =>
      stage.open(
        <Window
          height={200}
          key={key}
          onClose={() => {
            closes += 1
          }}
          ref={handle}
          title={key}
          width={360}
        >
          <View
            onLayout={() => {
              layouts += 1
            }}
            style={styles.app}
          />
        </Window>
      )

    render('closing')
    await sleep(500)
    // As the red button does.
    handle.current?.close()
    await sleep(300)
    expect(closes === 1, `onClose was called ${closes} times`)
    render('closing')
    await sleep(300)
    expect(drawn() === 1, `the same key drew ${drawn() - 1} more`)
    render('again')
    await sleep(500)
    stage.open(null)
    await sleep(300)
    expect(drawn() === 2, `${drawn()} windows drawn`)
    expect(closes === 1, 'onClose was called for a <Window> that was taken out')

    return 'onClose is heard; the same key stays closed, a new one opens'
  },
  'theme: light and dark': async (stage) => {
    stage.show(<View style={probe.box} />)
    const seen: string[] = []

    for (const theme of ['dark', 'light'] as const) {
      themes.length = 0
      stage.setTheme(theme)
      // biome-ignore lint/performance/noAwaitInLoops: one theme at a time
      await sleep(200)
      expect(stage.theme() === theme, `useTheme says ${stage.theme()}`)
      seen.push(themes.at(-1) ?? 'unchanged')
    }

    stage.setTheme(storage.get('theme') ?? 'system')
    expect(seen[0] === 'dark' && seen[1] === 'light', `StyleSheet: ${seen}`)

    return 'useTheme and StyleSheet follow'
  },
}

interface Result {
  detail: string
  state: 'PASS' | 'FAIL' | 'SKIP'
}

const COLORS = { PASS: '#16a34a', FAIL: '#dc2626', SKIP: '#d97706' } as const

export function Checks({ onClose }: { onClose: () => void }) {
  const [results, setResults] = useState<Record<string, Result>>({})
  const [fixture, show] = useState<ReactNode>(null)
  const [extra, open] = useState<ReactNode>(null)
  const { theme, setTheme } = useTheme()
  const now = useRef(theme)

  now.current = theme

  const run = async () => {
    const stage: Stage = { show, open, setTheme, theme: () => now.current }
    const counts = { PASS: 0, FAIL: 0, SKIP: 0 }

    setResults({})

    for (const [name, check] of Object.entries(checks)) {
      let result: Result

      use.since = use.now

      try {
        // biome-ignore lint/performance/noAwaitInLoops: one at a time, to say which broke
        const detail = await Promise.race([
          check(stage),
          sleep(8000).then(() => {
            throw new Error('timed out')
          }),
        ])

        result = { state: 'PASS', detail }
      } catch (error) {
        const why = await hindered(name, stage)

        result = why
          ? { state: 'SKIP', detail: why }
          : { state: 'FAIL', detail: String(error) }
      }

      counts[result.state] += 1
      console.log(`[check] ${result.state} ${name}: ${result.detail}`)
      setResults((all) => ({ ...all, [name]: result }))
    }

    show(null)
    open(null)
    console.log(`[check] done, ${counts.FAIL} failed, ${counts.SKIP} skipped`)
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when first shown
  useEffect(() => {
    run()
  }, [])

  return (
    <>
      <Window height={560} title="Notes checks" width={640}>
        <View style={[styles.app, styles.editor, { gap: 6 }]}>
          <View style={styles.row}>
            <Button label="Run again" onPress={run} />
            <Button label="Close" onPress={onClose} />
          </View>
          <View style={[styles.pane, { overflow: 'scroll', gap: 4 }]}>
            {Object.entries(results).map(([name, { state, detail }]) => (
              <View key={name}>
                <Text style={{ color: COLORS[state] }}>
                  {state} {name}
                </Text>
                <Text style={[styles.line, styles.muted]}>{detail}</Text>
              </View>
            ))}
          </View>
          <View style={{ height: 120, overflow: 'hidden' }}>{fixture}</View>
          <View style={watch.box} />
        </View>
      </Window>
      {extra}
    </>
  )
}

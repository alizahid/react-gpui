// `bun check.ts` checks the JavaScript half: the real reconciler, against a stand-in for the host.

import assert from 'node:assert/strict'
import type { VideoHandle, VideoProps } from './src/index'

const asked: { id: number; method: string; payload: object }[] = []
const kinds = new Map<number, string>()
const shown = new Map<number, Record<string, unknown>>()
const soon = globalThis.setImmediate
const failed: unknown[] = []

;(globalThis as Record<string, unknown>).__host = (
  op: string,
  payload = 'null'
) => {
  const data = JSON.parse(payload)

  if (op === 'runtime') {
    return JSON.stringify({
      platform: 'macos',
      theme: 'dark',
    })
  }
  if (op === 'draws') {
    return 'true'
  }
  if (op === 'log') {
    // The app's `console` is the host's.
    if (data.level === 'error') {
      failed.push(data.message)
    } else {
      process.stdout.write(`${data.message}\n`)
    }
  }
  if (op === 'timer') {
    soon(() => dispatch('timer', data.id))
  }
  if (op === 'native') {
    asked.push(data)
  }
  if (op === 'commit') {
    for (const [command, id, given] of data) {
      if (command === 'create') {
        kinds.set(id, given)
      } else if (command === 'props') {
        shown.set(id, given)
      }
    }
  }
}

const dispatch = (kind: string, payload: unknown) =>
  (
    globalThis as unknown as {
      __dispatch: (kind: string, payload: string) => void
    }
  ).__dispatch(kind, JSON.stringify(payload))

const { render } = await import('@react-gpui/core')
const { createElement, useState } = await import('react')
const { Video } = await import('./src/index')

/** React does its work a few turns after it is told of something. */
const settle = async () => {
  for (let turn = 0; turn < 50; turn += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one turn after the other is the point
    await new Promise((resolve) => soon(resolve))
  }
}

const heard: unknown[] = []
const refs: Record<string, VideoHandle | null> = {}
let change: (props: Partial<VideoProps>) => void

const one = (name: string, props: Partial<VideoProps>) =>
  createElement(Video, {
    'aria-label': name,
    onMutedChange: (event, app) => {
      assert.equal(typeof app.openUrl, 'function')
      heard.push([name, event.type, event.muted])
    },
    ref: (handle) => {
      refs[name] = handle
    },
    src: 'assets/a.mp4',
    ...props,
  })

function App() {
  const [props, setProps] = useState<Partial<VideoProps>>({
    muted: true,
  })

  change = setProps

  return [
    one('given', props),
    one('own', {
      defaultMuted: true,
    }),
    one('plain', {}),
  ].map((element, key) =>
    createElement(element.type, {
      ...element.props,
      key,
    })
  )
}

render(createElement(App))
await settle()

const find = (name: string) => {
  const found = [...shown].find(([, props]) => props['aria-label'] === name)

  assert(found, name)
  assert.equal(kinds.get(found[0]), 'video.video')

  return {
    id: found[0],
    props: found[1],
  }
}

/** Asks for it by the ref, and answers as Rust does: with an event for the same element. */
const mute = async (name: string, muted: boolean) => {
  refs[name]?.setMuted(muted)

  const call = asked.pop()
  const { id } = find(name)

  assert.equal(call?.method, 'setMuted')
  assert.deepEqual(call?.payload, {
    id,
    muted,
  })
  dispatch('event', {
    id,
    sent: {
      muted,
    },
    type: 'mutedChange',
  })
  await settle()
}

assert.deepEqual(
  ['given', 'own', 'plain'].map((name) => find(name).props.muted),
  [true, true, false]
)
assert.equal('defaultMuted' in find('own').props, false)

// One that keeps it itself does what it is asked, and says so.
await mute('own', false)
assert.equal(find('own').props.muted, false)
assert.deepEqual(heard.splice(0), [['own', 'mutedChange', false]])

// One that is given it only says so, and changes as the prop does.
await mute('given', false)
assert.equal(find('given').props.muted, true)
assert.deepEqual(heard.splice(0), [['given', 'mutedChange', false]])
change({
  muted: false,
})
await settle()
assert.equal(find('given').props.muted, false)
assert.deepEqual(heard, [])

// The other methods ask Rust, for this one element.
const { id } = find('plain')

refs.plain?.play()
refs.plain?.pause()
refs.plain?.seekTo(1.5)
assert.deepEqual(
  asked.map(({ method, payload }) => [method, payload]),
  [
    ['play', { id }],
    ['pause', { id }],
    ['seekTo', { id, position: 1.5 }],
  ]
)
assert.equal(typeof refs.plain?.scrollIntoView, 'function')
assert.deepEqual(failed, [])

console.log('video: all checks passed')

// `bun check.ts` checks the JavaScript half in the real reconciler, against a stand-in for the Rust
// one. `native/tests/player.rs` has both halves, over the system's own player.

import assert from 'node:assert/strict'
import type { ReactNode } from 'react'
import type { AudioPlayer, AudioSource, AudioState } from './src/index'

interface Loaded {
  key: number
  src: string
}

interface Wanted {
  current: Loaded | null
  hasNext: boolean
  id: number
  next: Loaded | null
  playing: boolean
  position: number
  turn: number
  volume: number
  watched: boolean
}

// What Rust was asked for, and what it has to say of where a player is.
const asked: { method: string; payload: Wanted }[] = []
const sounds: unknown[] = []
let position: number | null = null
let refused: string | undefined

const soon = globalThis.setImmediate
const say = (kind: string, payload: unknown) =>
  (
    globalThis as unknown as {
      __dispatch: (kind: string, text: string) => void
    }
  ).__dispatch(kind, JSON.stringify(payload))

;(globalThis as Record<string, unknown>).__host = (
  op: string,
  text?: string
) => {
  const payload = text === undefined ? undefined : JSON.parse(text)

  if (op === 'runtime') {
    return JSON.stringify({ platform: 'macos', theme: 'dark' })
  }
  if (op === 'log' && payload.level === 'error') {
    throw new Error(payload.message)
  }
  if (op === 'timer') {
    soon(() => say('timer', payload.id))
  }
  if (op === 'audio.sound') {
    sounds.push(payload)
  }
  if (op === 'audio.position') {
    if (refused) {
      throw new Error(refused)
    }

    return JSON.stringify(position)
  }
  if (op === 'native') {
    asked.push(payload)
    soon(() => say('native', { error: refused, id: payload.id, value: null }))
  }
}

const { render } = await import('@react-gpui/core')
const { Activity, createElement, StrictMode, useEffect, useState } =
  await import('react')
const {
  createAudioPlayer,
  playSound,
  useAudioPlayer,
  useAudioProgress,
  useAudioState,
} = await import('./src/index')

const settle = async () => {
  for (let turns = 0; turns < 20; turns += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one turn after the other is the point
    await new Promise((resolve) => soon(resolve))
  }
}

/** What was asked for since the last time, once React is done. */
const told = async () => {
  await settle()

  return asked.splice(0)
}

const last = async () => (await told()).at(-1)?.payload as Wanted

/** Says something of a player as Rust does, of where it was last told to go. */
const hear = (of: Wanted, type: string, rest?: object) =>
  say('nativeEvent', {
    event: 'player',
    module: 'audio',
    payload: { id: of.id, turn: of.turn, type, ...rest },
  })

// A sound is asked for at once, with a volume there is.
playSound('a.mp3')
playSound('b.mp3', { volume: 7 })
playSound('c.mp3', { volume: Number.NaN })
assert.deepEqual(sounds, [
  { src: 'a.mp3', volume: 1 },
  { src: 'b.mp3', volume: 1 },
  { src: 'c.mp3', volume: 0 },
])

// Outside of a component. What is done in one go is asked for in one.
const music = createAudioPlayer(['a', { id: 'x', src: 'b' }, 'a', 'a'])
let seen = 0
let state = {} as AudioState
let progress = { buffered: 0, duration: 0, position: 0 }

const Watch = ({ player }: { player: AudioPlayer }) => {
  state = useAudioState(player)
  seen += 1

  return null
}

let ticks = 0
let show: (watching: boolean) => void = () => undefined

const Seek = ({ player }: { player: AudioPlayer }) => {
  progress = useAudioProgress(player)
  ticks += 1

  return null
}

const Seen = () => {
  const [watching, setWatching] = useState(false)

  show = setWatching

  return [
    createElement(Watch, { key: 'state', player: music }),
    watching && createElement(Seek, { key: 'progress', player: music }),
  ] as ReactNode
}

assert.deepEqual(asked, [])
music.setVolume(0.2)

const [first, ...others] = await told()

assert.deepEqual(others, [])
assert.deepEqual(first?.payload, {
  current: { id: 'a', key: 1, src: 'a' },
  hasNext: true,
  id: first?.payload.id,
  next: { key: 2, src: 'b' },
  playbackRate: 1,
  playing: false,
  position: 0,
  turn: 0,
  volume: 0.2,
  watched: false,
})

render(createElement(Seen))
await settle()

// Each track has an id, and no two have the same.
assert.deepEqual(
  state.queue.map((track) => track.id),
  ['a', 'x', 'a#2', 'a#3']
)

// A change is one render, and none if it is none. The methods work by themselves, with the event
// of a click.
const renders = async (act: () => void) => {
  const [states, moves] = [seen, ticks]

  act()
  await settle()

  return [seen - states, ticks - moves]
}
const { play, seekTo, setVolume } = music

assert.deepEqual(
  await renders(() => (play as (event: object) => void)({ type: 'click' })),
  [1, 0]
)
assert.equal(state.playing, true)
assert.deepEqual(await renders(() => setVolume(0.2)), [0, 0])
assert.deepEqual(await renders(() => setVolume(7)), [1, 0])
assert.equal(state.volume, 1)

// A tick renders what shows it and nothing else. It is asked for only while that is there.
assert.equal((await last()).watched, false)
show(true)

let wanted = await last()

assert.equal(wanted.watched, true)

const tick = (at: number, of = wanted) =>
  hear(of, 'progress', { buffered: 60, duration: 60, position: at })

assert.deepEqual(await renders(() => tick(3)), [0, 1])
assert.deepEqual(await renders(() => tick(3)), [0, 0])

// A seek shows at once, within the track, and a tick from before it does not put it back.
const before = wanted

assert.deepEqual(await renders(() => seekTo(50)), [0, 1])
assert.equal(progress.position, 50)
assert.deepEqual(await renders(() => tick(3.25, before)), [0, 0])
wanted = await last()
assert.equal(wanted.position, 50)
tick(50.25)
await settle()
assert.equal(progress.position, 50.25)
seekTo(99)
await settle()
assert.equal(progress.position, 60)
seekTo(-1)
await settle()
assert.equal(progress.position, 0)
show(false)
wanted = await last()
assert.equal(wanted.watched, false)

// It went on to the next by itself, which stays what it is. The one after is asked for.
const upcoming = wanted.next as Loaded

hear(wanted, 'advance', { track: upcoming.key })
wanted = await last()
assert.equal(state.track?.id, 'x')
assert.equal(wanted.current?.key, upcoming.key)
assert.equal(wanted.next?.src, 'a')

// One that is replaced meanwhile is not gone on with.
music.setQueue(['c', { id: 'x', src: 'b', title: 'B' }, 'd'])
assert.equal((await last()).current?.key, upcoming.key)
assert.equal(state.track?.title, 'B')
hear(wanted, 'advance', { track: wanted.next?.key })
wanted = await last()
assert.equal(wanted.current?.src, 'd')
assert.equal(wanted.hasNext, false)

// `previous` asks where it is, and goes to the start from further in.
position = 3.5
music.previous()
await settle()
assert.equal(state.track?.id, 'd')
position = 2.5
music.previous()
await settle()
assert.equal(state.track?.id, 'x')
position = null

// The end, and all of it again.
music.skipTo('d')
music.skipTo('nothing')
wanted = await last()
hear(wanted, 'end')
await settle()
assert.equal(state.playing, false)
assert.equal(state.track?.id, 'd')
play()
await settle()
assert.equal(state.playing, true)
assert.equal(state.track?.id, 'c')

// Or what was added since, if there is any.
music.skipTo('d')
hear(await last(), 'end')
music.setQueue(['c', { id: 'x', src: 'b', title: 'B' }, 'd', 'e'])
play()
await settle()
assert.equal(state.track?.id, 'e')
music.setQueue(['c', { id: 'x', src: 'b', title: 'B' }, 'd'])
await settle()
assert.equal(state.track?.id, 'c')

// What it plays is said again when the system could show it, though nothing of it changed.
hear(await last(), 'free')
assert.equal((await told()).length, 1)

// `all` goes round, and `one` stays, but not for `next`.
music.setRepeat('one')
assert.equal((await last()).next?.src, 'c')
music.next()
await settle()
assert.equal(state.track?.id, 'x')
music.setRepeat('all')
music.next()
music.next()
await settle()
assert.equal(state.track?.id, 'c')
music.previous()
await settle()
assert.equal(state.track?.id, 'd')
music.setRepeat('off')

// A track that fails is left, and its error goes once another is heard.
music.skipTo('x')
wanted = await last()
hear(wanted, 'fail', { code: 'decode', message: 'b: no' })
wanted = await last()
assert.equal(wanted.current?.src, 'd')
assert.deepEqual(state.error, { code: 'decode', message: 'b: no' })
assert.equal(state.playing, true)
hear(wanted, 'status', { buffering: true, heard: false })
await settle()
assert.equal(state.error?.code, 'decode')
assert.equal(state.buffering, true)
hear(wanted, 'status', { buffering: false, heard: true })
await settle()
assert.equal(state.error, undefined)
hear(wanted, 'fail', { code: 'notFound', message: 'd: no' })
wanted = await last()
assert.equal(wanted.current, null)
assert.equal(wanted.next, null)
assert.equal(state.playing, false)

// What is added after a last one that failed is next, as after one that ended.
music.setQueue(['c', { id: 'x', src: 'b', title: 'B' }, 'd', 'e'])
play()
await settle()
assert.equal(state.track?.id, 'e')
music.setQueue(['c', { id: 'x', src: 'b', title: 'B' }, 'd'])

// The media keys do what the methods do.
play()
wanted = await last()
hear(wanted, 'command', { command: 'toggle', position: null })
await settle()
assert.equal(state.playing, false)
hear(wanted, 'command', { command: 'next', position: null })
await settle()
assert.equal(state.track?.id, 'x')
hear(wanted, 'command', { command: 'seek', position: 9 })
assert.equal((await last()).position, 9)
music.setQueue([])
wanted = await last()
assert.equal(wanted.current, null)
assert.equal(state.track, undefined)

// In a component. React runs its effects twice here, and there is one player for it at the end.
let give: (source: AudioSource) => void = () => undefined
let hide: (hidden: boolean) => void = () => undefined
let own = music
const players = new Set<AudioPlayer>()

const Owner = () => {
  const [source, setSource] = useState<AudioSource>(['a', 'b'])

  give = setSource
  own = useAudioPlayer(Array.isArray(source) ? [...source] : (source as string))
  state = useAudioState(own)
  players.add(own)

  useEffect(() => {
    own.setVolume(0)
  }, [])

  return null
}
const Hidden = () => {
  const [hidden, setHidden] = useState(false)

  hide = setHidden

  return createElement(
    Activity,
    { mode: hidden ? 'hidden' : 'visible' },
    createElement(Owner)
  )
}

render(createElement(StrictMode, null, createElement(Hidden)))

let calls = await told()
const owners = new Set(calls.map((call) => call.payload.id))

assert.equal(owners.size, 1)
wanted = calls.at(-1)?.payload as Wanted
assert.equal(calls.at(-1)?.method, 'set')
assert.equal(wanted.volume, 0)

const live = own

// The same source written again changes nothing. What the app set stays until it is another.
give(['a', 'b'])
assert.deepEqual(await told(), [])
own.setQueue(['c'])
give(['a', 'b'])
await settle()
assert.equal(state.track?.id, 'c')
give(['b', 'a'])
await settle()
assert.deepEqual(
  state.queue.map((track) => track.id),
  ['b', 'a']
)
assert.equal(own, live)

// Hidden, it is gone. Back again, it is where it was, and does not play.
own.play()
await told()
position = 12
hide(true)
calls = await told()
assert.equal(calls.at(-1)?.method, 'release')
hide(false)
calls = await told()
wanted = calls.at(-1)?.payload as Wanted
assert.equal(wanted.playing, false)
assert.equal(wanted.position, 12)
assert.equal(wanted.current?.src, 'b')
assert.equal(own, live)
position = null

// Where there is nothing to play with, it says so, each time it is to play.
refused = 'not here'
own.play()
await settle()
assert.deepEqual(state.error, { code: 'unsupported', message: 'not here' })
assert.equal(state.playing, false)
assert.equal((await told()).length, 1)

// A component can go before that is known, as React has it do here, and a player can go back.
render(createElement(StrictMode, null, createElement(Hidden, { key: 'new' })))
createAudioPlayer('a').previous()
await settle()
assert.notEqual(own, live)
assert.equal(state.error?.code, 'unsupported')

process.stdout.write('audio: all checks passed\n')
process.exit(0)

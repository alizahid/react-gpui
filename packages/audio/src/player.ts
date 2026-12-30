// What a player does, over whatever plays: the Rust half in an app, a stand-in in the check. The
// queue is here. The other side has the track that is current, and the one that is to follow it.

/** One track of a player's queue. */
export interface AudioTrack {
  /** The album it is on. The system shows it beside the title. */
  album?: string
  /** Who it is by. The system shows it beside the title. */
  artist?: string
  /**
   * A picture for the system to show with the title: a file, whose path is as an `<Image>` has
   * it, or a URL.
   */
  artwork?: string
  /**
   * What the track is called in the queue, for `skipTo`, and for `setQueue` to know it again.
   * No two tracks of a queue have the same: the second `intro` is `intro#2`.
   * @default the `src`
   */
  id?: string
  /**
   * What to play: a file, whose path is as an `<Image>` has it, or an `http://` or `https://`
   * URL.
   */
  src: string
  /**
   * Its name. A player that starts a track that has one is what the system shows as playing now,
   * and what the media keys are for.
   */
  title?: string
}

/** What a player plays: the `src` of a track, a track, or a list of either. */
export type AudioSource = string | AudioTrack | readonly (string | AudioTrack)[]

/**
 * What a player does at the end: stops after the last track with `off`, starts the same track
 * again with `one`, and goes on to the first track after the last with `all`.
 */
export type AudioRepeat = 'off' | 'one' | 'all'

/** A track as it is in the queue, where each has an `id`. */
export type QueuedTrack = AudioTrack & { id: string }

/**
 * Why a track does not play. There is no such file, or none at the URL, with `notFound`, the server
 * or the way to it fails with `network`, the file is damaged or is none with `decode`, and the
 * system does not play its format with `unsupported`. That is also the one for a system this does
 * not play on.
 */
export type MediaErrorCode = 'unsupported' | 'notFound' | 'network' | 'decode'

/**
 * Plays a queue of tracks, one after the other and without a gap. It is the same object for as
 * long as the player is there, and its methods can be passed on by themselves, as in
 * `onClick={player.play}`.
 */
export interface AudioPlayer {
  /** Goes to the next track. After the last one it stops, or goes to the first with `all`. */
  next: () => void
  /** Stops where it is, for `play` to go on from there. */
  pause: () => void
  /**
   * Plays the current track. Once the last one has ended it goes on with what was added after it
   * since, and otherwise starts again from the first.
   */
  play: () => void
  /**
   * Goes to the start of the track, or to the track before when it is no more than 3 seconds in.
   */
  previous: () => void
  /** Goes to a place in the track, in seconds. It is kept between 0 and the `duration`. */
  seekTo: (position: number) => void
  /** How fast it plays, from 0.25 to 4, where 1 is as it was recorded. The pitch stays. */
  setPlaybackRate: (rate: number) => void
  /**
   * Replaces the queue. A track that is current and is in the new one too, by its `id`, plays on
   * from where it is. If it is not in there the player goes to the first track, and plays it if it
   * was playing. With an empty list it stops.
   */
  setQueue: (source: AudioSource) => void
  /** What happens at the end of a track and of the queue. */
  setRepeat: (repeat: AudioRepeat) => void
  /** How loud it is, from 0 to 1. The volume of the system is on top of this. */
  setVolume: (volume: number) => void
  /** Goes to the start of the track with this `id`. It does nothing if there is none. */
  skipTo: (id: string) => void
}

/** How a player is, but for how far into the track it is: see `useAudioProgress`. */
export interface AudioState {
  /** Whether it is to play and waits for more of the track to arrive. */
  buffering: boolean
  /**
   * The last track that could not be played. The player goes on to the next one by itself, and
   * stops when there is none or when no track of the queue can be played. It is gone once a track
   * plays.
   */
  error?: { code: MediaErrorCode; message: string }
  /** How fast it plays, where 1 is as it was recorded. */
  playbackRate: number
  /** Whether it plays, or will as soon as it can. */
  playing: boolean
  /** Every track, in the order they play in. */
  queue: readonly QueuedTrack[]
  /** What happens at the end of a track and of the queue. */
  repeat: AudioRepeat
  /** The current track. There is none while the queue is empty. */
  track?: QueuedTrack
  /** How loud it is, from 0 to 1. */
  volume: number
}

/** How far into its track a player is. */
export interface AudioProgress {
  /** Up to where it can play without waiting for more of the track, in seconds. */
  buffered: number
  /** How long the track is, in seconds. It is 0 until that is known. */
  duration: number
  /** Where it is, in seconds. */
  position: number
}

/** The Rust half of the package, as `native('audio')` gives it. */
export interface Backend {
  call: <T = undefined>(method: string, payload?: unknown) => T
  callAsync: <T = undefined>(method: string, payload?: unknown) => Promise<T>
  on: <T>(event: string, listener: (payload: T) => void) => () => void
}

/** What is told of a player. `turn` is the one it is about: see `turn` below. */
export type PlayerEvent = { id: number; turn: number } & (
  | { track: number; type: 'advance' }
  | { type: 'end' }
  | { code: MediaErrorCode; message: string; type: 'fail' }
  | { type: 'free' }
  | { type: 'pause' }
  | { buffering: boolean; heard: boolean; type: 'status' }
  | ({ type: 'progress' } & AudioProgress)
)

/** What the media keys ask of a player. */
export interface KeyEvent {
  command: 'next' | 'pause' | 'play' | 'previous' | 'seek' | 'toggle'
  id: number
  position: number | null
  type: 'command'
}

/** A player, and what the hooks have to do with it. */
export interface Inside {
  /** Has it play for real, which it does until `release`. */
  attach: () => void
  /** Makes this the queue, if it is another source than the last one this was given. */
  follow: (source?: AudioSource) => void
  player: AudioPlayer
  progress: () => AudioProgress
  release: () => void
  state: () => AudioState
  subscribe: (listener: () => void) => () => void
  /** The same for `progress`, which is only kept up with while somebody listens. */
  watch: (listener: () => void) => () => void
}

/** `previous` goes to the start of a track that is further in than this, in seconds. */
const STARTED = 3

const NOWHERE: AudioProgress = { buffered: 0, duration: 0, position: 0 }

export const clamp = (value: number, low: number, high: number) =>
  Number.isNaN(value) ? low : Math.min(high, Math.max(low, value))

/** The tracks of a source, each with an id that no other in it has. */
export function queueOf(source: AudioSource = []): QueuedTrack[] {
  const taken = new Set<string>()
  const list = Array.isArray(source)
    ? (source as readonly (AudioTrack | string)[])
    : [source as AudioTrack | string]

  return list.map((given) => {
    const track = typeof given === 'string' ? { src: given } : given
    const name = track.id ?? track.src
    let id = name

    for (let count = 2; taken.has(id); count += 1) {
      id = `${name}#${count}`
    }

    taken.add(id)

    return { ...track, id }
  })
}

const same = (one?: QueuedTrack, other?: QueuedTrack) =>
  one?.id === other?.id && one?.src === other?.src

const differs = <T extends object>(one: T, other: T) =>
  (Object.keys(other) as (keyof T)[]).some((key) => one[key] !== other[key])

export function createPlayers(backend: Backend) {
  const attached = new Map<
    number,
    { hear: (event: KeyEvent | PlayerEvent) => void }
  >()
  let players = 0
  let listening = false

  return (source?: AudioSource): Inside => {
    players += 1

    const id = players
    const listeners = new Set<() => void>()
    const watchers = new Set<() => void>()
    const queue = queueOf(source)

    let state: AudioState = {
      buffering: false,
      playbackRate: 1,
      playing: false,
      queue,
      repeat: 'off',
      track: queue[0],
      volume: 1,
    }
    let progress = NOWHERE
    let given = source
    let written = JSON.stringify(source)

    // Each time a track is loaded it is another one to the system, and this is what it is called.
    let keys = 1
    let key = keys
    let next: { key: number; track: QueuedTrack } | undefined
    // Counts up each time this goes to a track or to a place in one. What either side says with
    // an older count is about something that is over by now.
    let turn = 0
    // Whether the last track is over and no other followed.
    let ended = false
    // Whether the current track could not be played, and how many there were in a row.
    let broken = false
    let failures = 0
    let asked = false

    /** All that the system has to know of what is wanted now. */
    const wanted = () => {
      const { playbackRate, playing, track, volume } = state
      const coming = broken ? undefined : following()

      // One that is loading already is left to it.
      if (!same(coming, next?.track)) {
        keys += 1
        next = undefined
      }

      next = coming && { key: next?.key ?? keys, track: coming }

      return {
        current: track && !broken ? { ...track, key } : null,
        hasNext: beside(1) !== undefined,
        id,
        next: next ? { key: next.key, src: next.track.src } : null,
        playbackRate,
        playing,
        position: progress.position,
        turn,
        volume,
        watched: watchers.size > 0,
      }
    }

    /** Tells it once JavaScript has returned, so that a few changes in a row are one. */
    const sync = () => {
      if (asked) {
        return
      }

      asked = true
      queueMicrotask(() => {
        asked = false

        if (attached.has(id)) {
          backend.callAsync('set', wanted()).catch((error: Error) => {
            show({
              error: { code: 'unsupported', message: error.message },
              playing: false,
            })
          })
        }
      })
    }

    const show = (changes: Partial<AudioState>) => {
      if (differs(state, changes as AudioState)) {
        state = { ...state, ...changes }

        for (const listener of [...listeners]) {
          listener()
        }
      }
    }

    const change = (changes: Partial<AudioState>) => {
      show(changes)
      sync()
    }

    const move = (to: AudioProgress) => {
      if (differs(progress, to)) {
        progress = to

        for (const watcher of [...watchers]) {
          watcher()
        }
      }
    }

    /** The track that is this many after the current one. */
    const beside = (by: number): QueuedTrack | undefined => {
      const { repeat, track, queue: tracks } = state
      const at = track ? tracks.indexOf(track) + by : -1

      return tracks[
        repeat === 'all' ? (at + tracks.length) % tracks.length : at
      ]
    }

    /** The track that is to come once the current one is over. */
    const following = () => (state.repeat === 'one' ? state.track : beside(1))

    /** Goes to a place in the current track. */
    const seek = (position: number) => {
      ended = false
      turn += 1
      move({ ...progress, position })
      sync()
    }

    /** Goes to the start of a track, and plays it if one was playing. */
    const go = (track: QueuedTrack, changes?: Partial<AudioState>) => {
      if (track !== state.track || broken) {
        if (next && same(next.track, track)) {
          ;({ key } = next)
          next = undefined
        } else {
          keys += 1
          key = keys
        }

        move(NOWHERE)
      }

      broken = false
      failures = 0
      seek(0)
      change({ ...changes, track })
    }

    /** Stays at the end of the last track. */
    const finish = () => {
      seek(progress.duration)
      ended = true
      change({ playing: false })
    }

    /** The current track is over by itself. */
    const over = () => {
      const track = following()

      if (track) {
        go(track)
      } else {
        finish()
      }
    }

    const whereabouts = () => {
      let now: number | null = null

      if (attached.has(id)) {
        try {
          now = backend.call('position', { id, turn })
        } catch {
          // The host has been built without this package. `sync` says so.
        }
      }

      // It has none if it is yet to hear of the last move, which is where it is then.
      return now ?? progress.position
    }

    const setQueue = (from: AudioSource) => {
      const tracks = queueOf(from)
      const [first] = tracks
      const kept = tracks.find((track) => track.id === state.track?.id)

      failures = 0

      if (kept) {
        change({ queue: tracks, track: kept })
      } else if (first) {
        go(first, { queue: tracks })
      } else {
        ended = false
        broken = false
        move(NOWHERE)
        change({
          buffering: false,
          playing: false,
          queue: tracks,
          track: undefined,
        })
      }
    }

    const player: AudioPlayer = {
      next: () => {
        const track = beside(1)

        if (track) {
          go(track)
        } else if (state.track) {
          finish()
        }
      },
      pause: () => change({ playing: false }),
      play: () => {
        const [first] = state.queue

        if (ended && first) {
          go(beside(1) ?? first, { playing: true })
        } else if (state.track) {
          change({ playing: true })
        }
      },
      previous: () => {
        const track = whereabouts() > STARTED ? undefined : beside(-1)

        if (track) {
          go(track)
        } else if (state.track) {
          go(state.track)
        }
      },
      seekTo: (to) => {
        if (state.track && !broken) {
          seek(clamp(to, 0, progress.duration || Number.MAX_VALUE))
        }
      },
      setPlaybackRate: (rate) => change({ playbackRate: clamp(rate, 0.25, 4) }),
      setQueue,
      setRepeat: (repeat: AudioRepeat) => change({ repeat }),
      setVolume: (volume) => change({ volume: clamp(volume, 0, 1) }),
      skipTo: (to) => {
        const track = state.queue.find((one) => one.id === to)

        if (track) {
          go(track)
        }
      },
    }

    const press = ({ command, position: to }: KeyEvent) => {
      if (command === 'seek') {
        player.seekTo(to ?? 0)
      } else if (command === 'toggle') {
        player[state.playing ? 'pause' : 'play']()
      } else {
        player[command]()
      }
    }

    /** What to do about each thing that is told of the current track. */
    const heard: {
      [Type in PlayerEvent['type']]: (
        event: Extract<PlayerEvent, { type: Type }>
      ) => void
    } = {
      advance: ({ track: at }) => {
        // Or it went on to what is not next any more.
        if (next?.key !== at) {
          over()

          return
        }

        const { track } = next

        key = at
        next = undefined
        move(NOWHERE)
        change({ track })
      },
      end: over,
      fail: ({ code, message }) => {
        const count = failures + 1
        const track = count < state.queue.length ? beside(1) : undefined

        broken = true
        change({ error: { code, message } })

        if (track) {
          go(track)
          failures = count
        } else {
          ended = true
          change({ buffering: false, playing: false })
        }
      },
      // The system shows no player any more, and this one plays what it could show.
      free: sync,
      pause: () => change({ playing: false }),
      progress: ({ buffered, duration, position }) =>
        move({ buffered, duration, position }),
      status: ({ buffering, heard: plays }) => {
        if (plays) {
          failures = 0
        }

        show({ buffering, ...(plays && { error: undefined }) })
      },
    }

    const hear = (event: KeyEvent | PlayerEvent) => {
      if (event.type === 'command') {
        press(event)
      } else if (event.turn === turn) {
        // With any other, it is of a track or a place that has been left since.
        ;(heard[event.type] as (event: PlayerEvent) => void)(event)
      }
    }

    return {
      attach: () => {
        if (!listening) {
          listening = true
          backend.on<KeyEvent | PlayerEvent>('player', (event) =>
            attached.get(event.id)?.hear(event)
          )
        }

        attached.set(id, { hear })
        sync()
      },
      follow: (from) => {
        if (from === given) {
          return
        }

        const text = JSON.stringify(from)

        given = from

        if (text !== written) {
          written = text
          setQueue(from ?? [])
        }
      },
      player,
      progress: () => progress,
      release: () => {
        if (!attached.has(id)) {
          return
        }

        // Where it was, for when it is back.
        const at = whereabouts()

        change({ buffering: false, playing: false })
        turn += 1
        move({ ...progress, position: at })
        attached.delete(id)
        backend.callAsync('release', { id }).catch(() => undefined)
      },
      state: () => state,
      subscribe: (listener) => {
        listeners.add(listener)

        return () => {
          listeners.delete(listener)
        }
      },
      watch: (watcher) => {
        watchers.add(watcher)
        sync()

        return () => {
          watchers.delete(watcher)
          sync()
        }
      },
    }
  }
}

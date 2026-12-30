import { native } from '@react-gpui/core'
import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import type {
  AudioPlayer,
  AudioProgress,
  AudioSource,
  AudioState,
  Inside,
} from './player'
import { clamp, createPlayers } from './player'

export type {
  AudioPlayer,
  AudioRepeat,
  AudioSource,
  AudioState,
  AudioTrack,
  MediaErrorCode,
  QueuedTrack,
} from './player'

const audio = native('audio')
const make = createPlayers(audio)
/** What each player keeps to itself. The app has only its methods. */
const insides = new WeakMap<AudioPlayer, Inside>()

function create(source?: AudioSource) {
  const inside = make(source)

  insides.set(inside.player, inside)

  return inside
}

function insideOf(player: AudioPlayer) {
  const inside = insides.get(player)

  if (!inside) {
    throw new Error(
      'This is not a player of `useAudioPlayer` or `createAudioPlayer`.'
    )
  }

  return inside
}

/**
 * Plays a short sound, such as a click, from its start to its end: `playSound('assets/click.mp3')`.
 * The path is as an `<Image>` has it, and is of a file and not a URL. The `volume` is from 0 to 1,
 * and is 1 if it is left out.
 *
 * Sounds play over each other, up to 8 of one file at a time: with one more, the oldest stops. A
 * file that cannot be played is logged once, and nothing is thrown. A sound cannot be stopped, so
 * use a player for anything long.
 */
export function playSound(src: string, options?: { volume?: number }): void {
  try {
    audio.call('sound', { src, volume: clamp(options?.volume ?? 1, 0, 1) })
  } catch (error) {
    // The host has been built without this package.
    console.error(error)
  }
}

/**
 * A player that is there for as long as the app is, for music that goes on from one screen to the
 * next. Make it once, outside of any component. It does not play until it is told to.
 */
export function createAudioPlayer(source?: AudioSource): AudioPlayer {
  const { attach, player } = create(source)

  attach()

  return player
}

/**
 * A player that is there for as long as the component is, and stops when it goes. It does not play
 * until it is told to.
 *
 * The `source` is compared by what is in it, so it can be written where it is used. When it
 * changes, the queue does, as with `setQueue`. A queue that was set by `setQueue` stays until then.
 */
export function useAudioPlayer(source?: AudioSource): AudioPlayer {
  const [{ attach, follow, player, release }] = useState(() => create(source))

  // Not in the state above: React may make that and never show the component, and it may hide the
  // component and bring it back.
  useLayoutEffect(() => {
    attach()

    return release
  }, [attach, release])

  useLayoutEffect(() => follow(source))

  return player
}

/**
 * How the player is: whether it plays, which track is current, the queue, and what was set. The
 * component renders again when any of it changes, and not as the track plays on: that is what
 * `useAudioProgress` is for.
 */
export function useAudioState(player: AudioPlayer): AudioState {
  const { state, subscribe } = insideOf(player)

  return useSyncExternalStore(subscribe, state)
}

/**
 * How far into the track the player is, how long the track is, and up to where it can play without
 * waiting, all in seconds. The component renders again about four times a second while the player
 * plays, so use it in a small one, such as a seek bar.
 */
export function useAudioProgress(player: AudioPlayer): AudioProgress {
  const { progress, watch } = insideOf(player)

  return useSyncExternalStore(watch, progress)
}

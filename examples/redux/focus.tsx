// What `setupListeners` needs and react-gpui does not give: it listens on `window`, which has
// no events here. The one place JavaScript learns that a window came to the front is the
// runtime a `StyleSheet` is worked out for, so this borrows it.

import { StyleSheet, View } from '@react-gpui/core'
import { setupListeners } from '@reduxjs/toolkit/query'
import { useState } from 'react'

export type Signal = 'focus' | 'blur' | 'online' | 'offline'

/** Whether the window `WindowFocus` is in was last seen in front. */
export let inFront = false

const listeners = new Set<(signal: Signal) => void>()

export function emit(signal: Signal) {
  for (const listener of listeners) {
    listener(signal)
  }
}

export function listen(listener: (signal: Signal) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** `setupListeners`, fed by `emit` instead of by `window`. */
export const setupAppListeners = (
  dispatch: Parameters<typeof setupListeners>[0]
) =>
  setupListeners(
    dispatch,
    (send, { onFocus, onFocusLost, onOnline, onOffline }) => {
      const actions = {
        focus: onFocus,
        blur: onFocusLost,
        online: onOnline,
        offline: onOffline,
      }
      return listen((signal) => send(actions[signal]()))
    }
  )

/** Put one in the window: it emits `focus` and `blur` as the window gains and loses the front. */
export function WindowFocus() {
  const [styles] = useState(() => {
    let last: boolean | undefined
    return StyleSheet.create(({ window }) => {
      const { active } = window
      if (last !== undefined && last !== active) {
        // Not now: this runs while React commits.
        setTimeout(() => emit(active ? 'focus' : 'blur'))
      }
      last = active
      inFront = active
      return { probe: { width: 0, height: 0 } }
    })
  })
  return <View style={styles.probe} />
}

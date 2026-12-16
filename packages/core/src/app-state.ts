// Whether the app is in front, after React Native's `AppState`. GPUI says it of each window and
// not of the app, so the app is in front while any of its windows is.
// ponytail: a dialog of the system's, such as the one that opens files, is none of them, so it
// counts as leaving. To tell the two apart the host would have to ask each platform itself.

import { useSyncExternalStore } from 'react'

/** `active` while one of the app's windows is the one in use, `background` while none is. */
export type AppStateStatus = 'active' | 'background'

/** From one window of the app to another there is a moment with neither in front. */
const SETTLE = 100
/** A window that has just opened is reported before the system has brought it to the front. */
const OPENING = 1000

/** Active or not: what listeners hear of once it has held for a moment. */
function activity(wait: number, initial: AppStateStatus = 'active') {
  const listeners = new Set<(state: AppStateStatus) => void>()

  let current = initial
  let settling: ReturnType<typeof setTimeout> | undefined
  let opened = false

  function settle() {
    settling = undefined
    current = current === 'active' ? 'background' : 'active'

    for (const listener of [...listeners]) {
      listener(current)
    }
  }

  return {
    set(active: boolean) {
      opened ||= active

      if ((active ? 'active' : 'background') === current) {
        clearTimeout(settling)
        settling = undefined
      } else {
        settling ??= setTimeout(settle, opened ? wait : OPENING)
      }
    },
    addEventListener(
      _type: 'change',
      listener: (state: AppStateStatus) => void
    ): { remove: () => void } {
      // Of its own, so that one function added twice is two listeners, each with its `remove`.
      const added = (state: AppStateStatus) => listener(state)

      listeners.add(added)

      return {
        remove: () => {
          listeners.delete(added)
        },
      }
    },
    get currentState(): AppStateStatus {
      return current
    },
  }
}

const front = new Set<number>()
const app = activity(SETTLE)
const windows = new Map<number, ReturnType<typeof activity>>()

/** The same for one window. There is no window 0, so that one is never in front. */
export function windowState(id: number) {
  let state = windows.get(id)

  if (!state) {
    state = activity(0, id ? 'active' : 'background')
    windows.set(id, state)
  }

  return state
}

/** The host said whether a window is in front, or the window is gone and cannot be. */
export function setWindowActive(id: number, active: boolean) {
  if (active) {
    front.add(id)
  } else {
    front.delete(id)
  }

  windowState(id).set(active)
  app.set(front.size > 0)
}

/** The window is out of the tree. A handle kept of it still has its state. */
export function removeWindow(id: number) {
  setWindowActive(id, false)
  windows.delete(id)
}

/** Whether the app is in front, and when that changes. React Native's `AppState`. */
export const AppState: {
  /** Calls `listener` each time the app comes to the front or leaves it, until `remove()`. */
  addEventListener: (
    type: 'change',
    listener: (state: AppStateStatus) => void
  ) => { remove: () => void }
  readonly currentState: AppStateStatus
} = app

function subscribe(changed: () => void) {
  return app.addEventListener('change', changed).remove
}

/** `AppState.currentState`, and the component renders again when it changes. */
export function useAppState(): AppStateStatus {
  return useSyncExternalStore(subscribe, () => app.currentState)
}

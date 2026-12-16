// Whether the app is in front, after React Native's `AppState`. GPUI says it of each window and
// not of the app, so the app is in front while any of its windows is.
// ponytail: a dialog of the system's, such as the one that opens files, is none of them, so it
// counts as leaving. To tell the two apart the host would have to ask each platform itself.

/** `active` while one of the app's windows is the one in use, `background` while none is. */
export type AppStateStatus = 'active' | 'background'

/** From one window of the app to another there is a moment with neither in front. */
const SETTLE = 100

const front = new Set<number>()
const listeners = new Set<(state: AppStateStatus) => void>()

let current: AppStateStatus = 'active'
let settling: ReturnType<typeof setTimeout> | undefined

function latest(): AppStateStatus {
  return front.size > 0 ? 'active' : 'background'
}

function settle() {
  settling = undefined
  current = latest()

  for (const listener of [...listeners]) {
    listener(current)
  }
}

/** The host said whether a window is in front, or the window is gone and cannot be. */
export function setWindowActive(id: number, active: boolean) {
  if (active) {
    front.add(id)
  } else {
    front.delete(id)
  }

  if (latest() === current) {
    clearTimeout(settling)
    settling = undefined
  } else {
    settling ??= setTimeout(settle, SETTLE)
  }
}

/** Whether the app is in front, and when that changes. React Native's `AppState`. */
export const AppState = {
  /** Calls `listener` each time the app comes to the front or leaves it, until `remove()`. */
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

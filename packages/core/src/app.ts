import type { AppStateStatus } from './app-state'
import { windowState } from './app-state'
import { call } from './host'

export interface WindowHandle {
  /**
   * Calls `listener` each time the window comes to the front or leaves it, until `remove()`.
   * A window leaves it for another window, of this app or not.
   */
  addEventListener: (
    type: 'change',
    listener: (state: AppStateStatus) => void
  ) => { remove: () => void }
  close: () => void
  /** `active` while the window is the one in use, `background` while it is not. */
  readonly currentState: AppStateStatus
  /**
   * Brings the window to the front of the app's others, with the keyboard. While another app is
   * in front, it is up to the system whether this one comes before it.
   */
  focus: () => void
  minimize: () => void
  setTitle: (title: string) => void
  toggleFullscreen: () => void
  /** What double-clicking the titlebar does: maximise on Windows and Linux, zoom on macOS. */
  zoom: () => void
}

export interface AppHandle {
  /** Hides the app's windows without quitting (macOS). */
  hide: () => void
  /** Hides every other app (macOS). */
  hideOthers: () => void
  /** Opens a URL in the app the system has registered for it, usually the browser. */
  openUrl: (url: string) => void
  quit: () => void
  /** Shows the apps `hideOthers` hid (macOS). */
  showAll: () => void
}

/** What event handlers get as their second argument: the app, plus the window the event came from. */
export type Application = AppHandle & {
  window: WindowHandle
}

/** App-level actions, usable anywhere. Inside an event handler, the second argument also has `window`. */
export const app: AppHandle = {
  quit: () => call('quit'),
  hide: () => call('hide'),
  hideOthers: () => call('hideOthers'),
  showAll: () => call('showAll'),
  openUrl: (url) => call('openUrl', url),
}

let lastNode = 0

/** An id for a node of the host's tree. A `<Window>` takes its own early, for its handle. */
export function nodeId() {
  lastNode += 1

  return lastNode
}

/** `id` is the id of the `<Window>`'s host node. */
export function windowApp(id: number): Application {
  const action = (name: string) => () =>
    call('window', {
      id,
      action: name,
    })

  const state = windowState(id)

  return {
    ...app,
    window: {
      addEventListener: state.addEventListener,
      get currentState() {
        return state.currentState
      },
      close: action('close'),
      focus: action('focus'),
      minimize: action('minimize'),
      zoom: action('zoom'),
      toggleFullscreen: action('toggleFullscreen'),
      setTitle: (title) =>
        call('window', {
          id,
          action: 'setTitle',
          title,
        }),
    },
  }
}

import { call, on } from './host'

export interface WindowHandle {
  close: () => void
  minimize: () => void
  setTitle: (title: string) => void
  toggleFullscreen: () => void
  /** What double-clicking the titlebar does: maximise on Windows and Linux, zoom on macOS. */
  zoom: () => void
}

export interface AppHandle {
  clipboard: {
    /** The text on the clipboard, or an empty string when it holds none. */
    read: () => Promise<string>
    write: (text: string) => void
  }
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

const reads = new Map<number, (text: string) => void>()
let nextRead = 1

on('clipboard', ({ id, text }: { id: number; text: string }) => {
  reads.get(id)?.(text)
  reads.delete(id)
})

/** App-level actions, usable anywhere. Inside an event handler, the second argument also has `window`. */
export const app: AppHandle = {
  quit: () => call('quit'),
  hide: () => call('hide'),
  hideOthers: () => call('hideOthers'),
  showAll: () => call('showAll'),
  openUrl: (url) => call('openUrl', url),
  clipboard: {
    // Asynchronous because the host cannot reach GPUI until JavaScript has returned.
    read: () =>
      new Promise((resolve) => {
        const id = nextRead

        nextRead += 1
        reads.set(id, resolve)
        call('clipboardRead', id)
      }),
    write: (text) => call('clipboardWrite', text),
  },
}

/** `id` is the id of the `<Window>`'s host node. */
export function windowApp(id: number): Application {
  const action = (name: string) => () =>
    call('window', {
      id,
      action: name,
    })

  return {
    ...app,
    window: {
      close: action('close'),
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

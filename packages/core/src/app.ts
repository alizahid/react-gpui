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
  /**
   * The system's clipboard, which holds one thing at a time: text, an image, or files copied
   * in the file manager. Each `read` gives what it is for when the clipboard holds that, and
   * nothing when it holds something else.
   */
  clipboard: {
    /** The paths of the files on the clipboard, or an empty list when it holds none. */
    readFiles: () => Promise<string[]>
    /**
     * The image on the clipboard, or `undefined` when it holds none. It is a `data:` URI, which
     * is what `<Image src>` shows and what `writeImage` takes: `data:image/png;base64,…`.
     */
    readImage: () => Promise<string | undefined>
    /** The text on the clipboard, or an empty string when it holds none. */
    readText: () => Promise<string>
    /**
     * Puts an image on the clipboard: a `data:` URI, an imported file, a path into the app's
     * `assets` directory, or an absolute path on disk. PNG, JPEG, WebP, GIF, SVG, BMP, TIFF or
     * ICO. A URL is not taken.
     */
    writeImage: (src: string) => void
    writeText: (text: string) => void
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

const reads = new Map<number, (value: unknown) => void>()
let nextRead = 1

on('clipboard', ({ id, value }: { id: number; value: unknown }) => {
  reads.get(id)?.(value)
  reads.delete(id)
})

// Asynchronous because the host cannot reach GPUI until JavaScript has returned.
function read<T>(what: 'text' | 'image' | 'files', empty: T) {
  return new Promise<T>((resolve) => {
    const id = nextRead

    nextRead += 1
    reads.set(id, (value) => resolve((value as T | null) ?? empty))
    call('clipboardRead', {
      id,
      what,
    })
  })
}

/** App-level actions, usable anywhere. Inside an event handler, the second argument also has `window`. */
export const app: AppHandle = {
  quit: () => call('quit'),
  hide: () => call('hide'),
  hideOthers: () => call('hideOthers'),
  showAll: () => call('showAll'),
  openUrl: (url) => call('openUrl', url),
  clipboard: {
    readFiles: () => read<string[]>('files', []),
    readImage: () => read<string | undefined>('image', undefined),
    readText: () => read('text', ''),
    writeImage: (src) => call('clipboardWriteImage', src),
    writeText: (text) => call('clipboardWrite', text),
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

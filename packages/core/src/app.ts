import { call, on } from './host'

export interface AlertOptions {
  /**
   * The buttons, first to last: `['OK']` when there are none. A plain `'OK'` or `'Cancel'` is
   * that button to GPUI, in any case; a button with another label says so with its `role`.
   * Return presses the first, and Escape the one that cancels.
   */
  buttons?: (
    | string
    | {
        label: string
        role?: 'cancel' | 'ok'
      }
  )[]
  /** Smaller text under the message. */
  detail?: string
  /** How grave it is, which the platform shows in its own way. `info` unless said. */
  level?: 'critical' | 'info' | 'warning'
  message: string
}

export interface OpenDialogOptions {
  /** Whether a directory can be chosen. Not unless said. */
  directories?: boolean
  /** Whether a file can be chosen. It can unless said. */
  files?: boolean
  /** Whether more than one can be chosen. Not unless said. */
  multiple?: boolean
  /** The label of the button that chooses, in place of the platform's "Open". */
  prompt?: string
}

export interface SaveDialogOptions {
  /** The directory it starts in, as an absolute path. Where it last was when there is none. */
  directory?: string
  /** The name it starts with. */
  name?: string
}

export interface WindowHandle {
  /**
   * Asks a question in the platform's own dialog, on this window: a sheet on macOS. GPUI's
   * `Window::prompt`. Resolves to the index of the button that was pressed, and rejects when
   * the window is not open. Where the platform has no such dialog, GPUI draws one in the
   * window.
   */
  alert: (options: AlertOptions) => Promise<number>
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
  /** The platform's dialogs for files. Both reject when the platform cannot show one. */
  dialog: {
    /**
     * Asks for files or directories that are there. GPUI's `prompt_for_paths`. Resolves to
     * their paths, or to an empty list when nothing was chosen.
     */
    open: (options?: OpenDialogOptions) => Promise<string[]>
    /**
     * Asks where to save a file. GPUI's `prompt_for_new_path`. Resolves to the path, or to
     * `undefined` when none was chosen. It writes nothing: the path is for the app to use.
     */
    save: (options?: SaveDialogOptions) => Promise<string | undefined>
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

interface Asked {
  reject: (error: Error) => void
  resolve: (value: unknown) => void
}

const asked = new Map<number, Asked>()
let nextAsk = 1

on('answer', (answer: { error?: string; id: number; value?: unknown }) => {
  const waiting = asked.get(answer.id)

  asked.delete(answer.id)

  if (answer.error === undefined) {
    waiting?.resolve(answer.value)
  } else {
    waiting?.reject(new Error(answer.error))
  }
})

// Asynchronous because the host cannot reach GPUI until JavaScript has returned, and because
// a dialog takes as long as its user does.
function ask<T>(op: string, payload: object) {
  return new Promise<T>((resolve, reject) => {
    const id = nextAsk

    nextAsk += 1
    asked.set(id, {
      reject,
      resolve: resolve as Asked['resolve'],
    })
    call(op, {
      ...payload,
      id,
    })
  })
}

async function read<T>(what: 'text' | 'image' | 'files', empty: T) {
  return (
    (await ask<T | null>('clipboardRead', {
      what,
    })) ?? empty
  )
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
  dialog: {
    open: (options = {}) => ask('openDialog', options),
    save: async (options = {}) =>
      (await ask<string | null>('saveDialog', options)) ?? undefined,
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
      alert: ({ buttons, ...options }) =>
        ask('alert', {
          ...options,
          buttons: buttons?.length ? buttons : ['OK'],
          window: id,
        }),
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

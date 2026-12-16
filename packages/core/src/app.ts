import type { AppStateStatus } from './app-state'
import { windowState } from './app-state'
import { ask, call, on } from './host'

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
  /**
   * How grave it is, which the platform shows in its own way.
   * @default 'info'
   */
  level?: 'critical' | 'info' | 'warning'
  message: string
}

export interface OpenDialogOptions {
  /**
   * Whether a directory can be chosen.
   * @default false
   */
  directories?: boolean
  /**
   * Whether a file can be chosen.
   * @default true
   */
  files?: boolean
  /**
   * Whether more than one can be chosen.
   * @default false
   */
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

export interface SystemNotification {
  /** Buttons on it, first to last. A platform that cannot show them shows it without. */
  actions?: {
    /** The `actionId` of the response when this one is pressed. */
    id: string
    label: string
  }[]
  /** Text under the title. */
  body?: string
  /**
   * Its name, which a response says. One shown with the tag of an earlier one takes its place,
   * where the platform can.
   */
  tag: string
  title: string
}

export interface SystemNotificationResponse {
  /**
   * The `id` of the button that was pressed, or `undefined` for a click on the notification
   * itself.
   */
  actionId?: string
  /** The notification's `tag`. */
  tag: string
}

export interface WindowHandle {
  /**
   * Calls `listener` each time the window comes to the front or leaves it, until `remove()`.
   * A window leaves it for another window, of this app or not.
   */
  addEventListener: (
    type: 'change',
    listener: (state: AppStateStatus) => void
  ) => { remove: () => void }
  /**
   * Asks a question in the platform's own dialog, on this window: a sheet on macOS. GPUI's
   * `Window::prompt`. Resolves to the index of the button that was pressed, and rejects when
   * the window is not open. Where the platform has no such dialog, GPUI draws one in the
   * window.
   */
  alert: (options: AlertOptions) => Promise<number>
  close: () => void
  /** `active` while the window is the one in use, `background` while it is not. */
  readonly currentState: AppStateStatus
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
  /** Takes away the notification with this `tag`, where the platform can. */
  dismissSystemNotification: (tag: string) => void
  /** Hides the app's windows without quitting (macOS). */
  hide: () => void
  /** Hides every other app (macOS). */
  hideOthers: () => void
  /**
   * Calls `listener` each time a notification of the app's, or a button on one, is clicked,
   * until `remove()`. A click from before anything listened is for the first that does.
   */
  onSystemNotificationResponse: (
    listener: (response: SystemNotificationResponse) => void
  ) => { remove: () => void }
  /** Opens a URL in the app the system has registered for it, usually the browser. */
  openUrl: (url: string) => void
  quit: () => void
  /** Shows the apps `hideOthers` hid (macOS). */
  showAll: () => void
  /**
   * Shows a notification of the system's. GPUI's `show_system_notification`. macOS asks the
   * user's permission the first time, and shows none for an app that is not packaged. Nothing
   * says whether it was shown.
   */
  showSystemNotification: (notification: SystemNotification) => void
}

/** What event handlers get as their second argument: the app, plus the window the event came from. */
export type Application = AppHandle & {
  window: WindowHandle
}

async function read<T>(what: 'text' | 'image' | 'files', empty: T) {
  return (
    (await ask<T | null>('clipboardRead', {
      what,
    })) ?? empty
  )
}

const responses = new Set<(response: SystemNotificationResponse) => void>()
// A click on a notification can start the app, and be heard of before anything listens.
let unheard: SystemNotificationResponse[] | undefined = []

function hear(response: SystemNotificationResponse) {
  if (unheard) {
    unheard.push(response)

    return
  }

  for (const listener of [...responses]) {
    listener(response)
  }
}

on(
  'notification',
  ({ actionId, tag }: { actionId: string | null; tag: string }) =>
    hear({
      actionId: actionId ?? undefined,
      tag,
    })
)

/** App-level actions, usable anywhere. Inside an event handler, the second argument also has `window`. */
export const app: AppHandle = {
  quit: () => call('quit'),
  hide: () => call('hide'),
  hideOthers: () => call('hideOthers'),
  showAll: () => call('showAll'),
  openUrl: (url) => call('openUrl', url),
  showSystemNotification: (notification) =>
    call('showSystemNotification', notification),
  dismissSystemNotification: (tag) => call('dismissSystemNotification', tag),
  onSystemNotificationResponse: (listener) => {
    // Of its own, so that one function added twice is two listeners, each with its `remove`.
    const added = (response: SystemNotificationResponse) => listener(response)
    const held = unheard

    responses.add(added)
    unheard = undefined

    // Not from in here, where whoever listens does not have `remove` yet.
    queueMicrotask(() => held?.forEach(hear))

    return {
      remove: () => {
        responses.delete(added)
      },
    }
  },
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

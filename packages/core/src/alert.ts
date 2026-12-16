import { ask } from './host'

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

export interface AlertApi {
  /**
   * Asks a question in the platform's own dialog, on the window in front: a sheet on macOS.
   * GPUI's `Window::prompt`. Resolves to the index of the button that was pressed, and rejects
   * when no window is open. Where the platform has no such dialog, GPUI draws one in the
   * window.
   */
  alert: (options: AlertOptions) => Promise<number>
}

export const Alert: AlertApi = {
  alert: ({ buttons, ...options }) =>
    ask('alert', {
      ...options,
      buttons: buttons?.length ? buttons : ['OK'],
    }),
}

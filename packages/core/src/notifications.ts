import { call, on } from './host'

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

/** The system's notifications, which are GPUI's. */
export interface NotificationsApi {
  /**
   * Calls `listener` each time a notification of the app's, or a button on one, is clicked,
   * until `remove()`. A click from before anything listened is for the first that does.
   */
  addListener: (listener: (response: SystemNotificationResponse) => void) => {
    remove: () => void
  }
  /** Takes away the notification with this `tag`, where the platform can. */
  dismiss: (tag: string) => void
  /**
   * Shows a notification. GPUI's `show_system_notification`. macOS asks the user's permission
   * the first time, and shows none for an app that is not packaged. Nothing says whether it
   * was shown.
   */
  show: (notification: SystemNotification) => void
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

export const Notifications: NotificationsApi = {
  addListener: (listener) => {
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
  dismiss: (tag) => call('dismissSystemNotification', tag),
  show: (notification) => call('showSystemNotification', notification),
}

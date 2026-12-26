import type { WindowHandle } from './app'
import { nodeId } from './app'

/**
 * The windows of an app that have an `id`, for TypeScript. Each is a function: what it takes is
 * what the window is opened with, and what it gives is what the window is closed with. Add your
 * own by augmenting this interface, next to each window or all in one place:
 *
 * ```ts
 * declare module '@react-gpui/core' {
 *   interface Windows {
 *     settings: () => void
 *     rename: (params: { name: string }) => string
 *   }
 * }
 * ```
 */
// biome-ignore lint/suspicious/noEmptyInterface: an app fills it in
export interface Windows {}

/** The `id` of a window. Any string is one until the app has added its own to `Windows`. */
export type WindowId = [keyof Windows] extends [never]
  ? string
  : keyof Windows & string

type Entry<Id> = Id extends keyof Windows
  ? Windows[Id] extends (params: never) => unknown
    ? Windows[Id]
    : never
  : (params?: unknown) => unknown

/** What the window with this `id` is opened with. */
export type WindowParams<Id extends WindowId> = Parameters<Entry<Id>>[0]

/** What the window with this `id` is closed with. */
export type WindowResult<Id extends WindowId> = ReturnType<Entry<Id>>

/** For an `id` that is one of several: what all of them take, not what any of them does. */
type Given<Id> = (
  Id extends unknown
    ? (given: Parameters<Entry<Id>>) => void
    : never
) extends (given: infer All extends unknown[]) => void
  ? All
  : never

/** Whether a window can be opened with nothing: any of them, for an `id` that is one of several. */
export type OpensAlone<Id extends WindowId> =
  [] extends Parameters<Entry<Id>> ? boolean : never

/** The handle of a window with an `id`, which `useWindow` gives for that `id`. */
export interface OpenedWindow<Id extends WindowId>
  extends Omit<WindowHandle, 'close'> {
  /** Closes the window, and gives this to who opened it. */
  // biome-ignore lint/suspicious/noConfusingVoidType: what one that answers with nothing says it gives
  close: [WindowResult<Id>] extends [void]
    ? () => void
    : (result?: WindowResult<Id>) => void
  /** What the window was opened with. */
  readonly params: WindowParams<Id>
}

/** One window that `openWindow` opened. */
export interface Opening {
  /** Gives this to who asked for it last. The first answer is the one that counts. */
  answer: (result?: unknown) => void
  /** Whether it has its answer, and so is on its way out. */
  answered: boolean
  ask: () => Promise<unknown>
  /** Brings its window to the front, once that has been rendered. */
  focus?: () => void
  id: string
  /** The id of its window in the host too. */
  key: number
  params: unknown
}

/** Whether there has been a window. An app with none has most likely left out an `initial`. */
export const seen = {
  window: false,
}

/** Each `<Window id>` there is: more than one while several have the same `id`. */
const declared = new Set<{
  id: string
  open: (params: unknown) => Promise<unknown>
}>()

/** Said once, a while after the start: an app may look for a session first, and then open one. */
export function sayIfNone() {
  if (declared.size > 0 && !seen.window) {
    console.warn(
      'react-gpui: no window is open. A <Window> with an `id` opens when openWindow is called, or as it is rendered if it has `initial`'
    )
  }
}

/**
 * Opens the `<Window>` with this `id`, which has to be rendered, and resolves with what it is
 * closed with, or `undefined` when the user closes it.
 *
 * Opened again with the same params, one that is open comes to the front, and the answer goes to
 * the last call: the ones before it get `undefined`. With other params it is another window.
 */
export function openWindow<Id extends WindowId>(
  id: Id,
  ...params: Given<Id>
): Promise<WindowResult<Id> | undefined> {
  const found = [...declared].filter((one) => one.id === id)

  return (
    found.length === 1
      ? found[0].open((params as unknown[])[0])
      : Promise.reject(
          new Error(
            `react-gpui: ${found.length ? 'more than one' : 'no'} <Window id="${id}"> is rendered`
          )
        )
  ) as Promise<WindowResult<Id> | undefined>
}

const isPlain = (value: object) =>
  Object.getPrototypeOf(value) === Object.prototype

/** Whether both are the same value, or objects with the same of each name. */
function same(before: unknown, after: unknown) {
  const [was, is] = [before ?? {}, after ?? {}] as Record<string, unknown>[]
  const names = Object.keys(is)

  return (
    Object.is(was, is) ||
    // A date has no names to tell it from another, and neither has a number.
    (isPlain(was) &&
      isPlain(is) &&
      names.length === Object.keys(was).length &&
      names.every((name) => Object.is(was[name], is[name])))
  )
}

function openingOf(id: string, params: unknown) {
  let asked = 0
  let resolve: (result: unknown) => void = () => undefined
  const answer = new Promise<unknown>((done) => {
    resolve = done
  })
  const opening: Opening = {
    answered: false,
    id,
    key: nodeId(),
    params,
    answer: (result) => {
      opening.answered = true
      resolve(result)
    },
    // A button pressed twice asks twice, and what it does with the answer is to be done once.
    ask: () => {
      asked += 1

      const turn = asked

      return answer.then((result) => (turn === asked ? result : undefined))
    },
  }

  return opening
}

/**
 * The windows of one `<Window id>`. Not in React's state: a transition holds back what is set
 * in it until it is over, and one that waits for the window's answer would never be.
 */
export function openings(id: string, initial = false) {
  let all: Opening[] = []
  let changed: () => void = () => undefined

  const set = (next: Opening[]) => {
    all = next
    changed()
  }

  const open = (params?: unknown) => {
    const before = all.find((one) => !one.answered && same(one.params, params))

    if (before) {
      before.focus?.()

      return before.ask()
    }

    const opening = openingOf(id, params)

    set([...all, opening])

    return opening.ask()
  }

  if (initial) {
    open()
  }

  return {
    /** The `<Window>` is there. It is taken out, and all of these with it, by what this gives. */
    declare: () => {
      const window = { id, open }

      declared.add(window)

      return () => {
        declared.delete(window)

        for (const { answer } of all) {
          answer()
        }
      }
    },
    get: () => all,
    /** It has closed. */
    gone: (opening: Opening) => {
      opening.answer()
      set(all.filter((one) => one !== opening))
    },
    subscribe: (listener: () => void) => {
      changed = listener

      return () => {
        changed = () => undefined
      }
    },
  }
}

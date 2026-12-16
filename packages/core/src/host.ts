/// <reference path="./globals.d.ts" />

// The bridge to the Rust host: one function in, one function out, JSON both ways.
// ponytail: JSON on every call; switch to typed host functions if the bridge shows up in profiles.

declare const __host: (op: string, payload?: string) => string | undefined

type Handler = (payload: unknown) => void

/** `globalThis`, for installing globals onto it by name. Their types are in `globals.d.ts`. */
// biome-ignore lint/suspicious/noExplicitAny: a global is assigned by name, before it has a type
export const globals = globalThis as any

// The names web libraries look for the global object under.
globals.self ??= globals
globals.global ??= globals
// As React Native does. Libraries take an app with no `window` for a server, and react-query
// then neither retries nor refetches. There is still no `document`.
globals.window ??= globals
// And with `window` comes this: React Native's name for itself, which libraries look for.
globals.navigator ??= {
  product: 'ReactNative',
}

const handlers: Record<string, Handler> = {}

export function call<T = undefined>(op: string, payload?: unknown): T {
  const out = __host(
    op,
    payload === undefined ? undefined : JSON.stringify(payload)
  )

  return (out === undefined ? undefined : JSON.parse(out)) as T
}

/** A call whose payload is JSON already, and which has no answer. */
export function send(op: string, payload: string) {
  __host(op, payload)
}

/** Register the handler for one kind of message sent by the host. */
export function on<T>(kind: string, handler: (payload: T) => void) {
  handlers[kind] = handler as Handler
}

interface Pending {
  reject: (error: Error) => void
  resolve: (value: unknown) => void
}

const pending = new Map<number, Pending>()
const listeners = new Map<string, Set<Handler>>()
let nextCall = 1

on('native', (answer: { error?: string; id: number; value?: unknown }) => {
  const asked = pending.get(answer.id)

  pending.delete(answer.id)

  if (answer.error === undefined) {
    asked?.resolve(answer.value)
  } else {
    asked?.reject(new Error(answer.error))
  }
})

on(
  'nativeEvent',
  (sent: { event: string; module: string; payload: unknown }) => {
    // A copy, so that a listener that stops listening does not change who hears this one.
    for (const listener of [
      ...(listeners.get(`${sent.module}.${sent.event}`) ?? []),
    ]) {
      listener(sent.payload)
    }
  }
)

/**
 * The Rust half of a package, by the name its `Module` has: `native('storage')`. Payloads and
 * answers are JSON. Every call fails when no module of that name is built into the app's host.
 */
export function native(name: string) {
  return {
    /**
     * Calls the module's `call` and returns its answer, at once. It throws what the module
     * refuses.
     */
    call: <T = undefined>(method: string, payload?: unknown) =>
      call<T>(`${name}.${method}`, payload),
    /**
     * Calls the module's `call_async`, which has GPUI to work with and can take its time. The
     * promise resolves to its answer and rejects with what it refuses.
     */
    callAsync: <T = undefined>(method: string, payload?: unknown) =>
      new Promise<T>((resolve, reject) => {
        const id = nextCall

        nextCall += 1
        pending.set(id, {
          reject,
          resolve: resolve as Pending['resolve'],
        })
        call('native', {
          id,
          method,
          module: name,
          payload,
        })
      }),
    /** Calls `listener` whenever the module sends this event. Returns what stops it. */
    on<T = unknown>(event: string, listener: (payload: T) => void) {
      const key = `${name}.${event}`
      const set = listeners.get(key) ?? new Set()

      listeners.set(key, set)
      set.add(listener as Handler)

      return () => {
        set.delete(listener as Handler)
      }
    },
  }
}

globals.__dispatch = (kind: string, payload: string) => {
  handlers[kind]?.(JSON.parse(payload))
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
export function ask<T>(op: string, payload: object) {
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

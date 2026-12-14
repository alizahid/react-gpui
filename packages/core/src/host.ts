// The bridge to the Rust host: one function in, one function out, JSON both ways.
// ponytail: JSON on every call; switch to typed host functions if the bridge shows up in profiles.

declare const __host: (op: string, payload?: string) => string | undefined

type Handler = (payload: unknown) => void

/** `globalThis`, for installing globals onto it by name. Their types are in `globals.d.ts`. */
// biome-ignore lint/suspicious/noExplicitAny: a global is assigned by name, before it has a type
export const globals = globalThis as any

const handlers: Record<string, Handler> = {}

export function call<T = undefined>(op: string, payload?: unknown): T {
  const out = __host(
    op,
    payload === undefined ? undefined : JSON.stringify(payload)
  )

  return (out === undefined ? undefined : JSON.parse(out)) as T
}

/**
 * The Rust half of a package, by the name its `Module` has: `native('storage')`. A `call`
 * goes to that module's `call`, with a payload that is JSON, and returns its answer. It throws
 * what the module refuses, and when no module of that name is built into the app's host.
 */
export function native(name: string) {
  return {
    call: <T = undefined>(method: string, payload?: unknown) =>
      call<T>(`${name}.${method}`, payload),
  }
}

/** Register the handler for one kind of message sent by the host. */
export function on<T>(kind: string, handler: (payload: T) => void) {
  handlers[kind] = handler as Handler
}

globals.__dispatch = (kind: string, payload: string) => {
  handlers[kind]?.(JSON.parse(payload))
}

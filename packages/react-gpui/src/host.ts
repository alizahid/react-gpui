// The bridge to the Rust host: one function in, one function out, JSON both ways.
// ponytail: JSON on every call; switch to typed host functions if the bridge shows up in profiles.

declare const __host: (op: string, payload?: string) => string | undefined

type Handler = (payload: any) => void

const handlers: Record<string, Handler> = {}

export function call<T = undefined>(op: string, payload?: unknown): T {
  const out = __host(op, payload === undefined ? undefined : JSON.stringify(payload))

  return (out === undefined ? undefined : JSON.parse(out)) as T
}

/** Register the handler for one kind of message sent by the host. */
export function on(kind: string, handler: Handler) {
  handlers[kind] = handler
}

;(globalThis as any).__dispatch = (kind: string, payload: string) => {
  handlers[kind]?.(JSON.parse(payload))
}

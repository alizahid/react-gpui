// What `storage` does, over whatever keeps the values: the Rust half in an app, a stand-in in
// the check.

/** The Rust half of the package, as `native('storage')` gives it. */
export interface Backend {
  call: <T = undefined>(method: string, payload?: unknown) => T
}

export function createStorage(backend: Backend) {
  // Everything is read once, the first time anything is asked for, and kept here. So a `get`
  // does not go to Rust, and gives the same object each time until the key is set again.
  let values: Map<string, unknown> | undefined
  const listeners = new Map<string, Set<() => void>>()

  const all = () => {
    values ??= new Map(
      Object.entries(backend.call<Record<string, unknown>>('all'))
    )

    return values
  }

  const changed = (keys: Iterable<string>) => {
    for (const key of keys) {
      for (const listener of listeners.get(key) ?? []) {
        listener()
      }
    }
  }

  const remove = (key: string) => {
    // The disk first, here and below: a write that fails throws, and changes nothing here.
    if (all().has(key)) {
      backend.call('delete', {
        key,
      })
      all().delete(key)
      changed([key])
    }
  }

  return {
    /** Forgets every key. */
    clear() {
      const keys = [...all().keys()]

      backend.call('clear')
      all().clear()
      changed(keys)
    },
    /** Forgets a key. */
    delete: remove,
    /** What a key was last set to, or `undefined` if it has not been or was deleted. */
    get: <T = unknown>(key: string) => all().get(key) as T | undefined,
    /** Every key that is set, in no order to rely on. */
    keys: () => [...all().keys()],
    /**
     * Keeps a value under a key, on disk before this returns. The value is anything JSON has:
     * what is kept is what `JSON.stringify` makes of it, so a `Date` comes back as a string.
     * Setting `undefined` deletes the key.
     */
    set(key: string, value: unknown) {
      const text = JSON.stringify(value)

      if (text === undefined) {
        remove(key)

        return
      }

      // What a `get` gives now is what it gives after a restart, and is not the caller's own
      // object, which they may go on to change.
      const kept = JSON.parse(text)

      const before = all()

      backend.call('set', {
        key,
        value: kept,
      })
      before.set(key, kept)
      changed([key])
    },
    /** Calls `listener` whenever a key's value changes. Returns what stops it. */
    subscribe(key: string, listener: () => void) {
      const set = listeners.get(key) ?? new Set()

      listeners.set(key, set)
      set.add(listener)

      return () => {
        set.delete(listener)
      }
    },
  }
}

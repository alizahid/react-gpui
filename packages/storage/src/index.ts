import { native } from '@react-gpui/core'
import { useCallback, useSyncExternalStore } from 'react'
import { createStorage } from './store'

const { subscribe, ...store } = createStorage(native('storage'))

/**
 * Values that are still there the next time the app runs, each under a key. They are kept in
 * one file in the app's data folder, which is named after the app's `package.json` name:
 * `~/Library/Application Support/<name>/storage.bin` on macOS. The file is encrypted, with a
 * key that is kept in the system's keyring. Without the keyring, every method throws.
 *
 * It is for settings and small state. The file is written whole on every change, so it is
 * not for a lot of data.
 */
export const storage = store

/**
 * A key of `storage` as state: `const [theme, setTheme] = useStorage('theme', 'system')`.
 * The value is `initial` until the key is set. Every component that uses the key renders
 * again when it changes, whoever changed it, `storage.set` included.
 */
export function useStorage<T>(key: string, initial: T) {
  const kept = useSyncExternalStore(
    useCallback((listener) => subscribe(key, listener), [key]),
    () => store.get<T>(key)
  )
  const value = kept === undefined ? initial : kept
  const set = useCallback(
    (next: T | ((last: T) => T)) => {
      const last = store.get<T>(key)

      store.set(
        key,
        typeof next === 'function'
          ? (next as (last: T) => T)(last === undefined ? initial : last)
          : next
      )
    },
    [key, initial]
  )

  return [value, set] as const
}

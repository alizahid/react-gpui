import { storage } from '@react-gpui/storage'
import type { Storage } from 'redux-persist'

/** redux-persist over `@react-gpui/storage`, in place of its `localStorage` default. */
export const diskStorage: Storage = {
  getItem: async (key: string) => storage.get<string>(key) ?? null,
  setItem: async (key: string, value: string) => storage.set(key, value),
  removeItem: async (key: string) => storage.delete(key),
}

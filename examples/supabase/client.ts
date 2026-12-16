import { storage } from '@react-gpui/storage'
import type { SupabaseClientOptions } from '@supabase/supabase-js'
import { createClient } from '@supabase/supabase-js'

/** A real project, when both are set in `.env.local`. Without them, `server.ts`. */
export const REAL = Boolean(process.env.PUBLIC_SUPABASE_URL)
export const URL_BASE =
  process.env.PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:4322'
export const KEY = process.env.PUBLIC_SUPABASE_KEY ?? 'sb_publishable_local'

/**
 * Where supabase-js keeps the session. It has no `localStorage` here, and without this the
 * session is in memory and gone at quit.
 *
 * ponytail: `storage` is a plain text file. A real app wants the system's keychain, which
 * react-gpui does not have.
 */
export const sessionStore = {
  getItem: (key: string) => storage.get<string>(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
}

export function connect(
  options: SupabaseClientOptions<'public'> & { key?: string } = {}
) {
  const { key = 'supabase.auth', auth, ...rest } = options

  return createClient(URL_BASE, KEY, {
    ...rest,
    auth: { storage: sessionStore, storageKey: key, ...auth },
  })
}

export type Supabase = ReturnType<typeof connect>

export interface Todo {
  done: boolean
  id: number
  priority: number
  title: string
}

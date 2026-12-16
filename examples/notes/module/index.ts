import { native } from '@react-gpui/core'

const notes = native('notes')

/** The app's data folder, which may not be there yet. */
export const dataFolder = () => notes.call<string>('dir')

export const readText = (path: string) =>
  notes.callAsync<string>('read', { path })

export const writeText = (path: string, text: string) =>
  notes.callAsync<null>('write', { path, text })

/** Calls `listener` after every file the module has written. Returns what stops it. */
export const onSaved = (listener: (path: string) => void) =>
  notes.on<{ path: string }>('saved', ({ path }) => listener(path))

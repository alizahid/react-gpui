// FormData. It holds its entries, and the host makes the multipart body from them.

import { globals } from '../host'
import { Blob } from './blob'

/** A name, its value, and for a Blob the file name it is sent under. */
type Entry = [name: string, value: string | Blob, filename?: string]

const held = new WeakMap<FormData, Entry[]>()

/** A form's entries with their file names, which is more than its own methods tell. */
export const entriesOf = (form: FormData) => held.get(form) ?? []

export class FormData {
  constructor() {
    held.set(this, [])
  }

  append(name: string, value: unknown, filename?: string) {
    entriesOf(this).push(
      value instanceof Blob
        ? [
            name,
            value,
            filename ??
              (
                value as {
                  name?: string
                }
              ).name ??
              'blob',
          ]
        : [name, String(value)]
    )
  }

  // ponytail: a set entry goes to the end, not where the first of its name was.
  set(name: string, value: unknown, filename?: string) {
    this.delete(name)
    this.append(name, value, filename)
  }

  delete(name: string) {
    held.set(
      this,
      entriesOf(this).filter(([key]) => key !== name)
    )
  }

  get(name: string) {
    return entriesOf(this).find(([key]) => key === name)?.[1] ?? null
  }

  getAll(name: string) {
    return entriesOf(this)
      .filter(([key]) => key === name)
      .map(([, value]) => value)
  }

  has(name: string) {
    return entriesOf(this).some(([key]) => key === name)
  }

  forEach(
    callback: (value: string | Blob, name: string, parent: FormData) => void
  ) {
    for (const [name, value] of entriesOf(this)) {
      callback(value, name, this)
    }
  }

  *entries(): IterableIterator<[string, string | Blob]> {
    for (const [name, value] of entriesOf(this)) {
      yield [name, value]
    }
  }

  *keys(): IterableIterator<string> {
    for (const [name] of entriesOf(this)) {
      yield name
    }
  }

  *values(): IterableIterator<string | Blob> {
    for (const [, value] of entriesOf(this)) {
      yield value
    }
  }

  [Symbol.iterator]() {
    return this.entries()
  }
}

// Not only where there is none: a request tells a form by this class.
globals.FormData = FormData

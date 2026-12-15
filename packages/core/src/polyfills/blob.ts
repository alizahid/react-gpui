// Blob and FileReader. A Blob keeps what it was made from, text or bytes, and makes the other
// from it only when asked.
// ponytail: a FileReader has `onload` and `onerror` and reads text or bytes, which is what
// whatwg-fetch asks of one. Add events and `readAsDataURL` when something needs them.

import { globals } from '../host'

/** What a Blob holds. A subclass may get it from elsewhere, as a `File` does from disk. */
export const content = Symbol('content')

type Held = string | Uint8Array
type Part = string | ArrayBuffer | ArrayBufferView | Blob

export const textOf = (held: Held) =>
  typeof held === 'string' ? held : new TextDecoder().decode(held)

export const bytesOf = (held: Held) =>
  typeof held === 'string' ? new TextEncoder().encode(held) : held

function piece(part: Part): Uint8Array {
  if (part instanceof Blob) {
    return bytesOf(part[content]())
  }
  if (part instanceof ArrayBuffer) {
    return new Uint8Array(part)
  }
  if (ArrayBuffer.isView(part)) {
    return new Uint8Array(part.buffer, part.byteOffset, part.byteLength)
  }

  return bytesOf(String(part))
}

function join(parts: Part[]) {
  const pieces = parts.map(piece)
  const out = new Uint8Array(
    pieces.reduce((length, each) => length + each.length, 0)
  )
  let at = 0

  for (const each of pieces) {
    out.set(each, at)
    at += each.length
  }

  return out
}

export class Blob {
  readonly #held: Held
  readonly #type: string

  constructor(
    parts: Part[] = [],
    options: {
      type?: string
    } = {}
  ) {
    const [only] = parts

    this.#held =
      parts.length === 1 && typeof only === 'string' ? only : join(parts)
    this.#type = options.type ?? ''
  }

  [content](): Held {
    return this.#held
  }

  get size() {
    return bytesOf(this[content]()).length
  }

  get type() {
    return this.#type
  }

  // These are async so that a file that cannot be read rejects, and does not throw.
  // biome-ignore lint/suspicious/useAwait: see above
  async text() {
    return textOf(this[content]())
  }

  // biome-ignore lint/suspicious/useAwait: see above
  async arrayBuffer() {
    return bytesOf(this[content]()).slice().buffer
  }

  slice(start?: number, end?: number, type?: string) {
    return new Blob([bytesOf(this[content]()).slice(start, end)], {
      type,
    })
  }
}

class FileReader {
  result: string | ArrayBuffer | null = null
  error: unknown = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null

  #read(reading: Promise<string | ArrayBuffer>) {
    reading.then(
      (result) => {
        this.result = result
        this.onload?.()
      },
      (error) => {
        this.error = error
        this.onerror?.()
      }
    )
  }

  readAsText(blob: Blob) {
    this.#read(blob.text())
  }

  readAsArrayBuffer(blob: Blob) {
    this.#read(blob.arrayBuffer())
  }
}

// Not only where there is none: a `File` is one of these, and whatwg-fetch tells a Blob by
// the global one.
globals.Blob = Blob
globals.FileReader = FileReader

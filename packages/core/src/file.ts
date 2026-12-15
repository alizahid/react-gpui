import { call } from './host'
import { Blob, content } from './polyfills/blob'

type Read =
  | {
      text: string
    }
  | {
      base64: string
    }
  | {
      error: string
    }

const SEPARATOR = /[/\\]/u

/**
 * A file on disk, by its path. A relative path starts at the app's bundle.
 *
 * Give one to `fetch` as a body, or append it to a `FormData`, and the host sends it straight
 * from disk: its bytes never come into JavaScript. Reading it with `text()` or `arrayBuffer()`
 * does bring them in.
 */
export class File extends Blob {
  readonly path: string

  constructor(path: string) {
    super()

    this.path = path
  }

  #info() {
    return call<{
      exists: boolean
      size: number
      type: string
    }>('fileInfo', this.path)
  }

  /** The last part of the path. */
  get name() {
    return this.path.split(SEPARATOR).at(-1) ?? ''
  }

  get exists() {
    return this.#info().exists
  }

  /** In bytes, and 0 for a file that is not there. */
  override get size() {
    return this.#info().size
  }

  /** The media type its extension stands for, such as `image/png`, or nothing. */
  override get type() {
    return this.#info().type
  }

  override [content]() {
    const read = call<Read>('fileRead', this.path)

    if ('error' in read) {
      throw new Error(read.error)
    }

    return 'text' in read ? read.text : Uint8Array.fromBase64(read.base64)
  }
}

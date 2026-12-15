import { host } from './host'
import { fileBlob, reader } from './polyfills/native'
import { WebFile } from './web-file'

const SEPARATOR = /[/\\]/u

/**
 * A file on disk, by its path. A relative path starts at the app's bundle.
 *
 * Give one to `fetch` as a body, or append it to a `FormData`, and the host sends it straight
 * from disk: its bytes never come into JavaScript. Reading it with `text()` or `arrayBuffer()`
 * does bring them in.
 *
 * Its `size` and `type` are as they were when it was made.
 */
export class File extends WebFile {
  readonly path: string

  constructor(path: string) {
    super([], path.split(SEPARATOR).at(-1) ?? '')

    this.path = path

    // The blob made just now is empty. The host puts the file behind its name.
    Object.assign(this.data, fileBlob(this.data, path))
  }

  get exists() {
    return host.call<{
      exists: boolean
    }>('fileInfo', this.path).exists
  }

  text() {
    return reader.readAsText(this.data, 'UTF-8')
  }

  async arrayBuffer() {
    const url = await reader.readAsDataURL(this.data)

    return Uint8Array.fromBase64(url.split(',')[1] ?? '').buffer
  }
}

import { ask, call } from './host'

/**
 * The system's clipboard, which holds one thing at a time: text, an image, or files copied in
 * the file manager. Each `read` gives what it is for when the clipboard holds that, and nothing
 * when it holds something else.
 */
export interface ClipboardApi {
  /** The paths of the files on the clipboard, or an empty list when it holds none. */
  readFiles: () => Promise<string[]>
  /**
   * The image on the clipboard, or `undefined` when it holds none. It is a `data:` URI, which
   * is what `<Image src>` shows and what `writeImage` takes: `data:image/png;base64,…`.
   */
  readImage: () => Promise<string | undefined>
  /** The text on the clipboard, or an empty string when it holds none. */
  readText: () => Promise<string>
  /**
   * Puts an image on the clipboard: a `data:` URI, an imported file, a path into the app's
   * `assets` directory, or an absolute path on disk. PNG, JPEG, WebP, GIF, SVG, BMP, TIFF or
   * ICO. A URL is not taken.
   */
  writeImage: (src: string) => void
  writeText: (text: string) => void
}

async function read<T>(what: 'text' | 'image' | 'files', empty: T) {
  return (
    (await ask<T | null>('clipboardRead', {
      what,
    })) ?? empty
  )
}

export const Clipboard: ClipboardApi = {
  readFiles: () => read<string[]>('files', []),
  readImage: () => read<string | undefined>('image', undefined),
  readText: () => read('text', ''),
  writeImage: (src) => call('clipboardWriteImage', src),
  writeText: (text) => call('clipboardWrite', text),
}

// The globals this runtime provides. There is no DOM, so TypeScript's "DOM" lib must stay off;
// these declarations cover exactly what exists.

// --- Always present ---

declare const console: {
  log: (...args: unknown[]) => void
  info: (...args: unknown[]) => void
  warn: (...args: unknown[]) => void
  error: (...args: unknown[]) => void
  debug: (...args: unknown[]) => void
  trace: (...args: unknown[]) => void
  /** Logs an error if `condition` is not truthy, and does not throw. */
  assert: (condition: unknown, ...args: unknown[]) => void
}

/**
 * Not Node's: it has `env` alone, for the variables whose names start with `PUBLIC_`, which
 * `react-gpui` writes into the bundle from the app's `.env` files.
 */
declare const process: {
  env: Record<string, string | undefined>
}

// The first is for a promise's `resolve`, whose one parameter the second would ask for.
declare function setTimeout(
  callback: (value?: never) => void,
  ms?: number
): number
declare function setTimeout<A extends unknown[]>(
  callback: (...args: A) => void,
  ms?: number,
  ...args: A
): number
declare function setInterval<A extends unknown[]>(
  callback: (...args: A) => void,
  ms?: number,
  ...args: A
): number
declare function setImmediate<A extends unknown[]>(
  callback: (...args: A) => void,
  ...args: A
): number
declare function requestAnimationFrame(callback: (time: number) => void): number
declare function clearTimeout(id?: number): void
declare function clearInterval(id?: number): void
declare function clearImmediate(id?: number): void
declare function cancelAnimationFrame(id?: number): void
declare function queueMicrotask(callback: () => void): void

declare const performance: {
  now: () => number
}

// Built into Hermes.
declare class TextEncoder {
  readonly encoding: 'utf-8'
  encode(input?: string): Uint8Array<ArrayBuffer>
}

interface TextDecoderOptions {
  fatal?: boolean
  ignoreBOM?: boolean
}

declare class TextDecoder {
  constructor(label?: string, options?: TextDecoderOptions)
  readonly encoding: string
  readonly fatal: boolean
  readonly ignoreBOM: boolean
  decode(
    input?: ArrayBuffer | ArrayBufferView,
    options?: {
      stream?: boolean
    }
  ): string
}

declare function atob(data: string): string
declare function btoa(data: string): string

interface Uint8Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  toBase64: () => string
}

interface Uint8ArrayConstructor {
  fromBase64: (data: string) => Uint8Array<ArrayBuffer>
}

// The rest of the web's globals an app has with nothing to import.

/** What the web refuses things with, by name: a `QuotaExceededError`, an `AbortError`. */
declare class DOMException extends Error {
  constructor(message?: string, name?: string)
  /** The number the web once had for the name, such as 20 for an `AbortError`, or 0. */
  readonly code: number
}

// `@react-gpui/crypto` adds `subtle` to this.
interface Crypto {
  getRandomValues: <T extends ArrayBufferView>(array: T) => T
  randomUUID: () => `${string}-${string}-${string}-${string}-${string}`
}

declare const crypto: Crypto

declare function structuredClone<T>(value: T): T

// --- Imported files ---

// The build copies an imported file beside the bundle, and the import is the path to it there,
// which is what a `src` takes: that of an `<Image>`, or of `@react-gpui/audio` and
// `@react-gpui/video`. The sounds and videos here are the ones macOS plays.
declare module '*.aac' {
  const path: string
  export default path
}
declare module '*.aiff' {
  const path: string
  export default path
}
declare module '*.avif' {
  const path: string
  export default path
}
declare module '*.bmp' {
  const path: string
  export default path
}
declare module '*.caf' {
  const path: string
  export default path
}
declare module '*.flac' {
  const path: string
  export default path
}
declare module '*.gif' {
  const path: string
  export default path
}
declare module '*.ico' {
  const path: string
  export default path
}
declare module '*.jpeg' {
  const path: string
  export default path
}
declare module '*.jpg' {
  const path: string
  export default path
}
declare module '*.m4a' {
  const path: string
  export default path
}
declare module '*.m4v' {
  const path: string
  export default path
}
declare module '*.mov' {
  const path: string
  export default path
}
declare module '*.mp3' {
  const path: string
  export default path
}
declare module '*.mp4' {
  const path: string
  export default path
}
declare module '*.png' {
  const path: string
  export default path
}
declare module '*.svg' {
  const path: string
  export default path
}
declare module '*.tiff' {
  const path: string
  export default path
}
declare module '*.wav' {
  const path: string
  export default path
}
declare module '*.webp' {
  const path: string
  export default path
}

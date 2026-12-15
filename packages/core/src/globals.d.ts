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
}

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

// --- @react-gpui/core/polyfills/crypto ---

// `@react-gpui/crypto` adds `subtle` to this.
interface Crypto {
  getRandomValues: <T extends ArrayBufferView>(array: T) => T
  randomUUID: () => `${string}-${string}-${string}-${string}-${string}`
}

declare const crypto: Crypto

// --- @react-gpui/core/polyfills/structured-clone ---

declare function structuredClone<T>(value: T): T

// --- @react-gpui/core/polyfills/abort ---

declare class Event {
  constructor(
    type: string,
    init?: {
      cancelable?: boolean
    }
  )
  readonly type: string
  readonly cancelable: boolean
  readonly defaultPrevented: boolean
  readonly timeStamp: number
}

type EventListener =
  | ((event: Event) => void)
  | {
      handleEvent: (event: Event) => void
    }

declare class EventTarget {
  addEventListener(
    type: string,
    listener: EventListener | null,
    options?:
      | boolean
      | {
          once?: boolean
        }
  ): void
  removeEventListener(type: string, listener: EventListener | null): void
  dispatchEvent(event: Event): boolean
}

declare class DOMException extends Error {
  constructor(message?: string, name?: string)
}

declare class AbortSignal extends EventTarget {
  /** A signal that aborts when the first of these does. */
  static any(signals: Iterable<AbortSignal>): AbortSignal
  /** A signal that aborts after this many milliseconds. */
  static timeout(ms: number): AbortSignal
  readonly aborted: boolean
  readonly reason?: unknown
  onabort: ((event: Event) => void) | null
  throwIfAborted(): void
}

declare class AbortController {
  readonly signal: AbortSignal
  abort(reason?: unknown): void
}

// --- @react-gpui/core/polyfills/url ---

declare class URLSearchParams {
  constructor(
    init?: string | Record<string, string> | Iterable<[string, string]>
  )
  readonly size: number
  append(name: string, value: string): void
  delete(name: string, value?: string): void
  get(name: string): string | null
  getAll(name: string): string[]
  has(name: string, value?: string): boolean
  set(name: string, value: string): void
  sort(): void
  forEach(
    callback: (value: string, name: string, parent: URLSearchParams) => void
  ): void
  keys(): IterableIterator<string>
  values(): IterableIterator<string>
  entries(): IterableIterator<[string, string]>
  [Symbol.iterator](): IterableIterator<[string, string]>
  toString(): string
}

declare class URL {
  constructor(url: string | URL, base?: string | URL)
  static canParse(url: string | URL, base?: string | URL): boolean
  static parse(url: string | URL, base?: string | URL): URL | null
  href: string
  readonly origin: string
  protocol: string
  username: string
  password: string
  host: string
  hostname: string
  port: string
  pathname: string
  search: string
  hash: string
  readonly searchParams: URLSearchParams
  toString(): string
  toJSON(): string
}

// --- Imported files ---

// The build copies an imported image beside the bundle, and the import is the path to it there,
// which is what an `<Image>` takes as its `src`.
declare module '*.avif' {
  const path: string
  export default path
}
declare module '*.bmp' {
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
declare module '*.webp' {
  const path: string
  export default path
}

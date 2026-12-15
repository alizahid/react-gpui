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

declare class TextDecoder {
  constructor(
    label?: string,
    options?: {
      fatal?: boolean
      ignoreBOM?: boolean
    }
  )
  readonly encoding: string
  decode(input?: ArrayBuffer | ArrayBufferView): string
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

declare const crypto: {
  getRandomValues: <T extends ArrayBufferView>(array: T) => T
  randomUUID: () => `${string}-${string}-${string}-${string}-${string}`
}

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
  delete(name: string): void
  get(name: string): string | null
  getAll(name: string): string[]
  has(name: string): boolean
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
  static canParse(url: string, base?: string): boolean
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

// --- @react-gpui/core/polyfills/fetch ---

type BlobPart = string | ArrayBuffer | ArrayBufferView | Blob

declare class Blob {
  constructor(
    parts?: BlobPart[],
    options?: {
      type?: string
    }
  )
  readonly size: number
  readonly type: string
  arrayBuffer(): Promise<ArrayBuffer>
  text(): Promise<string>
  slice(start?: number, end?: number, type?: string): Blob
}

/** Only `onload` and `onerror`: there are no events. */
declare class FileReader {
  readonly result: string | ArrayBuffer | null
  readonly error: unknown
  onload: (() => void) | null
  onerror: (() => void) | null
  readAsArrayBuffer(blob: Blob): void
  readAsText(blob: Blob): void
}

/** A `File` from `@react-gpui/core` appended to one is sent from disk, and never read here. */
declare class FormData {
  append(name: string, value: string | Blob, filename?: string): void
  set(name: string, value: string | Blob, filename?: string): void
  get(name: string): string | Blob | null
  getAll(name: string): (string | Blob)[]
  has(name: string): boolean
  delete(name: string): void
  forEach(
    callback: (value: string | Blob, name: string, parent: FormData) => void
  ): void
  keys(): IterableIterator<string>
  values(): IterableIterator<string | Blob>
  entries(): IterableIterator<[string, string | Blob]>
  [Symbol.iterator](): IterableIterator<[string, string | Blob]>
}

type HeadersInit = Headers | Record<string, string> | Iterable<[string, string]>

type BodyInit =
  | string
  | ArrayBuffer
  | ArrayBufferView
  | URLSearchParams
  | Blob
  | FormData

/** Only the handlers below: there are no events, and no timeout or progress. */
declare class XMLHttpRequest {
  readonly readyState: number
  readonly status: number
  readonly statusText: string
  readonly responseURL: string
  // biome-ignore lint/suspicious/noExplicitAny: the same type as the web's, which depends on responseType
  readonly response: any
  readonly responseText: string
  responseType: '' | 'arraybuffer' | 'blob' | 'json' | 'text'
  withCredentials: boolean
  onload: (() => void) | null
  onerror: (() => void) | null
  onabort: (() => void) | null
  ontimeout: (() => void) | null
  onreadystatechange: (() => void) | null
  open(method: string, url: string): void
  setRequestHeader(name: string, value: string): void
  getResponseHeader(name: string): string | null
  getAllResponseHeaders(): string
  send(body?: BodyInit | null): void
  abort(): void
}

declare class Headers {
  constructor(init?: HeadersInit)
  append(name: string, value: string): void
  set(name: string, value: string): void
  get(name: string): string | null
  has(name: string): boolean
  delete(name: string): void
  forEach(
    callback: (value: string, name: string, parent: Headers) => void
  ): void
  keys(): IterableIterator<string>
  values(): IterableIterator<string>
  entries(): IterableIterator<[string, string]>
  [Symbol.iterator](): IterableIterator<[string, string]>
}

interface RequestInit {
  body?: BodyInit | null
  headers?: HeadersInit
  method?: string
  signal?: AbortSignal | null
}

declare class Request {
  constructor(input: string | URL | Request, init?: RequestInit)
  readonly headers: Headers
  readonly method: string
  readonly url: string
  readonly signal?: AbortSignal
  readonly bodyUsed: boolean
  arrayBuffer(): Promise<ArrayBuffer>
  blob(): Promise<Blob>
  text(): Promise<string>
  // biome-ignore lint/suspicious/noExplicitAny: the same signature as the web's Request.json()
  json(): Promise<any>
  clone(): Request
}

declare class Response {
  static error(): Response
  static redirect(url: string, status?: number): Response
  constructor(
    body?: BodyInit | null,
    init?: {
      status?: number
      statusText?: string
      headers?: HeadersInit
    }
  )
  readonly headers: Headers
  readonly ok: boolean
  readonly status: number
  readonly statusText: string
  readonly url: string
  readonly bodyUsed: boolean
  arrayBuffer(): Promise<ArrayBuffer>
  blob(): Promise<Blob>
  text(): Promise<string>
  // biome-ignore lint/suspicious/noExplicitAny: the same signature as the web's Response.json()
  json(): Promise<any>
  clone(): Response
}

/** An answer is whole before any of it is here: there is no streaming. */
declare function fetch(
  input: string | URL | Request,
  init?: RequestInit
): Promise<Response>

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

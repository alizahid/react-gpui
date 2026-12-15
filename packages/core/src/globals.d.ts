/// <reference path="./vendor/typescript/webcrypto.d.ts" />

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

declare const crypto: {
  getRandomValues: <T extends ArrayBufferView>(array: T) => T
  randomUUID: () => `${string}-${string}-${string}-${string}-${string}`
  /**
   * Peculiar's, with the host doing the cryptography. Not everything the standard allows is
   * here: AES-GCM takes an iv of 12 bytes and a tag of 128 bits, ECDSA signs with the hash made
   * for its curve, and RSA keys are made with the exponent 65537.
   */
  subtle: SubtleCrypto
}

declare const CryptoKey: {
  prototype: CryptoKey
  new (): CryptoKey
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

// --- @react-gpui/core/polyfills/streams ---

// These are web-streams-polyfill's.

type WebStreams = typeof import('web-streams-polyfill')
declare const ReadableStream: WebStreams['ReadableStream']
// biome-ignore lint/suspicious/noExplicitAny: the web's own default
type ReadableStream<R = any> = import('web-streams-polyfill').ReadableStream<R>
declare const WritableStream: WebStreams['WritableStream']
// biome-ignore lint/suspicious/noExplicitAny: the web's own default
type WritableStream<W = any> = import('web-streams-polyfill').WritableStream<W>
declare const TransformStream: WebStreams['TransformStream']
type TransformStream<
  // biome-ignore lint/suspicious/noExplicitAny: the web's own default
  I = any,
  // biome-ignore lint/suspicious/noExplicitAny: the web's own default
  O = any,
> = import('web-streams-polyfill').TransformStream<I, O>
declare const ByteLengthQueuingStrategy: WebStreams['ByteLengthQueuingStrategy']
declare const CountQueuingStrategy: WebStreams['CountQueuingStrategy']
// biome-ignore lint/suspicious/noExplicitAny: the web's own default
type ReadableStreamDefaultController<R = any> =
  import('web-streams-polyfill').ReadableStreamDefaultController<R>
// biome-ignore lint/suspicious/noExplicitAny: the web's own default
type ReadableStreamDefaultReader<R = any> =
  import('web-streams-polyfill').ReadableStreamDefaultReader<R>
// biome-ignore lint/suspicious/noExplicitAny: the web's own default
type TransformStreamDefaultController<O = any> =
  import('web-streams-polyfill').TransformStreamDefaultController<O>

// --- @react-gpui/core/polyfills/encoding-streams ---

// These two are Expo's.

declare const TextDecoderStream: typeof import('./vendor/expo/TextDecoderStream').TextDecoderStream
type TextDecoderStream =
  import('./vendor/expo/TextDecoderStream').TextDecoderStream
declare const TextEncoderStream: typeof import('./vendor/expo/TextDecoderStream').TextEncoderStream
type TextEncoderStream =
  import('./vendor/expo/TextDecoderStream').TextEncoderStream

// --- @react-gpui/core/polyfills/fetch ---

// These five are React Native's own classes, as it wrote them.

// Blob and FormData are interfaces because React's types declare each as an empty one, which
// these add to.
type ReactNativeBlob =
  import('./vendor/react-native/Libraries/Blob/Blob').default
declare const Blob: typeof import('./vendor/react-native/Libraries/Blob/Blob').default
interface Blob extends ReactNativeBlob {}

/** The web's `File`, made of parts. One from `@react-gpui/core` is a file on disk instead. */
declare const File: typeof import('./web-file').WebFile
type File = import('./web-file').WebFile

declare const FileReader: typeof import('./vendor/react-native/Libraries/Blob/FileReader').default
type FileReader =
  import('./vendor/react-native/Libraries/Blob/FileReader').default

declare const XMLHttpRequest: typeof import('./vendor/react-native/Libraries/Network/XMLHttpRequest').default
type XMLHttpRequest =
  import('./vendor/react-native/Libraries/Network/XMLHttpRequest').default

/**
 * React Native's, with the rest of the web's methods as Expo adds them. A file goes in as a
 * `File` from `@react-gpui/core` or, as in React Native, as its path in `uri`. Either way it is
 * sent from disk, and never read here.
 */
type ExpoFormData = import('./vendor/expo/FormData').ExpoFormData
declare const FormData: typeof import('./vendor/expo/FormData').ExpoFormData
interface FormData extends ExpoFormData {}
type FormDataEntryValue = string | File

type HeadersInit = Headers | Record<string, string> | Iterable<[string, string]>

type BodyInit =
  | string
  | ArrayBuffer
  | ArrayBufferView
  | URLSearchParams
  | Blob
  | FormData

type RequestCredentials = 'include' | 'omit' | 'same-origin'
type RequestMode = 'cors' | 'navigate' | 'no-cors' | 'same-origin'
type RequestRedirect = 'error' | 'follow' | 'manual'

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
  /** The body as it arrives. Only an answer that `fetch` gave has one. */
  readonly body: ReadableStream<Uint8Array<ArrayBuffer>> | null
  arrayBuffer(): Promise<ArrayBuffer>
  blob(): Promise<Blob>
  formData(): Promise<FormData>
  text(): Promise<string>
  // biome-ignore lint/suspicious/noExplicitAny: the same signature as the web's Response.json()
  json(): Promise<any>
  clone(): Response
}

/**
 * Expo's. An answer is given once its headers are here, and its `body` is a stream of what
 * follows.
 */
declare function fetch(
  input: string | URL | Request,
  init?: RequestInit
): Promise<Response>

// --- @react-gpui/core/polyfills/web-socket ---

type ReactNativeWebSocket =
  import('./vendor/react-native/Libraries/WebSocket/WebSocket').default

/** What a socket heard: text, or bytes as its `binaryType` says to give them. */
type WebSocketMessageEvent =
  import('./vendor/react-native/src/private/webapis/html/events/MessageEvent').default & {
    readonly data: string | ArrayBuffer | Blob
  }

type WebSocketCloseEvent =
  import('./vendor/react-native/src/private/webapis/websockets/events/CloseEvent').default

/**
 * React Native's, as it wrote it. `binaryType` starts unset, which gives bytes as an
 * `ArrayBuffer`. The third argument is React Native's own: headers to ask with.
 */
declare const WebSocket: {
  new (
    url: string,
    protocols?: string | string[] | null,
    options?: {
      headers?: Record<string, string>
    } | null
  ): WebSocket
  readonly CONNECTING: number
  readonly OPEN: number
  readonly CLOSING: number
  readonly CLOSED: number
}

// React Native types every handler as hearing a plain event. These two say what theirs hear.
interface WebSocket
  extends Omit<
    ReactNativeWebSocket,
    'addEventListener' | 'onclose' | 'onmessage'
  > {
  addEventListener: ((
    type: 'message',
    listener: (event: WebSocketMessageEvent) => unknown
  ) => void) &
    ((
      type: 'close',
      listener: (event: WebSocketCloseEvent) => unknown
    ) => void) &
    ReactNativeWebSocket['addEventListener']
  onclose: ((event: WebSocketCloseEvent) => unknown) | null
  onmessage: ((event: WebSocketMessageEvent) => unknown) | null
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

// Not Expo's. Its fetch is built on a native module: a request object that is started, and a
// response object that says what came of it and gives the body as it arrives. These are those
// two, with the host doing the request, as it does for React Native's XMLHttpRequest
// (`polyfills/networking.ts`).

import { globals, host } from '../../../host'
import { networking } from '../../../polyfills/networking'
import type { RequestBody } from '../../react-native/Libraries/Network/convertRequestBody'
import type {
  NativeResponse as Declared,
  NativeHeadersType,
  NativeRequestInit,
  NativeResponseEvents,
} from './NativeRequest'

declare global {
  /** Expo's code asks before it warns of something that is only so in Expo. Never true here. */
  const __DEV__: boolean
}

globals.__DEV__ ??= false

type Bytes = Uint8Array<ArrayBuffer>
// biome-ignore lint/suspicious/noExplicitAny: whatever each event is told
type Listeners = Record<string, (...args: any[]) => void>

/** What Expo's native objects are: something that tells its listeners of events. */
export class SharedObject<Events extends Listeners = Listeners> {
  private readonly heard = new Map<keyof Events, Set<Events[keyof Events]>>()

  addListener<K extends keyof Events>(name: K, listener: Events[K]) {
    const listeners = this.heard.get(name) ?? new Set()

    this.heard.set(name, listeners)
    listeners.add(listener)
  }

  removeListener<K extends keyof Events>(name: K, listener: Events[K]) {
    this.heard.get(name)?.delete(listener)
  }

  removeAllListeners(name: keyof Events) {
    this.heard.delete(name)
  }

  protected emit<K extends keyof Events>(
    name: K,
    ...args: Parameters<Events[K]>
  ) {
    // A copy, since a listener may stop listening as it hears.
    for (const listener of [...(this.heard.get(name) ?? [])]) {
      listener(...args)
    }
  }
}

/**
 * An answer. Its body is kept as it comes until something asks for it: all of it at once, or as
 * a stream, which is given what has come so far and then each piece as it comes.
 * ponytail: the host does not wait for a slow reader, so what a stream has not read is held
 * here. Have the host stop reading the connection if an answer larger than memory is streamed.
 */
export class NativeResponse extends SharedObject<NativeResponseEvents> {
  /** Told of by `NativeRequest`, which hears the host. */
  head = {
    headers: [] as NativeHeadersType,
    redirected: false,
    status: 0,
    url: '',
  }
  /** Stops the request. */
  stop?: () => void

  private held: Bytes[] = []
  private streaming = false
  private over?: { error?: string }
  private readonly waiting: (() => void)[] = []

  get bodyUsed() {
    return false
  }

  get _rawHeaders() {
    return this.head.headers
  }

  get status() {
    return this.head.status
  }

  // The host does not say, and over HTTP/2 a server does not either.
  get statusText() {
    return ''
  }

  get url() {
    return this.head.url
  }

  get redirected() {
    return this.head.redirected
  }

  receive(data: Bytes) {
    if (this.streaming) {
      this.emit('didReceiveResponseData', data)
    } else {
      this.held.push(data)
    }
  }

  finish(error?: string) {
    if (this.over) {
      return
    }

    this.over = { error }

    if (this.streaming) {
      if (error === undefined) {
        this.emit('didComplete')
      } else {
        this.emit('didFailWithError', error)
      }
    }

    for (const waiter of this.waiting) {
      waiter()
    }

    this.emit('readyForJSFinalization')
  }

  /** All of the body, if it is all here. Otherwise nothing, and it comes as events from now. */
  // biome-ignore lint/suspicious/useAwait: a promise, as Expo's native one gives
  async startStreaming(): Promise<Bytes | null> {
    const held = this.take()

    this.streaming = true

    if (this.over) {
      if (this.over.error !== undefined) {
        throw new Error(this.over.error)
      }

      return held
    }

    if (held.byteLength > 0) {
      this.emit('didReceiveResponseData', held)
    }

    return null
  }

  cancelStreaming(_reason: string) {
    this.stop?.()
  }

  async arrayBuffer() {
    return (await this.whole()).buffer
  }

  async text() {
    return new TextDecoder().decode(await this.whole())
  }

  /** All of the body, once it has all come. */
  private async whole() {
    if (!this.over) {
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve)
      })
    }

    if (this.over?.error !== undefined) {
      // Expo's class, which is made of this one, keeps what a request was stopped with, and
      // the web has whoever is reading fail with that.
      throw (
        (this as { abortReason?: unknown }).abortReason ??
        new Error(this.over.error)
      )
    }

    return this.take()
  }

  private take() {
    const all = new Uint8Array(
      this.held.reduce((size, piece) => size + piece.byteLength, 0)
    )
    let at = 0

    for (const piece of this.held) {
      all.set(piece, at)
      at += piece.byteLength
    }

    this.held = []

    return all
  }
}

/** A request, which fills in the answer it was made with. */
export class NativeRequest extends SharedObject {
  private requestId?: number
  private end?: (error: string) => void

  private readonly response: NativeResponse

  // Expo's fetch gives the answer as Expo declares one, which is the class above.
  constructor(response: Declared) {
    super()
    this.response = response as unknown as NativeResponse
    this.response.stop = () => this.cancel()
  }

  start(url: string, init: NativeRequestInit, body: RequestBody | null) {
    const { response } = this
    // One that is sent twice goes once, as a list.
    const headers: Record<string, string> = {}

    for (const [name, value] of init.headers ?? []) {
      headers[name] = name in headers ? `${headers[name]}, ${value}` : value
    }

    return new Promise<NativeResponse>((resolve, reject) => {
      const mine =
        <A extends [number, ...unknown[]]>(heard: (...args: A) => void) =>
        (args: A) => {
          if (args[0] === this.requestId) {
            heard(...args)
          }
        }
      const listening = [
        networking.addListener(
          'didReceiveNetworkResponse',
          mine((_id, status, answered, answeredFrom) => {
            const from = answeredFrom ?? url

            response.head = {
              headers: Object.entries(answered ?? {}),
              redirected: plain(from) !== plain(url),
              status,
              url: from,
            }
            resolve(response)
          })
        ),
        // In pieces, each as base64: what the host gives a request that asks for a stream.
        networking.addListener(
          'didReceiveNetworkIncrementalData',
          mine((_id, data, _loaded, _total) =>
            response.receive(Uint8Array.fromBase64(data))
          )
        ),
        networking.addListener(
          'didCompleteNetworkResponse',
          mine((_id, error, _late) => this.end?.(error))
        ),
      ]

      this.end = (error) => {
        this.end = undefined

        for (const listener of listening) {
          listener.remove()
        }

        // Unheard if the answer has begun: then it is the body that fails.
        reject(new Error(error))
        response.finish(error || undefined)
      }

      // ponytail: redirects are always followed and no cookies are kept, whatever
      // `redirect` and `credentials` ask for. Both are the host's client's to do.
      networking.sendRequest(
        init.method ?? 'GET',
        undefined,
        url,
        headers,
        body,
        'stream',
        true,
        0,
        (requestId) => {
          this.requestId = requestId
        },
        init.credentials !== 'omit'
      )
    })
  }

  cancel() {
    if (this.requestId !== undefined && this.end) {
      networking.abortRequest(this.requestId)
      this.end('The operation was aborted.')
    }
  }
}

/** A URL as it is compared: without what follows `#`, which is never sent. */
function plain(url: string) {
  try {
    const parsed = new URL(url)

    parsed.hash = ''

    return parsed.href
  } catch {
    return url
  }
}

export const ExpoFetchModule = {
  NativeRequest,
  NativeResponse,
  /** Keeps bytes in the host for a blob, and gives the name they have there. */
  // biome-ignore lint/suspicious/useAwait: a promise, as Expo's native one gives
  async unstable_createBlobData(data: Uint8Array) {
    return host.call<string>('blobKeep', data.toBase64())
  },
}

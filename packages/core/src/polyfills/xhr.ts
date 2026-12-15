// XMLHttpRequest, which is what whatwg-fetch makes its requests with. The request itself is
// made by the host.
// ponytail: it has the handlers whatwg-fetch sets (`onload`, `onerror`, `onabort` and
// `onreadystatechange`) and no events, timeout or progress. Add them when something needs them.
// ponytail: an answer comes whole, as text or as base64. Hand it over as an ArrayBuffer when a
// large binary answer shows up in a profile.

import { File } from '../file'
import { call, globals, on } from '../host'
import { Blob, bytesOf, content, textOf } from './blob'
import { entriesOf, FormData } from './form-data'

type Answer =
  | {
      id: number
      error: string
    }
  | {
      id: number
      error?: undefined
      url: string
      status: number
      statusText: string
      headers: [string, string][]
      body:
        | {
            text: string
          }
        | {
            base64: string
          }
    }

const held = (body: string | Uint8Array) =>
  typeof body === 'string'
    ? {
        text: body,
      }
    : {
        base64: body.toBase64(),
      }

/** A body as the host takes it. A file goes as its path, and the host reads it from disk. */
function wire(body: unknown): object | undefined {
  if (body === undefined || body === null) {
    return
  }
  if (body instanceof File) {
    return {
      file: body.path,
    }
  }
  if (body instanceof Blob) {
    return held(body[content]())
  }
  if (body instanceof FormData) {
    return {
      form: entriesOf(body).map(([name, value, filename]) => [
        name,
        typeof value === 'string'
          ? held(value)
          : {
              ...wire(value),
              name: filename,
              // The host works out a file's own.
              type: value instanceof File ? undefined : value.type,
            },
      ]),
    }
  }
  if (body instanceof ArrayBuffer) {
    return held(new Uint8Array(body))
  }
  if (ArrayBuffer.isView(body)) {
    return held(new Uint8Array(body.buffer, body.byteOffset, body.byteLength))
  }

  return held(String(body))
}

const pending = new Map<number, (answer: Answer) => void>()
let nextId = 1

on('fetch', (answer: Answer) => {
  const settle = pending.get(answer.id)

  pending.delete(answer.id)
  settle?.(answer)
})

class XMLHttpRequest {
  readyState = 0
  status = 0
  statusText = ''
  responseURL = ''
  responseType = ''
  withCredentials = false
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  ontimeout: (() => void) | null = null
  onreadystatechange: (() => void) | null = null
  #id = 0
  #method = 'GET'
  #url = ''
  readonly #headers: [string, string][] = []
  #answered: [string, string][] = []
  #body: string | Uint8Array | null = null

  open(method: string, url: string) {
    this.#method = method
    this.#url = String(url)
    this.readyState = 1
  }

  setRequestHeader(name: string, value: string) {
    this.#headers.push([name, String(value)])
  }

  getResponseHeader(name: string) {
    const values = this.#answered
      .filter(([key]) => key.toLowerCase() === name.toLowerCase())
      .map(([, value]) => value)

    return values.length > 0 ? values.join(', ') : null
  }

  getAllResponseHeaders() {
    return this.#answered
      .map(([name, value]) => `${name}: ${value}\r\n`)
      .join('')
  }

  get responseText() {
    return this.#body === null ? '' : textOf(this.#body)
  }

  get response() {
    const body = this.#body

    if (body === null) {
      return null
    }
    if (this.responseType === 'blob') {
      return new Blob([body], {
        type: this.getResponseHeader('content-type') ?? '',
      })
    }
    if (this.responseType === 'arraybuffer') {
      return bytesOf(body).slice().buffer
    }
    if (this.responseType === 'json') {
      return JSON.parse(textOf(body))
    }

    return textOf(body)
  }

  #done() {
    this.readyState = 4
    this.onreadystatechange?.()
  }

  send(body?: unknown) {
    this.#id = nextId
    nextId += 1

    pending.set(this.#id, (answer) => {
      if (answer.error !== undefined) {
        // XMLHttpRequest has nowhere to say why a request failed, so it is said here.
        console.warn(`${this.#method} ${this.#url} failed: ${answer.error}`)
        this.#done()
        this.onerror?.()

        return
      }

      this.status = answer.status
      this.statusText = answer.statusText
      this.responseURL = answer.url
      this.#answered = answer.headers
      this.#body =
        'text' in answer.body
          ? answer.body.text
          : Uint8Array.fromBase64(answer.body.base64)
      this.#done()
      this.onload?.()
    })

    call('fetch', {
      id: this.#id,
      method: this.#method,
      url: this.#url,
      headers: this.#headers,
      body: wire(body),
    })
  }

  /** Stops the request in the host too: the connection is dropped. */
  abort() {
    if (!pending.delete(this.#id)) {
      return
    }

    call('abort', this.#id)
    this.#done()
    this.onabort?.()
  }
}

globals.XMLHttpRequest ??= XMLHttpRequest

// URL and URLSearchParams. Parsing is done by the host, so it follows the WHATWG URL standard.

import { call, globals } from '../host'

interface Parts {
  hash: string
  host: string
  hostname: string
  href: string
  origin: string
  password: string
  pathname: string
  port: string
  protocol: string
  search: string
  username: string
}

const encode = (value: string) =>
  encodeURIComponent(value).replace(/%20/gu, '+')
const decode = (value: string) => decodeURIComponent(value.replace(/\+/gu, ' '))

const LEADING_QUESTION_MARK = /^\?/u

/** The order `URLSearchParams.sort()` uses: by UTF-16 code unit, not by locale. */
function byCodeUnit(a: string, b: string) {
  if (a < b) {
    return -1
  }

  return a > b ? 1 : 0
}

class URLSearchParams {
  #pairs: [string, string][] = []
  readonly #onChange?: (search: string) => void

  constructor(
    init?: string | Record<string, string> | Iterable<[string, string]>,
    onChange?: (search: string) => void
  ) {
    this.#onChange = onChange

    if (typeof init === 'string') {
      for (const pair of init.replace(LEADING_QUESTION_MARK, '').split('&')) {
        if (!pair) {
          continue
        }

        const index = pair.indexOf('=')

        this.#pairs.push(
          index < 0
            ? [decode(pair), '']
            : [decode(pair.slice(0, index)), decode(pair.slice(index + 1))]
        )
      }
    } else if (init) {
      const entries = Symbol.iterator in init ? init : Object.entries(init)

      for (const [key, value] of entries as Iterable<[string, string]>) {
        this.#pairs.push([String(key), String(value)])
      }
    }
  }

  #changed() {
    this.#onChange?.(this.toString())
  }

  get size() {
    return this.#pairs.length
  }

  append(key: string, value: string) {
    this.#pairs.push([String(key), String(value)])
    this.#changed()
  }

  delete(key: string) {
    this.#pairs = this.#pairs.filter(([name]) => name !== key)
    this.#changed()
  }

  get(key: string) {
    return this.#pairs.find(([name]) => name === key)?.[1] ?? null
  }

  getAll(key: string) {
    return this.#pairs
      .filter(([name]) => name === key)
      .map(([, value]) => value)
  }

  has(key: string) {
    return this.#pairs.some(([name]) => name === key)
  }

  set(key: string, value: string) {
    const index = this.#pairs.findIndex(([name]) => name === key)

    if (index < 0) {
      this.#pairs.push([key, String(value)])
    } else {
      this.#pairs[index][1] = String(value)
      this.#pairs = this.#pairs.filter(
        ([name], i) => name !== key || i === index
      )
    }

    this.#changed()
  }

  sort() {
    this.#pairs.sort(([a], [b]) => byCodeUnit(a, b))
    this.#changed()
  }

  forEach(
    callback: (value: string, key: string, parent: URLSearchParams) => void
  ) {
    for (const [key, value] of this.#pairs) {
      callback(value, key, this)
    }
  }

  keys() {
    return this.#pairs.map(([key]) => key)[Symbol.iterator]()
  }

  values() {
    return this.#pairs.map(([, value]) => value)[Symbol.iterator]()
  }

  entries() {
    return this.#pairs
      .map((pair) => [...pair] as [string, string])
      [Symbol.iterator]()
  }

  [Symbol.iterator]() {
    return this.entries()
  }

  toString() {
    return this.#pairs
      .map(([key, value]) => `${encode(key)}=${encode(value)}`)
      .join('&')
  }
}

function parse(input: string, base?: string): Parts {
  const parts = call<Parts | null>('url', {
    input: String(input),
    base: base === undefined ? undefined : String(base),
  })

  if (!parts) {
    throw new TypeError(`Invalid URL: ${input}`)
  }

  return parts
}

class URL {
  #parts: Parts
  #searchParams?: URLSearchParams

  constructor(input: string | URL, base?: string | URL) {
    this.#parts = parse(
      String(input),
      base === undefined ? undefined : String(base)
    )
  }

  static canParse(input: string, base?: string) {
    return (
      call<Parts | null>('url', {
        input: String(input),
        base,
      }) !== null
    )
  }

  // Changing one part re-parses the whole URL, so the result is always normalised by the host.
  #set(change: Partial<Parts>) {
    const p = {
      ...this.#parts,
      ...change,
    }
    const auth = p.username
      ? `${p.username}${p.password ? `:${p.password}` : ''}@`
      : ''
    const host =
      change.hostname !== undefined || change.port !== undefined
        ? `${p.hostname}${p.port ? `:${p.port}` : ''}`
        : p.host

    this.#parts = parse(
      `${p.protocol}//${auth}${host}${p.pathname}${p.search}${p.hash}`
    )
  }

  get href() {
    return this.#parts.href
  }
  set href(value: string) {
    this.#parts = parse(value)
  }
  get origin() {
    return this.#parts.origin
  }
  get protocol() {
    return this.#parts.protocol
  }
  set protocol(value: string) {
    this.#set({
      protocol: value.endsWith(':') ? value : `${value}:`,
    })
  }
  get username() {
    return this.#parts.username
  }
  set username(value: string) {
    this.#set({
      username: value,
    })
  }
  get password() {
    return this.#parts.password
  }
  set password(value: string) {
    this.#set({
      password: value,
    })
  }
  get host() {
    return this.#parts.host
  }
  set host(value: string) {
    this.#set({
      host: value,
    })
  }
  get hostname() {
    return this.#parts.hostname
  }
  set hostname(value: string) {
    this.#set({
      hostname: value,
    })
  }
  get port() {
    return this.#parts.port
  }
  set port(value: string) {
    this.#set({
      port: String(value),
    })
  }
  get pathname() {
    return this.#parts.pathname
  }
  set pathname(value: string) {
    this.#set({
      pathname: value.startsWith('/') ? value : `/${value}`,
    })
  }
  get search() {
    return this.#parts.search
  }
  set search(value: string) {
    this.#set({
      search: value && !value.startsWith('?') ? `?${value}` : value,
    })
    this.#searchParams = undefined
  }
  get hash() {
    return this.#parts.hash
  }
  set hash(value: string) {
    this.#set({
      hash: value && !value.startsWith('#') ? `#${value}` : value,
    })
  }
  get searchParams() {
    this.#searchParams ??= new URLSearchParams(this.#parts.search, (search) =>
      this.#set({
        search: search ? `?${search}` : '',
      })
    )

    return this.#searchParams
  }

  toString() {
    return this.href
  }

  toJSON() {
    return this.href
  }
}

globals.URL ??= URL
globals.URLSearchParams ??= URLSearchParams

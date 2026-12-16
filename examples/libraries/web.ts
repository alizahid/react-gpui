// biome-ignore-all lint/suspicious/useAwait: a check is a promise
// biome-ignore-all lint/style/useUnicodeRegex: plain patterns
// biome-ignore-all lint/suspicious/noBitwiseOperators: flips a bit
// biome-ignore-all lint/complexity/noCommaOperator: indirect eval
// The web APIs no other example covers, and the language itself.

import { File as DiskFile } from '@react-gpui/networking'
import type { Checks } from './harness'
import { expect, SERVER, sleep } from './harness'

const utf8 = (text: string) => new TextEncoder().encode(text)
const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
// `redirect` and `credentials` work, and the globals' `RequestInit` has neither.
type Init = RequestInit & {
  credentials?: 'omit' | 'include'
  redirect?: 'follow' | 'manual' | 'error'
}
const get = (path: string, init?: Init) => fetch(SERVER + path, init)

/** The name of what a promise refused with. */
async function refusal(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    return (error as Error).name
  }
  throw new Error('did not reject')
}

export const cryptoChecks: Checks = {
  'subtle: SHA-256 known answer': async () => {
    const digest = hex(await crypto.subtle.digest('SHA-256', utf8('abc')))
    expect(digest.startsWith('ba7816bf8f01cfea'), digest)
    return digest.slice(0, 16)
  },
  'subtle: HMAC sign/verify, JWK': async () => {
    const algorithm = { name: 'HMAC', hash: 'SHA-256' }
    const key = (await crypto.subtle.generateKey(algorithm, true, [
      'sign',
      'verify',
    ])) as CryptoKey
    const signature = await crypto.subtle.sign('HMAC', key, utf8('hi'))
    const jwk = await crypto.subtle.exportKey('jwk', key)
    const again = await crypto.subtle.importKey('jwk', jwk, algorithm, false, [
      'verify',
    ])
    const ok = await crypto.subtle.verify('HMAC', again, signature, utf8('hi'))
    expect(ok, 'did not verify')
    return 'verified after JWK round trip'
  },
  'subtle: PBKDF2 + AES-GCM': async () => {
    const material = await crypto.subtle.importKey(
      'raw',
      utf8('pass'),
      'PBKDF2',
      false,
      ['deriveKey']
    )
    const key = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: utf8('salt'),
        iterations: 100_000,
      },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    )
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      utf8('secret ☕')
    )
    const open = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      sealed
    )
    expect(new TextDecoder().decode(open) === 'secret ☕', 'differs')
    new Uint8Array(sealed)[0] ^= 1
    const name = await refusal(
      crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, sealed)
    )
    return `round trip; tampered rejects with ${name}`
  },
  'subtle: ECDSA, Ed25519, RSA-PSS': async () => {
    const done: string[] = []
    for (const [make, use] of [
      [
        { name: 'ECDSA', namedCurve: 'P-256' },
        { name: 'ECDSA', hash: 'SHA-256' },
      ],
      [{ name: 'Ed25519' }, { name: 'Ed25519' }],
      [
        {
          name: 'RSA-PSS',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
        { name: 'RSA-PSS', saltLength: 32 },
      ],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: to say which broke
      const pair = (await crypto.subtle.generateKey(
        make as AlgorithmIdentifier,
        true,
        ['sign', 'verify']
      )) as CryptoKeyPair
      const signature = await crypto.subtle.sign(
        use,
        pair.privateKey,
        utf8('x')
      )
      expect(
        await crypto.subtle.verify(use, pair.publicKey, signature, utf8('x')),
        `${make.name} did not verify`
      )
      done.push(make.name)
    }
    return done.join(', ')
  },
  'subtle: ECDH agrees': async () => {
    const make = () =>
      crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, [
        'deriveBits',
      ]) as Promise<CryptoKeyPair>
    const [a, b] = await Promise.all([make(), make()])
    const bits = (own: CryptoKeyPair, other: CryptoKeyPair) =>
      crypto.subtle.deriveBits(
        { name: 'ECDH', public: other.publicKey },
        own.privateKey,
        256
      )
    expect(hex(await bits(a, b)) === hex(await bits(b, a)), 'differ')
    return 'same 256 bits'
  },
}

export const fetchChecks: Checks = {
  'fetch: JSON, status, headers, 404': async () => {
    const ok = await get('/json')
    const missing = await get('/status?code=404')
    expect((await ok.json()).hello === 'world', 'bad body')
    expect(ok.headers.get('content-type')?.includes('json'), 'no type')
    expect(missing.status === 404 && !missing.ok, `${missing.status}`)
    return '200 and 404'
  },
  'fetch: Request object, clone, HEAD': async () => {
    const response = await fetch(
      new Request(`${SERVER}/echo`, {
        method: 'PUT',
        headers: { 'x-test': 'yes' },
        body: 'hello',
      })
    )
    const copy = response.clone()
    const [a, b] = [await response.json(), await copy.json()]
    expect(a.method === 'PUT' && a.text === 'hello', JSON.stringify(a))
    expect(a.headers['x-test'] === 'yes' && b.text === 'hello', 'lost')
    const head = await get('/json', { method: 'HEAD' })
    expect((await head.text()) === '', 'HEAD had a body')
    return 'ok'
  },
  'fetch: abort before and during': async () => {
    const early = new AbortController()
    early.abort()
    const before = await refusal(get('/json', { signal: early.signal }))
    const late = new AbortController()
    setTimeout(() => late.abort(), 100)
    const during = await refusal(get('/slow?ms=3000', { signal: late.signal }))
    expect(before === 'AbortError' && during === 'AbortError', during)
    return 'AbortError both times'
  },
  'fetch: AbortSignal.timeout / any': async () => {
    const started = performance.now()
    const timeout = await refusal(
      get('/slow?ms=3000', { signal: AbortSignal.timeout(150) })
    )
    const any = await refusal(
      get('/slow?ms=3000', {
        signal: AbortSignal.any([
          new AbortController().signal,
          AbortSignal.timeout(150),
        ]),
      })
    )
    expect(timeout === 'TimeoutError', timeout)
    return `${timeout}, any: ${any}, ${Math.round(performance.now() - started)}ms`
  },
  'fetch: redirect follow/manual/error': async () => {
    const followed = await get('/redirect')
    expect(
      (followed as Response & { redirected: boolean }).redirected &&
        followed.url.endsWith('/json'),
      followed.url
    )
    const manual = await get('/redirect', { redirect: 'manual' })
    expect(manual.status === 302, `manual gave ${manual.status}`)
    const error = await refusal(get('/redirect', { redirect: 'error' }))
    return `followed, 302, ${error}`
  },
  'fetch: cookies include/omit': async () => {
    await get('/cookie/set')
    const kept = await (await get('/cookie/read')).text()
    const omitted = await (
      await get('/cookie/read', { credentials: 'omit' })
    ).text()
    expect(kept === 'session=abc', `sent ${JSON.stringify(kept)}`)
    expect(omitted === '', `omit sent ${omitted}`)
    return 'kept in the host, omitted when asked'
  },
  'fetch: FormData with Blob, File, disk file': async () => {
    const form = new FormData()
    form.append('name', 'naïve ☕')
    form.append(
      'blob',
      new Blob(['in a blob'], { type: 'text/plain' }),
      'b.txt'
    )
    form.append(
      'file',
      new File(['in a file'], 'f.txt', { type: 'text/plain' })
    )
    form.append('disk', new DiskFile('app.json'))
    const got: [string, string][] = await (
      await get('/form', { method: 'POST', body: form })
    ).json()
    const all = got.map(([, value]) => value).join('|')
    expect(got.length === 4, all)
    expect(all.includes('naïve ☕') && all.includes('b.txt'), all)
    expect(all.includes('in a file') && all.includes('identifier'), all)
    return `${got.length} parts arrived`
  },
  'fetch: URLSearchParams and binary bodies': async () => {
    const post = async (body: RequestInit['body']) =>
      (await get('/echo', { method: 'POST', body })).json()
    const params = await post(new URLSearchParams({ a: '1 2' }))
    expect(params.text === 'a=1+2', params.text)
    expect(params.headers['content-type'].includes('urlencoded'), 'type')
    const view = await post(new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4))
    expect(view.size === 3 && view.sum === 6, `view: ${view.size}/${view.sum}`)
    const buffer = await post(new Uint8Array([1, 255]).buffer)
    expect(buffer.sum === 256, `buffer: ${buffer.sum}`)
    return 'all three'
  },
  'fetch: large body up and down': async () => {
    let started = performance.now()
    const up = await (
      await get('/echo', {
        method: 'POST',
        body: new Uint8Array(5_000_000).fill(1),
      })
    ).json()
    const sent = Math.round(performance.now() - started)
    expect(up.sum === 5_000_000, `server summed ${up.sum}`)
    started = performance.now()
    const down = new Uint8Array(
      await (await get('/big?bytes=20000000')).arrayBuffer()
    )
    const got = Math.round(performance.now() - started)
    expect(down.length === 20_000_000 && down.at(-1) === 7, `${down.length}`)
    return `5MB up ${sent}ms, 20MB down ${got}ms`
  },
  'fetch: streamed response body': async () => {
    const reader = (await get('/stream')).body?.getReader()
    expect(reader, 'no body stream')
    const decoder = new TextDecoder()
    const times: number[] = []
    let all = ''
    while (true) {
      // biome-ignore lint/performance/noAwaitInLoops: a stream is read in order
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      times.push(performance.now())
      all += decoder.decode(value, { stream: true })
    }
    const spread = Math.round((times.at(-1) ?? 0) - times[0])
    expect(all === 'one two three four', all)
    expect(times.length > 1 && spread > 200, `${times.length} in ${spread}ms`)
    return `${times.length} chunks over ${spread}ms`
  },
  'fetch: pipeThrough TextDecoderStream': async () => {
    const stream = (await get('/stream')).body?.pipeThrough(
      new TextDecoderStream() as never
    ) as ReadableStream<string> | undefined
    const reader = stream?.getReader()
    expect(reader, 'no stream')
    let all = ''
    while (true) {
      // biome-ignore lint/performance/noAwaitInLoops: a stream is read in order
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      all += value
    }
    expect(all === 'one two three four', all)
    return 'decoded'
  },
  'fetch: ReadableStream request body': async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(utf8('streamed '))
        controller.enqueue(utf8('upload'))
        controller.close()
      },
    })
    const got = await (
      await get('/echo', { method: 'POST', body: body as never })
    ).json()
    expect(got.text === 'streamed upload', got.text)
    return 'sent (read whole first, by design)'
  },
  'fetch: gzip': async () => {
    const body = await (await get('/gzip')).text()
    expect(body === 'squeezed '.repeat(100), body.slice(0, 30))
    return 'decompressed'
  },
  'fetch: response.blob() then blob.text()': async () => {
    const blob = await (await get('/json')).blob()
    expect(blob.size > 0, 'empty')
    const text = await (
      blob as unknown as { text: () => Promise<string> }
    ).text()
    expect(text.includes('world'), text)
    return 'read'
  },
  'fetch: blob.arrayBuffer()': async () => {
    const blob = new Blob(['abc'])
    const buffer = await (
      blob as unknown as { arrayBuffer: () => Promise<ArrayBuffer> }
    ).arrayBuffer()
    expect(buffer.byteLength === 3, `${buffer.byteLength}`)
    return 'read'
  },
  'fetch: multipart response.formData()': async () => {
    const form = await (await get('/multipart')).formData()
    const value = (form as unknown as { get: (k: string) => unknown }).get('a')
    expect(value === '1', `get('a') is ${JSON.stringify(value)}`)
    return 'parsed'
  },
  'fetch: nothing listening': async () => {
    const name = await refusal(fetch('http://127.0.0.1:1'))
    return `rejects with ${name}`
  },
}

export const sseChecks: Checks = {
  'EventSource: events, reconnect, custom headers': () =>
    new Promise<string>((resolve, reject) => {
      const source = new EventSource(`${SERVER}/sse`, {
        fetch: (url, init) =>
          fetch(url, {
            ...(init as RequestInit),
            headers: { ...init.headers, Authorization: 'token' },
          }) as never,
      })
      const got: string[] = []
      source.onmessage = (event) => got.push(String(event.data))
      source.addEventListener('custom', (event) => got.push(String(event.data)))
      source.addEventListener('resumed', (event) => {
        source.close()
        const all = [...got, event.data].join('|')
        if (all === 'token|line one\nline two|☕|after 3') {
          resolve('named event, multi-line, Last-Event-ID on reconnect')
        } else {
          reject(new Error(JSON.stringify(all)))
        }
      })
      sleep(5000).then(() => {
        source.close()
        reject(new Error(`got ${JSON.stringify(got)}`))
      })
    }),
}

export const webChecks: Checks = {
  'URL and URLSearchParams': async () => {
    const url = new URL('../c?x=1&x=2#h', 'https://u:p@exämple.com:8443/a/b/')
    expect(url.href.includes('xn--exmple-cua.com:8443/a/c?x=1'), url.href)
    expect(url.searchParams.getAll('x').join() === '1,2', 'params')
    url.searchParams.set('y', 'a b&c')
    expect(url.search.endsWith('y=a+b%26c'), url.search)
    expect(!URL.canParse('nope'), 'canParse')
    return url.host
  },
  'structuredClone: Map, Set, Date, cycle, bytes': async () => {
    const source: Record<string, unknown> = {
      map: new Map([[1, { a: 1 }]]),
      set: new Set([2n]),
      date: new Date(0),
      re: /a/gi,
      bytes: new Uint8Array([1, 2]),
    }
    source.self = source
    const copy = structuredClone(source) as typeof source
    expect(copy !== source && copy.self === copy, 'cycle lost')
    expect((copy.map as Map<number, { a: number }>).get(1)?.a === 1, 'map')
    expect((copy.set as Set<bigint>).has(2n), 'set')
    expect((copy.date as Date).getTime() === 0, 'date')
    expect((copy.re as RegExp).flags === 'gi', 'regexp')
    expect(
      copy.bytes instanceof Uint8Array && copy.bytes[1] === 2,
      `bytes became ${Object.prototype.toString.call(copy.bytes)}`
    )
    return 'all kept'
  },
  'structuredClone: refuses a function': async () => {
    try {
      structuredClone({ f: () => 1 })
    } catch (error) {
      const { name } = error as Error
      expect(name === 'DataCloneError', `threw ${name}, web: DataCloneError`)
      return name
    }
    throw new Error('did not throw')
  },
  'TextDecoder: streaming, fatal, BOM': async () => {
    const decoder = new TextDecoder()
    const bytes = utf8('a☕b')
    const split =
      decoder.decode(bytes.subarray(0, 2), { stream: true }) +
      decoder.decode(bytes.subarray(2))
    expect(split === 'a☕b', JSON.stringify(split))
    expect(
      new TextDecoder().decode(new Uint8Array([0xef, 0xbb, 0xbf, 65])) === 'A',
      'BOM kept'
    )
    let threw = false
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xff]))
    } catch {
      threw = true
    }
    expect(threw, 'fatal did not throw')
    return 'ok'
  },
  'TextDecoder: utf-16le, latin1': async () => {
    const wide = new TextDecoder('utf-16le').decode(new Uint8Array([65, 0]))
    const latin = new TextDecoder('latin1').decode(new Uint8Array([0xe9]))
    expect(wide === 'A' && latin === 'é', `${wide} ${latin}`)
    return 'ok'
  },
  'microtasks still run after a timer throws': async () => {
    const started = performance.now()
    let ran = 0
    setTimeout(() => {
      queueMicrotask(() => {
        ran = performance.now() - started
      })
      throw new Error('[expected] thrown from a timer')
    }, 0)
    await sleep(600)
    expect(ran > 0 && ran < 300, `microtask ran after ${Math.round(ran)}ms`)
    return `after ${Math.round(ran)}ms`
  },
}

/** Compiles a snippet, so that syntax Hermes lacks fails one check and not the whole bundle. */
const compiles = (code: string) => {
  // biome-ignore lint/security/noGlobalEval: probing what the engine can compile
  ;(0, eval)(code)
}

const syntax = (code: string) => async () => {
  compiles(code)
  return 'compiles'
}

export const languageChecks: Checks = {
  'syntax: class fields, #private, ?.': syntax(
    '(class { #a = 1; static b = 2; get a() { return this?.#a ?? 0 } })'
  ),
  'syntax: async arrow': syntax('(async () => await 1)'),
  // Written out, not run from a string: it is the build that makes it something Hermes takes.
  'syntax: async generator': async () => {
    async function* count() {
      yield await Promise.resolve(1)
      yield* [2, 3]
    }
    const seen: number[] = []

    for await (const n of count()) {
      seen.push(n)
    }

    if (seen.join() !== '1,2,3') {
      throw new Error(`got ${seen}`)
    }

    return seen.join()
  },
  'syntax: for await': syntax(
    '(async function () { for await (const x of []) {} })'
  ),
  'syntax: regex named groups, lookbehind': syntax('/(?<y>a)(?<=a)/u'),
  'builtins: ES2023/2024': async () => {
    const has: Record<string, unknown> = {
      'Array.toSorted': Array.prototype.toSorted,
      'Array.findLast': Array.prototype.findLast,
      'Object.groupBy': (Object as never as Record<string, unknown>).groupBy,
      'Promise.withResolvers': (Promise as never as Record<string, unknown>)
        .withResolvers,
      'Promise.any': Promise.any,
      WeakRef: typeof WeakRef === 'function',
      'Set.union': (Set.prototype as never as Record<string, unknown>).union,
      'Iterator.map': (
        Object.getPrototypeOf(
          Object.getPrototypeOf([][Symbol.iterator]())
        ) as Record<string, unknown>
      ).map,
    }
    const missing = Object.keys(has).filter((name) => !has[name])
    expect(missing.length === 0, `missing ${missing.join(', ')}`)
    return 'all here'
  },
}

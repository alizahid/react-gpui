// The package's self-check: `bun run test`. It runs in Bun, so it covers the logic, not the host.

import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'bun'
import schema from './app.schema.json' with { type: 'json' }
import { info, plist, slugOf, wrong } from './bin/app'
import { linearColorStop, linearGradient } from './src/background'
import {
  insets,
  place,
  range,
  reveal,
  stuck,
  viewable,
} from './src/list-layout'
import type { Runtime } from './src/style'
import { normalizeMotion, normalizeStyle, StyleSheet } from './src/style'
import { currentTheme, setSystemTheme, setTheme, subscribe } from './src/theme'

// Conditions nest, and rules come out narrowest breakpoint first.
const rules = normalizeStyle({
  borderColor: {
    default: '#fff',
    ':hover': '#000',
    md: {
      default: '#f00',
      ':hover': '#0f0',
    },
    '@media (min-width: 900px)': '#00f',
  },
})

assert.deepEqual(
  rules.map((rule) => [rule.s, rule.w, rule.d.border_color]),
  [
    [undefined, undefined, '#fff'],
    ['hover', undefined, '#000'],
    [undefined, 768, '#f00'],
    ['hover', 768, '#0f0'],
    [undefined, 900, '#00f'],
  ]
)

const all = (value: unknown) => ({
  top: value,
  right: value,
  bottom: value,
  left: value,
})
const gradient = linearGradient(
  90,
  linearColorStop('#f00', 0),
  linearColorStop('#00f', 1)
)

// A style goes to the host as GPUI reads one: each key in the field of GPUI's it sets, a number
// as pixels where it is a length, and the names of an enum's as GPUI spells them.
assert.deepEqual(
  normalizeStyle({
    background: {
      default: gradient,
    },
    borderRadius: 6,
    boxShadow: [
      {
        blurRadius: 4,
        color: '#000',
        inset: true,
        offset: {
          x: 2,
          y: 2,
        },
        spreadRadius: 0,
      },
    ],
    cursor: 'pointing-hand',
    flex: 1,
    flexDirection: 'row-reverse',
    fontFeatureSettings: ['tnum', ['ss01', 2]],
    fontSize: 14,
    gridColumns: 3,
    gridColumn: {
      end: {
        span: 2,
      },
      start: 'auto',
    },
    gridRows: {
      minSize: 'min-content',
      repeat: 2,
    },
    padding: {
      default: 8,
      md: '1rem',
    },
    paddingTop: 0,
    paddingX: 4,
    textOverflow: {
      truncateMiddle: '…',
    },
    underline: {
      thickness: 1,
      wavy: false,
    },
    width: '50%',
  }),
  [
    {
      s: undefined,
      w: undefined,
      d: {
        background: gradient,
        box_shadow: [
          {
            blur_radius: 4,
            color: '#000',
            inset: true,
            offset: {
              x: 2,
              y: 2,
            },
            spread_radius: 0,
          },
        ],
        corner_radii: {
          bottom_left: '6px',
          bottom_right: '6px',
          top_left: '6px',
          top_right: '6px',
        },
        flex_basis: '0%',
        flex_direction: 'RowReverse',
        flex_grow: 1,
        flex_shrink: 1,
        grid_cols: {
          min_size: 'Zero',
          repeat: 3,
        },
        grid_location: {
          column: {
            end: {
              Span: 2,
            },
            start: 'Auto',
          },
          // The axis that is not given is left to the grid, as GPUI's own helpers leave it.
          row: {
            end: 'Auto',
            start: 'Auto',
          },
        },
        grid_rows: {
          min_size: 'MinContent',
          repeat: 2,
        },
        mouse_cursor: 'PointingHand',
        // What sets fewer of GPUI's fields goes over what sets more, however they are written.
        padding: {
          bottom: '8px',
          left: '4px',
          right: '4px',
          top: '0px',
        },
        size: {
          width: '50%',
        },
        text: {
          font_features: {
            ss01: 2,
            tnum: 1,
          },
          font_size: '14px',
          text_overflow: {
            TruncateMiddle: '…',
          },
          underline: {
            thickness: 1,
            wavy: false,
          },
        },
      },
    },
    {
      s: undefined,
      w: 768,
      d: {
        padding: all('1rem'),
      },
    },
  ]
)
// In a list, a later style's keys go over an earlier one's, and the rest of those stay.
assert.deepEqual(
  normalizeStyle([
    {
      color: '#111',
      fontSize: 12,
      padding: 8,
    },
    {
      color: '#222',
      paddingTop: 0,
    },
  ])[0].d,
  {
    padding: {
      ...all('8px'),
      top: '0px',
    },
    text: {
      color: '#222',
      font_size: '12px',
    },
  }
)
assert.throws(
  () =>
    normalizeStyle({
      borderColor: {
        ':nope': '#fff',
      },
    } as never),
  /unknown style condition ":nope" on borderColor/u
)

// Bun's own crypto.subtle, kept to do the host's part of ours and to check ours against.
const bun = crypto.subtle

// The polyfills only fill gaps, so take Bun's own away before loading them.
for (const name of [
  'URL',
  'URLSearchParams',
  'Headers',
  'Request',
  'Response',
  'fetch',
  'AbortController',
  'AbortSignal',
  'DOMException',
  'Blob',
  'File',
  'FileReader',
  'FormData',
  'WebSocket',
  'crypto',
]) {
  Reflect.deleteProperty(globalThis, name)
}

// The host, for the requests below: it keeps what it is sent, holds blobs, and knows of one
// file, whose two bytes are not text.
interface Named {
  blobId: string
  offset: number
  size: number
}

interface Sent {
  data: {
    blob?: Named
    formData?: {
      _data?: Named & {
        name: string
      }
      fieldName: string
      headers: Record<string, string>
      name?: string
    }[]
    string?: string
  } | null
  headers: Record<string, string>
  incrementalUpdates: boolean
  method: string
  requestId: number
  responseType: string
}

const sockets: [string, Record<string, unknown>][] = []
const requests: Sent[] = []
const stopped: number[] = []
const kept = new Map<string, Uint8Array | string>()
const held = (data: Named) => {
  const whole = kept.get(data.blobId)
  const bytes = typeof whole === 'string' ? Uint8Array.of(255, 0) : whole

  return (bytes ?? new Uint8Array()).slice(data.offset, data.offset + data.size)
}
const host: Record<string, (payload: never) => unknown> = {
  fetch: (payload: Sent) => requests.push(payload),
  abort: (payload: number) => stopped.push(payload),
  fileInfo: () => ({
    exists: true,
  }),
  random: (payload: number) => new Array(payload).fill(7),
  blobCreate(payload: {
    blobId: string
    parts: {
      data: Named | string
    }[]
  }) {
    kept.set(
      payload.blobId,
      Buffer.concat(
        payload.parts.map((part) =>
          typeof part.data === 'string'
            ? new TextEncoder().encode(part.data)
            : held(part.data)
        )
      )
    )
  },
  blobFile(payload: { blobId: string; path: string }) {
    kept.set(payload.blobId, payload.path)

    return {
      size: 2,
      type: 'image/png',
    }
  },
  blobRead: (payload: { as: string; data: Named }) => ({
    text:
      payload.as === 'url'
        ? `data:;base64,${held(payload.data).toBase64()}`
        : new TextDecoder().decode(held(payload.data)),
  }),
  blobKeep(payload: string) {
    const blobId = `kept-${kept.size}`

    kept.set(blobId, Uint8Array.fromBase64(payload))

    return blobId
  },
  blobRelease: (payload: string) => kept.delete(payload),
  socketConnect: (payload: object) => sockets.push(['connect', payload]),
  socketSend: (payload: object) => sockets.push(['send', payload]),
  socketClose: (payload: object) => sockets.push(['close', payload]),
  socketBlobs: (payload: object) => sockets.push(['blobs', payload]),
}

// The cryptography the host does for crypto.subtle, done here by Bun's: the same operations,
// with bytes as base64 and keys as PKCS #8, SubjectPublicKeyInfo or bare.
type Crypt = Record<string, string> & {
  decrypt?: boolean
  iterations: number
  length: number
  modulusLength: number
  saltLength?: number
  tagLength?: number
}

const un = (text?: string) => Uint8Array.fromBase64(text ?? '')
const to = (bytes: ArrayBuffer) => new Uint8Array(bytes).toBase64()
const curves: Record<string, number> = {
  'P-256': 256,
  'P-384': 384,
  'P-521': 528,
  X25519: 256,
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one branch for each thing the host does
async function crypt(sent: Crypt): Promise<unknown> {
  const { data, hash, key, name, namedCurve, op } = sent
  // A key that others are derived from may not be one that can be taken out.
  const secret = (algorithm: string | object, usages: string[]) =>
    bun.importKey(
      'raw',
      un(key),
      algorithm,
      usages[0] !== 'deriveBits',
      usages as never
    )

  if (op === 'digest') {
    return to(await bun.digest(hash, un(data)))
  }

  if (op === 'hmac') {
    const made = await secret({ hash, name: 'HMAC' }, ['sign', 'verify'])

    return sent.signature
      ? bun.verify('HMAC', made, un(sent.signature), un(data))
      : to(await bun.sign('HMAC', made, un(data)))
  }

  if (op === 'aes' && sent.mode === 'KW') {
    const kek = await secret('AES-KW', ['wrapKey', 'unwrapKey'])
    const carried = { hash: 'SHA-256', name: 'HMAC' }
    const inner = sent.decrypt
      ? await bun.unwrapKey('raw', un(data), kek, 'AES-KW', carried, true, [
          'sign',
        ])
      : await bun.importKey('raw', un(data), carried, true, ['sign'])

    return to(
      sent.decrypt
        ? await bun.exportKey('raw', inner)
        : await bun.wrapKey('raw', inner, kek, 'AES-KW')
    )
  }

  if (op === 'aes') {
    const how = {
      additionalData: un(sent.aad),
      counter: un(sent.iv),
      iv: un(sent.iv),
      length: sent.length,
      name: `AES-${sent.mode}`,
      tagLength: sent.tagLength ?? 128,
    }
    const made = await secret(how.name, ['encrypt', 'decrypt'])

    return to(
      await (sent.decrypt
        ? bun.decrypt(how, made, un(data))
        : bun.encrypt(how, made, un(data)))
    )
  }

  if (op === 'pbkdf2' || op === 'hkdf') {
    const how = {
      hash,
      info: un(sent.info),
      iterations: sent.iterations,
      name: op.toUpperCase(),
      salt: un(sent.salt),
    }

    return to(
      await bun.deriveBits(
        how,
        await secret(how.name, ['deriveBits']),
        sent.length * 8
      )
    )
  }

  if (op === 'generate') {
    const how =
      sent.type === 'RSA'
        ? {
            hash: 'SHA-256',
            modulusLength: sent.modulusLength,
            name: 'RSA-PSS',
            publicExponent: un(sent.publicExponent),
          }
        : {
            name: sent.type === 'EC' ? 'ECDSA' : sent.type,
            namedCurve,
          }
    const made = (await bun.generateKey(
      how,
      true,
      sent.type === 'X25519' ? ['deriveBits'] : ['sign', 'verify']
    )) as CryptoKeyPair

    return {
      pkcs8: to(await bun.exportKey('pkcs8', made.privateKey)),
      spki: to(await bun.exportKey('spki', made.publicKey)),
    }
  }

  if (op === 'public') {
    const how = { name: sent.type }
    const { x } = await bun.exportKey(
      'jwk',
      await bun.importKey('pkcs8', un(key), how, true, [
        sent.type === 'X25519' ? 'deriveBits' : 'sign',
      ])
    )

    return to(
      await bun.exportKey(
        'spki',
        await bun.importKey(
          'jwk',
          { crv: sent.type, kty: 'OKP', x },
          how,
          true,
          sent.type === 'X25519' ? [] : ['verify']
        )
      )
    )
  }

  if (op === 'derive') {
    const how = {
      name: namedCurve === 'X25519' ? 'X25519' : 'ECDH',
      namedCurve,
    }

    return to(
      await bun.deriveBits(
        {
          ...how,
          public: await bun.importKey('spki', un(sent.public), how, true, []),
        },
        await bun.importKey('pkcs8', un(key), how, true, ['deriveBits']),
        curves[namedCurve] ?? 0
      )
    )
  }

  // What is left has a pair of keys: to sign and verify, or to encrypt and decrypt.
  const how = {
    hash,
    label: sent.label ? un(sent.label) : undefined,
    name: op === 'oaep' ? 'RSA-OAEP' : name,
    namedCurve,
    saltLength: sent.saltLength,
  }
  const mine = op === 'sign' || sent.decrypt === true
  const use = {
    oaep: mine ? 'decrypt' : 'encrypt',
    sign: 'sign',
    verify: 'verify',
  }[op as 'sign']
  const made = await bun.importKey(
    mine ? 'pkcs8' : 'spki',
    un(key),
    how,
    true,
    [use as never]
  )

  if (op === 'verify') {
    return bun.verify(how, made, un(sent.signature), un(data))
  }

  return to(await bun[use as 'sign'](how, made, un(data)))
}

const answered = (answer: object) =>
  (
    globalThis as unknown as {
      __dispatch: (kind: string, payload: string) => void
    }
  ).__dispatch('answer', JSON.stringify(answer))

host.subtle = ({ id, ...sent }: Crypt & { id: number }) => {
  crypt(sent as Crypt).then(
    (value) => answered({ id, value }),
    (error) => answered({ error: String(error), id })
  )
}

Object.assign(globalThis, {
  __host(op: string, payload?: string) {
    const answer = host[op]?.(
      (payload === undefined ? undefined : JSON.parse(payload)) as never
    )

    return answer === undefined ? undefined : JSON.stringify(answer)
  },
})

await import('./src/polyfills/crypto')
await import('./src/polyfills/abort')
await import('./src/polyfills/url')
await import('./src/polyfills/fetch')
await import('./src/polyfills/web-socket')

const { File } = await import('./src/file')
// Random bytes fill what is given, whatever its elements. More than the web gives at once is
// refused, and so is an array that is not of integers, each by the web's name for it.
assert.deepEqual([...crypto.getRandomValues(new Uint16Array(2))], [1799, 1799])
assert.throws(() => crypto.getRandomValues(new Uint8Array(65_537)), {
  name: 'QuotaExceededError',
})
assert.throws(() => crypto.getRandomValues(new Float32Array(1)), {
  name: 'TypeMismatchError',
})
assert.equal(crypto.randomUUID(), '07070707-0707-4707-8707-070707070707')

const params = new URLSearchParams('?b=2&a=1&B=3&a=0')

params.sort()
assert.equal(params.toString(), 'B=3&a=1&a=0&b=2')

// A URL is read by the standard: against a base, with a name that is not ASCII, and without
// the port that its scheme has anyway.
const url = new URL('../b?x=1#h', 'https://user:pw@Bücher.de:8080/a/c')

assert.equal(url.href, 'https://user:pw@xn--bcher-kva.de:8080/b?x=1#h')
url.searchParams.append('y', 'a b')
url.port = '443'
assert.equal(url.href, 'https://user:pw@xn--bcher-kva.de/b?x=1&y=a+b#h')
assert.equal(url.origin, 'https://xn--bcher-kva.de')
assert.equal(URL.canParse('nope'), false)
assert.throws(() => new URL('nope'), TypeError)

const response = new Response('héllo', {
  status: 201,
})

assert.equal(response.ok, true)
assert.equal(await response.text(), 'héllo')
await assert.rejects(response.text(), /Already read/u)

// Text is read as bytes, as UTF-8, by way of a blob that the host holds.
assert.deepEqual(
  new Uint8Array(await new Response('hé').arrayBuffer()),
  new TextEncoder().encode('hé')
)

// A blob is its parts, and a slice of one is some of the same bytes.
assert.equal(
  await new Response(new Blob(['héllo ', new Blob(['wörld'])]).slice(1)).text(),
  'éllo wörld'
)

// Requests go out through the host as React Native's native module would get them, and what
// comes back is the events that module sends.
{
  const last = () => requests.at(-1) as Sent
  const tell = (name: string, ...rest: unknown[]) =>
    (
      globalThis as unknown as {
        __dispatch: (kind: string, payload: string) => void
      }
    ).__dispatch('network', JSON.stringify([name, [last().requestId, ...rest]]))
  // fetch is Expo's, which works out what to send before it sends, so the host hears a
  // moment after the call.
  const sent = async () => {
    await new Promise((resolve) => setTimeout(resolve))

    return last()
  }
  const arrive = (...each: (string | Uint8Array)[]) => {
    for (const piece of each) {
      tell(
        'didReceiveNetworkIncrementalData',
        (typeof piece === 'string'
          ? new TextEncoder().encode(piece)
          : piece
        ).toBase64(),
        0,
        -1
      )
    }
  }
  const answerWith = (bytes: Uint8Array, type: string) => {
    tell(
      'didReceiveNetworkResponse',
      200,
      {
        'Content-Type': type,
      },
      'https://example.com/'
    )
    arrive(bytes)
    tell('didCompleteNetworkResponse', '', false)
  }

  const posted = fetch('https://example.com/', {
    method: 'post',
    body: 'héllo',
  })

  assert.equal((await sent()).method, 'POST')
  assert.equal(last().responseType, 'stream')
  assert.deepEqual(last().headers, {
    'Content-Type': 'text/plain;charset=UTF-8',
  })
  assert.deepEqual(last().data, {
    string: 'héllo',
  })
  answerWith(new TextEncoder().encode('{"a":"é"}'), 'application/json')
  assert.equal((await posted).headers.get('content-type'), 'application/json')
  assert.deepEqual(await (await posted).json(), {
    a: 'é',
  })

  // What a Request was made with is what goes, as whatwg-fetch's Request has it.
  fetch(
    new Request('https://example.com/', {
      body: new URLSearchParams({
        a: 'b c',
      }),
      method: 'POST',
    })
  )
  assert.deepEqual((await sent()).data, {
    string: 'a=b+c',
  })
  assert.deepEqual(last().headers, {
    'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
  })

  const binary = fetch('https://example.com/')

  await sent()
  answerWith(Uint8Array.of(255, 0), 'application/octet-stream')
  assert.deepEqual(
    [...new Uint8Array(await (await binary).arrayBuffer())],
    [255, 0]
  )

  // An answer is here once its headers are, and its body is read as it comes: a piece at a
  // time, or as text, where a character that came in two pieces is one.
  {
    const streaming = fetch('https://example.com/')

    await sent()
    tell('didReceiveNetworkResponse', 200, {}, 'https://example.com/other')

    const answer = await streaming
    const reader = answer.body?.getReader()

    assert.equal(answer.redirected, true)
    assert.equal(answer.url, 'https://example.com/other')
    assert.equal(answer.bodyUsed, false)
    arrive('one')
    assert.deepEqual(await reader?.read(), {
      done: false,
      value: new TextEncoder().encode('one'),
    })
    assert.equal(answer.bodyUsed, true)
    arrive('two')
    tell('didCompleteNetworkResponse', '', false)
    assert.equal(new TextDecoder().decode((await reader?.read())?.value), 'two')
    assert.equal((await reader?.read())?.done, true)
    await assert.rejects(answer.text(), /already used/u)

    const spoken = fetch('https://example.com/')

    await sent()
    tell('didReceiveNetworkResponse', 200, {}, 'https://example.com/')
    // What comes before anything reads is kept until something does.
    arrive(Uint8Array.of(0x68, 0xc3))

    const text = (await spoken).body
      ?.pipeThrough(new TextDecoderStream())
      .getReader()
    const first = text?.read()

    arrive(Uint8Array.of(0xa9), 'llo')
    tell('didCompleteNetworkResponse', '', false)

    let heard = ''
    let next = await first

    while (!next?.done) {
      heard += next?.value
      // biome-ignore lint/performance/noAwaitInLoops: a stream is read a piece after a piece
      next = await text?.read()
    }

    assert.equal(heard, 'héllo')
  }

  // A copy is read apart from what it is a copy of, and a blob of an answer is kept by the
  // host.
  {
    const copied = fetch('https://example.com/')

    await sent()
    answerWith(new TextEncoder().encode('twice'), 'text/plain')

    const answer = await copied
    const copy = answer.clone()
    const blob = await copy.blob()

    assert.equal(await answer.text(), 'twice')
    assert.equal(blob.type, 'text/plain')
    assert.equal(blob.size, 5)
    assert.equal(await new Response(blob).text(), 'twice')
  }

  // A body that fails part of the way fails whoever is reading it, and one that is no longer
  // wanted stops the request.
  {
    const broken = fetch('https://example.com/')

    await sent()
    tell('didReceiveNetworkResponse', 200, {}, 'https://example.com/')

    const reader = (await broken).body?.getReader()

    arrive('some')
    await reader?.read()
    tell('didCompleteNetworkResponse', 'connection reset', false)
    await assert.rejects(
      reader?.read() ?? Promise.resolve(),
      /connection reset/u
    )

    const unwanted = fetch('https://example.com/')

    await sent()
    tell('didReceiveNetworkResponse', 200, {}, 'https://example.com/')
    await (await unwanted).body?.cancel()
    assert.equal(stopped.pop(), last().requestId)
  }

  // A file goes as a blob that is only its path, alone or in a form, or as React Native has
  // it, by its `uri`. It is read only when asked for.
  const file = new File('/tmp/photo.png')
  const form = new FormData()

  form.append('title', 'Photo')
  form.append('photo', file)
  form.append('other', {
    name: 'other.png',
    uri: '/tmp/other.png',
  })
  fetch('https://example.com/', {
    method: 'POST',
    body: form,
  })

  const [title, photo, other] = (await sent()).data?.formData ?? []

  assert.deepEqual(last().headers, {})
  assert.deepEqual(title, {
    fieldName: 'title',
    headers: {
      'content-disposition': 'form-data; name="title"',
    },
    string: 'Photo',
  })
  assert.equal(kept.get(photo?._data?.blobId ?? ''), '/tmp/photo.png')
  assert.equal(photo?._data?.name, 'photo.png')
  assert.deepEqual(photo?.headers, {
    'content-disposition': 'form-data; name="photo"; filename="photo.png"',
    'content-type': 'image/png',
  })
  assert.deepEqual(other, {
    fieldName: 'other',
    headers: {
      'content-disposition': 'form-data; name="other"; filename="other.png"',
    },
    name: 'other.png',
    uri: '/tmp/other.png',
  })
  fetch('https://example.com/', {
    method: 'PUT',
    body: file,
  })
  assert.deepEqual((await sent()).headers, {
    'Content-Type': 'image/png',
  })
  assert.equal(kept.get(last().data?.blob?.blobId ?? ''), '/tmp/photo.png')
  assert.equal(last().data?.blob?.size, 2)
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [255, 0])

  // The web's other ways with a form are Expo's additions to React Native's. What is appended
  // under a file's name goes by that name, and a file keeps its own where none is given.
  form.append('note', new Blob(['hi']), 'note.txt')
  form.set('photo', file, 'renamed.png')
  form.set('title', 'Other')
  form.delete('other')
  assert.equal(form.get('title'), 'Other')
  assert.equal(form.has('other'), false)
  assert.deepEqual([...form.keys()], ['title', 'photo', 'note'])
  fetch('https://example.com/', {
    method: 'POST',
    body: form,
  })
  assert.deepEqual(
    (await sent()).data?.formData?.map((part) => part.name),
    [undefined, 'renamed.png', 'note.txt']
  )

  // An XMLHttpRequest that is watched has its text as it comes.
  const watched = new XMLHttpRequest()
  const seen: string[] = []

  watched.onprogress = () => seen.push(watched.responseText)
  watched.open('GET', 'https://example.com/')
  watched.send()
  assert.equal(last().incrementalUpdates, true)
  tell('didReceiveNetworkResponse', 200, {}, 'https://example.com/')
  tell('didReceiveNetworkIncrementalData', 'hé', 3, -1)
  tell('didReceiveNetworkIncrementalData', 'llo', 6, -1)
  tell('didCompleteNetworkResponse', '', false)
  assert.deepEqual(seen, ['hé', 'héllo'])
  assert.equal(watched.readyState, 4)

  const controller = new AbortController()

  controller.abort('stop')
  assert.throws(() => controller.signal.throwIfAborted(), /stop/u)
  // A request that was stopped fails with what stopped it, as on the web.
  assert.equal(
    await fetch('https://example.com/', {
      signal: controller.signal,
    }).catch((reason) => reason),
    'stop'
  )

  // A request stopped while under way is stopped in the host too.
  const under = new AbortController()
  const stopping = fetch('https://example.com/', {
    signal: under.signal,
  })

  await sent()
  under.abort()
  await assert.rejects(stopping, {
    name: 'AbortError',
  })
  assert.deepEqual(stopped, [last().requestId])

  // Stopped while all of its body is waited for, that fails with what stopped it too.
  const late = new AbortController()
  const reading = fetch('https://example.com/', {
    signal: late.signal,
  })

  await sent()
  tell('didReceiveNetworkResponse', 200, {}, 'https://example.com/')

  const text = (await reading).text()

  late.abort(new DOMException('too slow', 'TimeoutError'))
  await assert.rejects(text, {
    name: 'TimeoutError',
  })

  // One that fails says why.
  const failing = fetch('https://example.com/')

  await sent()
  tell('didCompleteNetworkResponse', 'connection refused', false)
  await assert.rejects(failing, /fetch failed: connection refused/u)

  // With no reason given there is one all the same, and a timeout has its own.
  const plain = new AbortController()
  const timed = AbortSignal.timeout(1)

  plain.abort()
  assert.equal((plain.signal.reason as Error).name, 'AbortError')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal((timed.reason as Error).name, 'TimeoutError')
}

// A socket goes to the host as React Native's native module would be told of one, and hears
// from it by that module's events.
{
  const tell = (name: string, event: object) =>
    (
      globalThis as unknown as {
        __dispatch: (kind: string, payload: string) => void
      }
    ).__dispatch('network', JSON.stringify([name, event]))
  const last = () => sockets.at(-1) as (typeof sockets)[number]
  const heard: unknown[] = []
  const socket = new WebSocket('wss://example.com/live', ['a', 'b'], {
    headers: { authorization: 'x' },
  })
  const id = last()[1].socketId as number

  assert.deepEqual(last(), [
    'connect',
    {
      headers: { authorization: 'x' },
      protocols: ['a', 'b'],
      socketId: id,
      url: 'wss://example.com/live',
    },
  ])
  assert.equal(socket.readyState, WebSocket.CONNECTING)
  assert.throws(() => socket.send('early'), /INVALID_STATE_ERR/u)

  socket.onopen = () => heard.push('open')
  socket.onmessage = (event) => heard.push(event.data)
  socket.addEventListener('close', (event) =>
    heard.push([event.code, event.reason])
  )

  tell('websocketOpen', { id, protocol: 'b' })
  assert.equal(socket.readyState, WebSocket.OPEN)
  assert.equal(socket.protocol, 'b')

  // Text goes as it is, bytes as base64, and a blob by the name the host keeps it under.
  socket.send('héllo')
  assert.deepEqual(last(), ['send', { socketId: id, text: 'héllo' }])
  socket.send(Uint8Array.of(255, 0))
  assert.deepEqual(last(), ['send', { base64: '/wA=', socketId: id }])
  socket.send(new Blob(['hi']))
  assert.equal((last()[1].blob as Named).size, 2)

  // What is heard is given as it came: text, bytes, or a blob once those are asked for. What
  // another socket heard is not this one's.
  tell('websocketMessage', { data: 'héllo', id, type: 'text' })
  tell('websocketMessage', { data: 'other', id: id + 1, type: 'text' })
  tell('websocketMessage', { data: '/wA=', id, type: 'binary' })
  socket.binaryType = 'blob'
  assert.deepEqual(last(), ['blobs', { on: true, socketId: id }])
  kept.set('heard', Uint8Array.of(1, 2, 3))
  tell('websocketMessage', {
    data: { blobId: 'heard', offset: 0, size: 3 },
    id,
    type: 'blob',
  })

  assert.equal(heard[0], 'open')
  assert.equal(heard[1], 'héllo')
  assert.deepEqual([...new Uint8Array(heard[2] as ArrayBuffer)], [255, 0])
  assert.equal((heard[3] as Blob).size, 3)
  assert.equal(heard.length, 4)

  // It is closing until the host says it has closed, with what the other end agreed to.
  socket.close(4001, 'done')
  assert.equal(socket.readyState, WebSocket.CLOSING)
  assert.deepEqual(sockets.at(-2), [
    'close',
    { code: 4001, reason: 'done', socketId: id },
  ])
  tell('websocketClosed', { code: 4001, id, reason: 'done' })
  assert.equal(socket.readyState, WebSocket.CLOSED)
  assert.deepEqual(heard[4], [4001, 'done'])

  // One that fails says so, then closes as one that was cut off.
  const failed = new WebSocket('ws://nowhere')
  const failures: unknown[] = []

  failed.onerror = (event) => failures.push(event.type)
  failed.onclose = (event) => failures.push(event.code)
  tell('websocketFailed', { id: last()[1].socketId, message: 'refused' })
  assert.deepEqual(failures, ['error', 1006])
}

// crypto.subtle is Peculiar's, with the host doing the cryptography. The host here is Bun's
// own crypto.subtle, so what is checked is what Peculiar's code does around it: keys in and out
// of every form, and that each end reads what the other wrote.
// biome-ignore-start lint/performance/noAwaitInLoops: one key at a time, so a failure says which
{
  const { subtle } = crypto
  const data = new TextEncoder().encode('héllo')
  const same = (ours: ArrayBuffer, theirs: ArrayBuffer) =>
    assert.equal(
      new Uint8Array(ours).toBase64(),
      new Uint8Array(theirs).toBase64()
    )

  same(await subtle.digest('SHA-256', data), await bun.digest('SHA-256', data))

  // A secret key: made here, read there from its JWK, and what one seals the other opens.
  const sealing = await subtle.generateKey(
    { length: 256, name: 'AES-GCM' },
    true,
    ['encrypt', 'decrypt']
  )
  const sealingJwk = await subtle.exportKey('jwk', sealing)
  const iv = new Uint8Array(12).fill(1)
  const gcm = { additionalData: data, iv, name: 'AES-GCM' }

  assert.deepEqual(
    [sealingJwk.kty, sealingJwk.alg, sealingJwk.ext, sealingJwk.key_ops],
    ['oct', 'A256GCM', true, ['encrypt', 'decrypt']]
  )
  same(
    await bun.decrypt(
      gcm,
      await bun.importKey('jwk', sealingJwk, 'AES-GCM', true, ['decrypt']),
      await subtle.encrypt(gcm, sealing, data)
    ),
    data.buffer
  )
  same(
    await subtle.decrypt(
      { iv: new Uint8Array(16), name: 'AES-CBC' },
      await subtle.importKey('raw', new Uint8Array(16), 'AES-CBC', false, [
        'decrypt',
      ]),
      await bun.encrypt(
        { iv: new Uint8Array(16), name: 'AES-CBC' },
        await bun.importKey('raw', new Uint8Array(16), 'AES-CBC', false, [
          'encrypt',
        ]),
        data
      )
    ),
    data.buffer
  )

  const hmac = await subtle.importKey(
    'jwk',
    { alg: 'HS256', k: 'c2VjcmV0', kty: 'oct' },
    { hash: 'SHA-256', name: 'HMAC' },
    true,
    ['sign', 'verify']
  )
  const theirHmac = await bun.importKey(
    'raw',
    new TextEncoder().encode('secret'),
    { hash: 'SHA-256', name: 'HMAC' },
    true,
    ['sign', 'verify']
  )

  same(
    await subtle.sign('HMAC', hmac, data),
    await bun.sign('HMAC', theirHmac, data)
  )
  assert.equal(
    await subtle.verify(
      'HMAC',
      hmac,
      await bun.sign('HMAC', theirHmac, data),
      data
    ),
    true
  )
  same(
    await subtle.exportKey('raw', hmac),
    await bun.exportKey('raw', theirHmac)
  )

  // Keys in pairs. Each is made here and read there, and made there and read here, in every
  // form it has, and each end checks what the other signed.
  for (const how of [
    { hash: 'SHA-256', name: 'ECDSA', namedCurve: 'P-256' },
    { hash: 'SHA-384', name: 'ECDSA', namedCurve: 'P-384' },
    { name: 'Ed25519' },
    {
      hash: 'SHA-256',
      modulusLength: 2048,
      name: 'RSASSA-PKCS1-v1_5',
      publicExponent: Uint8Array.of(1, 0, 1),
    },
    {
      hash: 'SHA-256',
      modulusLength: 2048,
      name: 'RSA-PSS',
      publicExponent: Uint8Array.of(1, 0, 1),
      saltLength: 32,
    },
  ]) {
    const forms: [KeyFormat, 'privateKey' | 'publicKey'][] = [
      ['jwk', 'privateKey'],
      ['jwk', 'publicKey'],
      ['pkcs8', 'privateKey'],
      ['spki', 'publicKey'],
    ]

    if (how.name === 'ECDSA' || how.name === 'Ed25519') {
      forms.push(['raw', 'publicKey'])
    }

    for (const [from, into] of [
      [subtle, bun],
      [bun, subtle],
    ] as const) {
      const made = (await from.generateKey(how, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair
      const signature = await from.sign(how, made.privateKey, data)

      for (const [form, which] of forms) {
        const use: KeyUsage = which === 'privateKey' ? 'sign' : 'verify'
        const out = await from.exportKey(form, made[which])
        const read = await into.importKey(
          form as 'raw',
          out as ArrayBuffer,
          how,
          true,
          [use]
        )
        const label = `${how.name} ${form} ${which} ${from === subtle ? 'out' : 'in'}`

        assert.equal(
          read.type,
          which === 'privateKey' ? 'private' : 'public',
          label
        )
        assert.equal(
          use === 'sign'
            ? await from.verify(
                how,
                made.publicKey,
                await into.sign(how, read, data),
                data
              )
            : await into.verify(how, read, signature, data),
          true,
          label
        )

        // What was read goes out again as it came.
        const again = await into.exportKey(form as 'raw', read)

        if (form === 'jwk') {
          const { alg: _a, ext: _e, key_ops: _k, ...ours } = again as JsonWebKey
          const { alg: _b, ext: _f, key_ops: _l, ...theirs } = out as JsonWebKey

          assert.deepEqual(ours, theirs, label)
        } else {
          same(again, out as ArrayBuffer)
        }
      }
    }
  }

  const rsa = (await subtle.generateKey(
    {
      hash: 'SHA-256',
      modulusLength: 2048,
      name: 'RSA-OAEP',
      publicExponent: Uint8Array.of(1, 0, 1),
    },
    true,
    ['encrypt', 'decrypt']
  )) as CryptoKeyPair
  const oaep = { label: Uint8Array.of(1), name: 'RSA-OAEP' }

  assert.deepEqual(
    [
      (rsa.publicKey.algorithm as RsaHashedKeyAlgorithm).modulusLength,
      [...(rsa.publicKey.algorithm as RsaHashedKeyAlgorithm).publicExponent],
      (rsa.publicKey.algorithm as RsaHashedKeyAlgorithm).hash.name,
    ],
    [2048, [1, 0, 1], 'SHA-256']
  )
  same(
    await subtle.decrypt(
      oaep,
      rsa.privateKey,
      await bun.encrypt(
        oaep,
        await bun.importKey(
          'jwk',
          await subtle.exportKey('jwk', rsa.publicKey),
          { hash: 'SHA-256', name: 'RSA-OAEP' },
          true,
          ['encrypt']
        ),
        data
      )
    ),
    data.buffer
  )

  // Two ends agree on a secret from their own key and the other's public one, and a key can be
  // made of it.
  for (const how of [
    { name: 'ECDH', namedCurve: 'P-256' },
    { name: 'X25519' },
  ]) {
    const here = (await subtle.generateKey(how, true, [
      'deriveBits',
      'deriveKey',
    ])) as CryptoKeyPair
    const there = (await bun.generateKey(how, true, [
      'deriveBits',
    ])) as CryptoKeyPair
    const theirs = await subtle.importKey(
      'raw',
      await bun.exportKey('raw', there.publicKey),
      how,
      true,
      []
    )
    const ours = await bun.importKey(
      'jwk',
      await subtle.exportKey('jwk', here.publicKey),
      how,
      true,
      []
    )

    same(
      await subtle.deriveBits({ ...how, public: theirs }, here.privateKey, 256),
      await bun.deriveBits({ ...how, public: ours }, there.privateKey, 256)
    )
    assert.equal(
      (
        (await subtle.deriveKey(
          { ...how, public: theirs },
          here.privateKey,
          { length: 128, name: 'AES-GCM' },
          true,
          ['encrypt']
        )) as CryptoKey & { algorithm: AesKeyAlgorithm }
      ).algorithm.length,
      128
    )
  }

  // A key from a password, and from another secret.
  for (const how of [
    { hash: 'SHA-256', iterations: 1000, name: 'PBKDF2', salt: iv },
    { hash: 'SHA-256', info: data, name: 'HKDF', salt: iv },
  ]) {
    const [ours, theirs] = await Promise.all(
      [subtle, bun].map(async (each) =>
        each.deriveBits(
          how,
          await each.importKey('raw', data, how.name, false, ['deriveBits']),
          256
        )
      )
    )

    same(ours as ArrayBuffer, theirs as ArrayBuffer)
  }

  // A key is carried inside another, and comes out as it went in.
  const carrier = await subtle.generateKey(
    { length: 256, name: 'AES-KW' },
    true,
    ['wrapKey', 'unwrapKey']
  )
  const carried = await subtle.unwrapKey(
    'raw',
    await subtle.wrapKey('raw', sealing, carrier, 'AES-KW'),
    carrier,
    'AES-KW',
    'AES-GCM',
    true,
    ['encrypt']
  )

  same(
    await subtle.exportKey('raw', carried),
    await subtle.exportKey('raw', sealing)
  )

  // A key does only what it was made for, and only one that may be taken out is.
  const bound = await subtle.importKey(
    'raw',
    new Uint8Array(32),
    'AES-GCM',
    false,
    ['encrypt']
  )

  await assert.rejects(subtle.decrypt(gcm, bound, data))
  await assert.rejects(subtle.exportKey('raw', bound))
  await assert.rejects(subtle.digest('MD5', data))
}
// biome-ignore-end lint/performance/noAwaitInLoops: as above

// A StyleSheet's styles are worked out for the runtime they are used in, once per runtime.
const dark: Runtime = {
  platform: 'macos',
  theme: 'dark',
  window: {
    width: 800,
    height: 600,
    active: true,
    fullscreen: false,
  },
}
const light: Runtime = {
  ...dark,
  theme: 'light',
}
let made = 0
const sheet = StyleSheet.create((runtime) => {
  made += 1

  return {
    main: {
      background: runtime.theme === 'dark' ? '#000' : '#fff',
    },
    button: (selected: boolean) => ({
      background: selected ? '#f0f' : '#0ff',
      padding: runtime.window.width / 100,
    }),
  }
})
const declarations = (
  style: Parameters<typeof normalizeStyle>[0],
  runtime: Runtime
) => normalizeStyle(style, () => runtime)[0].d

assert.deepEqual(declarations(sheet.main, dark), {
  background: '#000',
})
assert.deepEqual(declarations(sheet.main, light), {
  background: '#fff',
})
assert.deepEqual(declarations(sheet.button(true), dark), {
  background: '#f0f',
  padding: all('8px'),
})
// In a list a sheet's style merges like any other, and what comes after it wins.
assert.deepEqual(
  declarations(
    [
      sheet.button(false),
      {
        padding: 2,
      },
    ],
    dark
  ),
  {
    background: '#0ff',
    padding: all('2px'),
  }
)
assert.equal(made, 2)
// A sheet can be a plain object, and a style without one never asks for the runtime.
assert.deepEqual(
  declarations(
    StyleSheet.create({
      a: {
        gap: 4,
      },
    }).a,
    dark
  ),
  {
    gap: {
      height: '4px',
      width: '4px',
    },
  }
)
normalizeStyle(
  {
    gap: 4,
  },
  () => assert.fail('asked for the runtime')
)

// The theme is the system's until the app chooses one, and the host is told of the choice.
const calls: string[] = []
let changes = 0

Object.assign(globalThis, {
  __host: (op: string, payload?: string) => {
    calls.push(`${op} ${payload}`)

    return op === 'runtime' ? '{"theme":"dark","platform":"macos"}' : undefined
  },
})
subscribe(() => {
  changes += 1
})
assert.equal(currentTheme(), 'dark')
setTheme('light')
setTheme('light')
assert.equal(currentTheme(), 'light')
setSystemTheme('light')
setTheme('system')
assert.equal(currentTheme(), 'light')
assert.deepEqual(calls, [
  'runtime undefined',
  'theme "light"',
  'theme "system"',
])
assert.equal(changes, 3)

// A component in a window hears where the host says its traffic lights are, once per change.
{
  const { createElement } = await import('react')
  const { useTrafficLights, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const seen: unknown[] = []
  const lights = {
    height: 14,
    width: 60,
    x: 18,
    y: 20,
  }
  const say = async (trafficLights: object | null) => {
    ;(
      globalThis as unknown as {
        __dispatch: (...args: string[]) => void
      }
    ).__dispatch(
      'event',
      // The window is the first thing made, and the only one.
      JSON.stringify({
        id: 1,
        trafficLights,
        type: 'runtime',
      })
    )

    // Long enough for React to render what the event changed.
    await new Promise((resolve) => setTimeout(resolve, 10))
  }

  function Probe() {
    seen.push(useTrafficLights())

    return null
  }

  render(createElement(Window, null, createElement(Probe)))
  await say(null)
  assert.match(calls.at(-1) ?? '', /^commit .*"window"/u)
  await say(lights)
  await say({
    ...lights,
  })
  await say(null)
  assert.deepEqual(seen, [null, lights, null])
  render(null)
  await say(null)
}

// What a tooltip shows goes to the host as a node of its own, not as a prop, and giving a view
// one or taking it away leaves what is in the view mounted.
{
  const { createElement, useEffect } = await import('react')
  const { Text, View, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  let mounts = 0

  function Child() {
    useEffect(() => {
      mounts += 1
    }, [])

    return createElement(View)
  }

  const show = async (tooltip?: string) => {
    const from = calls.length

    render(
      createElement(
        Window,
        null,
        createElement(
          View,
          {
            tooltip: tooltip && createElement(Text, null, tooltip),
            tooltipDelay: 100,
          },
          createElement(Child)
        )
      )
    )
    await new Promise((resolve) => setTimeout(resolve, 10))

    return calls.slice(from).join('\n')
  }

  let sent = await show('Save')

  assert.match(sent, /\["create",\d+,"tooltip"\]/u)
  assert.match(sent, /"tooltipDelay":100/u)
  assert.doesNotMatch(sent, /"tooltip":/u)
  sent = await show()
  assert.match(sent, /^commit \[\["remove",\d+,\d+\]\]$/u)
  await show('Save')
  assert.equal(mounts, 1)
  render(null)
  await show()
  render(null)
}

// What is anchored is a node of its own, with where it goes as props, and a press outside it
// comes back to its handler.
{
  const { createElement } = await import('react')
  const { Anchored, View, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const from = calls.length
  const pressed: string[] = []

  render(
    createElement(
      Window,
      null,
      createElement(
        View,
        {
          // The right button's press says where, for the menu that opens there.
          onContextMenu: (event) =>
            pressed.push(`${event.type} ${event.x},${event.y}`),
          style: {
            borderColor: {
              ':context-menu': '#f00',
            },
          },
        },
        createElement(Anchored, {
          anchor: 'top-left',
          attach: 'bottom-left',
          offset: {
            y: 4,
          },
          onMouseDownOut: (event) => pressed.push(event.type),
        })
      )
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 10))

  const sent = calls.slice(from).join('\n')
  const id = Number(
    /\["create",(?<id>\d+),"anchored"\]/u.exec(sent)?.groups?.id
  )

  assert.ok(id)
  assert.match(
    sent,
    /"anchor":"top-left","attach":"bottom-left","offset":\{"y":4\}/u
  )
  assert.match(sent, /"events":\["mouseDownOut"\]/u)

  // The view the menu is for hears the right press, and has a style for while the menu is open.
  const view = Number(
    /\["props",(?<id>\d+),\{"style":\[\{"s":"contextMenu","d":\{"border_color":"#f00"\}\}\],"focusable":false,"events":\["contextMenu"\]/u.exec(
      sent
    )?.groups?.id
  )

  assert.ok(view)

  for (const event of [
    {
      id,
      type: 'mouseDownOut',
    },
    {
      id: view,
      type: 'contextMenu',
      x: 30,
      y: 40,
    },
  ]) {
    ;(
      globalThis as unknown as {
        __dispatch: (...args: string[]) => void
      }
    ).__dispatch('event', JSON.stringify(event))
  }

  assert.deepEqual(pressed, ['mouseDownOut', 'contextMenu 30,40'])
  render(null)
}

// What a view carries when it is dragged stays in JavaScript: the host is told only that there
// is something, and of what kind. The view it is dropped on gets the very thing.
{
  const { createElement } = await import('react')
  const { View, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const dispatch = (event: object) =>
    (
      globalThis as unknown as {
        __dispatch: (...args: string[]) => void
      }
    ).__dispatch('event', JSON.stringify(event))
  const from = calls.length
  const task = {
    run: () => 'ran',
  }
  const dropped: unknown[] = []

  render(
    createElement(
      Window,
      null,
      createElement(View, {
        drag: task,
        dragFiles: ['assets/a.png'],
        dragPreview: createElement(View, {
          style: {
            width: 7,
          },
        }),
        dragType: 'task',
        onDragStart: (event) => dropped.push('start', event.dragType),
      }),
      createElement(View, {
        accept: ['task', 'note'],
        onDragMove: (event) => dropped.push(event.value, event.bounds.width),
        onDrop: (event) => dropped.push(event.value, event.dragType, event.x),
        onDropFiles: (event) => dropped.push(event.paths),
        style: {
          opacity: {
            ':drag-over': 0.8,
            ':drag-accept': 0.5,
            ':drag-reject': 0.2,
          },
        },
      })
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 10))

  const sent = calls.slice(from).join('\n')
  const source = Number(
    /\["props",(?<id>\d+),\{"drag":true,"dragFiles":\["assets\/a\.png"\],"dragType":"task"/u.exec(
      sent
    )?.groups?.id
  )
  const target = Number(
    /\["props",(?<id>\d+),\{"accept":\["task","note"\],"style":\[\{"s":"dragOver","d":\{"opacity":0\.8\}\},\{"s":"dragAccept","d":\{"opacity":0\.5\}\},\{"s":"dragReject","d":\{"opacity":0\.2\}\}\],.*"events":\["dragMove","drop","dropFiles"\]/u.exec(
      sent
    )?.groups?.id
  )

  assert.ok(source, sent)
  assert.ok(target, sent)
  assert.match(sent, /\["create",\d+,"preview"\]/u)
  assert.ok(sent.includes('{"style":[{"d":{"size":{"width":"7px"}}}],'), sent)

  dispatch({
    id: source,
    type: 'dragStart',
  })
  assert.deepEqual(dropped.splice(0), ['start', 'task'])
  dispatch({
    id: target,
    type: 'dragMove',
    bounds: {
      width: 56,
    },
  })
  assert.deepEqual(dropped.splice(0), [task, 56])
  dispatch({
    id: target,
    type: 'drop',
    x: 12,
    y: 34,
  })
  dispatch({
    id: target,
    type: 'dropFiles',
    paths: ['/tmp/a.png'],
  })
  assert.equal(dropped[0], task)
  assert.deepEqual(dropped.slice(1), ['task', 12, ['/tmp/a.png']])
  render(null)
}

// An `animation` and a `spring` reach the host with two ends that name the same properties: the
// view's own style is what an end leaves out, and a spring's `phase` is a number.
{
  const { createElement } = await import('react')
  const { View, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const none = (() => {
    throw new Error('no runtime needed')
  }) as never
  const own = normalizeStyle(
    {
      background: {
        default: '#fff',
        ':hover': '#000',
      },
      opacity: 1,
    },
    none
  )

  assert.deepEqual(
    normalizeMotion(
      'animation',
      {
        duration: 200,
        from: {
          opacity: 0,
          width: 10,
        },
        to: {
          background: '#f00',
          width: '50%',
        },
      },
      own,
      none
    ),
    {
      duration: 200,
      from: {
        background: '#fff',
        opacity: 0,
        size: {
          width: '10px',
        },
      },
      to: {
        background: '#f00',
        opacity: 1,
        size: {
          width: '50%',
        },
      },
    }
  )
  assert.throws(
    () =>
      normalizeMotion(
        'spring',
        {
          to: {
            flexGrow: 2,
          },
        },
        own,
        none
      ),
    /`spring` has nothing to take flexGrow from/u
  )
  assert.throws(
    () =>
      normalizeMotion(
        'animation',
        {
          to: {
            opacity: {
              ':hover': 0,
            },
          },
        },
        own,
        none
      ),
    /take no conditions/u
  )

  // A list is a chain: a step starts where the one before went to, and keeps what it moved.
  assert.deepEqual(
    normalizeMotion(
      'animation',
      [
        {
          duration: 100,
          to: {
            flexGrow: 200,
          },
        },
        {
          duration: 50,
          from: {
            opacity: 0,
          },
        },
        {
          duration: 25,
          repeat: true,
          to: {
            flexGrow: 20,
          },
        },
      ],
      normalizeStyle(
        {
          opacity: 1,
          flexGrow: 10,
        },
        none
      ),
      none
    ),
    [
      {
        duration: 100,
        from: {
          flex_grow: 10,
        },
        to: {
          flex_grow: 200,
        },
      },
      {
        duration: 50,
        from: {
          opacity: 0,
          flex_grow: 200,
        },
        to: {
          opacity: 1,
          flex_grow: 200,
        },
      },
      {
        duration: 25,
        from: {
          opacity: 1,
          flex_grow: 200,
        },
        repeat: true,
        to: {
          opacity: 1,
          flex_grow: 20,
        },
      },
    ]
  )

  const from = calls.length

  render(
    createElement(
      Window,
      null,
      createElement(View, {
        animation: {
          duration: 300,
          easing: 'ease-in-out',
          from: {
            opacity: 0,
          },
          repeat: 'synced',
        },
        spring: {
          damping: 20,
          phase: true,
          stiffness: 200,
          to: {
            height: 80,
          },
        },
        style: {
          opacity: 1,
          height: 40,
        },
      })
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 10))

  const sent = calls.slice(from).join('\n')

  assert.ok(
    sent.includes(
      '"animation":{"duration":300,"easing":"ease-in-out","repeat":"synced","from":{"opacity":0},"to":{"opacity":1}}'
    ),
    sent
  )
  assert.ok(
    sent.includes(
      '"spring":{"damping":20,"phase":1,"stiffness":200,"from":{"size":{"height":"40px"}},"to":{"size":{"height":"80px"}}}'
    ),
    sent
  )
  render(null)
}

// The clipboard gives an image as a `data:` URI and files as their paths, and nothing of a kind
// it does not hold.
{
  const { app } = await import('./src/app')
  const from = calls.length
  const image = app.clipboard.readImage()
  const files = app.clipboard.readFiles()
  const text = app.clipboard.readText()
  const asked = calls
    .slice(from)
    .map((sent) => JSON.parse(sent.slice(sent.indexOf(' '))))
  const answer = (index: number, value: unknown) =>
    (
      globalThis as unknown as {
        __dispatch: (...args: string[]) => void
      }
    ).__dispatch(
      'answer',
      JSON.stringify({
        id: asked[index].id,
        value,
      })
    )

  assert.deepEqual(
    asked.map((sent) => sent.what),
    ['image', 'files', 'text']
  )
  answer(0, 'data:image/png;base64,iVBORw==')
  answer(1, null)
  answer(2, null)
  assert.equal(await image, 'data:image/png;base64,iVBORw==')
  assert.deepEqual(await files, [])
  assert.equal(await text, '')
  app.clipboard.writeImage('assets/logo.png')
  assert.equal(calls.at(-1), 'clipboardWriteImage "assets/logo.png"')
}

// A dialog is asked for with its options and answered by its id: the paths chosen, nothing for
// a save that was cancelled, the index of an alert's button, or the reason there was none.
{
  const { app, windowApp } = await import('./src/app')
  const from = calls.length
  const opened = app.dialog.open({
    multiple: true,
  })
  const saved = app.dialog.save()
  const pressed = windowApp(7).window.alert({
    message: 'Sure?',
  })
  const refused = windowApp(0).window.alert({
    buttons: [
      'Delete',
      {
        label: 'Abbrechen',
        role: 'cancel',
      },
    ],
    message: 'Sure?',
  })
  const sent = calls.slice(from).map((call) => ({
    op: call.slice(0, call.indexOf(' ')),
    ...JSON.parse(call.slice(call.indexOf(' '))),
  }))
  const answer = (index: number, settled: object) =>
    (
      globalThis as unknown as {
        __dispatch: (...args: string[]) => void
      }
    ).__dispatch(
      'answer',
      JSON.stringify({
        id: sent[index].id,
        ...settled,
      })
    )

  assert.deepEqual(
    sent.map(({ id: _, ...rest }) => rest),
    [
      {
        op: 'openDialog',
        multiple: true,
      },
      {
        op: 'saveDialog',
      },
      {
        op: 'alert',
        buttons: ['OK'],
        message: 'Sure?',
        window: 7,
      },
      {
        op: 'alert',
        buttons: [
          'Delete',
          {
            label: 'Abbrechen',
            role: 'cancel',
          },
        ],
        message: 'Sure?',
        window: 0,
      },
    ]
  )
  answer(0, {
    value: ['/tmp/a.txt', '/tmp/b.txt'],
  })
  answer(1, {
    value: null,
  })
  answer(2, {
    value: 0,
  })
  answer(3, {
    error: 'alert: the window is not open',
  })
  assert.deepEqual(await opened, ['/tmp/a.txt', '/tmp/b.txt'])
  assert.equal(await saved, undefined)
  assert.equal(await pressed, 0)
  await assert.rejects(refused, /not open/u)
}

// What is inside an `<Svg>` reaches the host as it is written: SVG's elements, with SVG's
// attributes. A `style` in there is not one of ours, and a tooltip's is.
{
  const { createElement } = await import('react')
  const { Svg, View, Window } = await import('./src/components')
  const { render } = await import('./src/reconciler')
  const from = calls.length
  const Tick = () =>
    createElement('path', {
      d: 'M5 12l5 5L20 7',
      strokeWidth: 2,
      style: {
        fill: 'red',
      },
    })

  render(
    createElement(
      Window,
      null,
      createElement(
        Svg,
        {
          style: {
            color: '#f00',
          },
          tooltip: createElement(View, {
            style: {
              width: 5,
            },
          }),
          viewBox: '0 0 24 24',
        },
        createElement('g', null, createElement(Tick), 'tick')
      )
    )
  )
  await new Promise((resolve) => setTimeout(resolve, 10))

  const sent = calls.slice(from).join('\n')

  for (const kind of ['svg', 'g', 'path', 'raw', 'tooltip', 'view']) {
    assert.match(sent, new RegExp(`\\["create",\\d+,"${kind}"\\]`, 'u'))
  }

  assert.ok(
    sent.includes('{"d":"M5 12l5 5L20 7","strokeWidth":2,"events":[]}'),
    sent
  )
  assert.ok(
    sent.includes(
      '{"style":[{"d":{"text":{"color":"#f00"}}}],"viewBox":"0 0 24 24","events":[]}'
    ),
    sent
  )
  assert.ok(sent.includes('{"style":[{"d":{"size":{"width":"5px"}}}],'), sent)
  render(null)
}

// What the pointer does to the group a view is in is a state of the view.
assert.deepEqual(
  normalizeStyle({
    opacity: {
      default: 0,
      ':group-hover': 1,
      ':group-active': 0.5,
    },
  }).map((rule) => [rule.s, rule.d.opacity]),
  [
    [undefined, 0],
    ['groupHover', 1],
    ['groupActive', 0.5],
  ]
)

// A group with a name is another group, and a view follows one for its hover.
assert.deepEqual(
  normalizeStyle({
    opacity: {
      ':group-hover(card)': 1,
      md: {
        ':group-hover(card)': 0.5,
      },
      ':group-active': 0,
    },
  }).map((rule) => rule.s),
  ['groupHover:card', 'groupActive', 'groupHover:card']
)
assert.throws(
  () =>
    normalizeStyle({
      borderColor: {
        ':group-hover': '#f00',
        ':group-hover(card)': '#00f',
      },
    }),
  /two groups for :group-hover\./u
)
assert.deepEqual(
  normalizeStyle({
    opacity: {
      ':group-drag-over': 0.5,
    },
    borderColor: {
      ':group-drag-over': '#f00',
    },
  }).map((rule) => rule.s),
  ['groupDragOver']
)
assert.throws(
  () =>
    normalizeStyle({
      borderColor: {
        ':group-drag-over': '#f00',
        ':group-drag-over(card)': '#00f',
      },
    }),
  /two groups for :group-drag-over\./u
)

// A call to a package's Rust half goes to the host under the module's name.
{
  const { native } = await import('./src/host')

  native('storage').call('set', {
    key: 'a',
  })
  assert.equal(calls.at(-1), 'storage.set {"key":"a"}')

  // One that is answered later is a promise, settled by the answer that has its id.
  const files = native('files')
  const dispatch = (
    globalThis as unknown as {
      __dispatch: (...args: string[]) => void
    }
  ).__dispatch
  const answer = (payload: object) =>
    dispatch('native', JSON.stringify(payload))
  const id = (index: number) =>
    JSON.parse((calls.at(index) ?? '').slice('native '.length)).id as number
  const picked = files.callAsync<string>('pick', {
    many: false,
  })
  const refused = files.callAsync('save')

  assert.match(
    calls.at(-2) ?? '',
    /^native \{"id":\d+,"method":"pick","module":"files","payload":\{"many":false\}\}$/u
  )
  answer({
    error: 'files has no save',
    id: id(-1),
  })
  answer({
    id: id(-2),
    value: '/a.txt',
  })
  assert.equal(await picked, '/a.txt')
  await assert.rejects(refused, /^Error: files has no save$/u)

  // An event reaches whoever listens for it from that module, until they stop.
  const heard: unknown[] = []
  const send = (module: string, event: string, payload: unknown) =>
    dispatch(
      'nativeEvent',
      JSON.stringify({
        event,
        module,
        payload,
      })
    )
  const stop = files.on('changed', (payload) => {
    heard.push(payload)
    stop()
  })

  files.on('changed', (payload) => heard.push(payload))
  send('files', 'changed', 1)
  send('storage', 'changed', 2)
  send('files', 'moved', 3)
  send('files', 'changed', 4)
  assert.deepEqual(heard, [1, 1, 4])
}

// An app's host is the stock one and the crate of each package it depends on that has one.
{
  const { link } = await import('./bin/link')
  const app = realpathSync(mkdtempSync(join(tmpdir(), 'react-gpui-')))
  const put = (path: string, text: string) => {
    mkdirSync(join(app, dirname(path)), {
      recursive: true,
    })
    writeFileSync(join(app, path), text)
  }

  put(
    'package.json',
    JSON.stringify({
      name: '@acme/My App',
      dependencies: {
        greet: '1',
        plain: '1',
      },
    })
  )
  put('node_modules/@react-gpui/host/package.json', '{}')
  put('node_modules/plain/package.json', '{}')
  put(
    'node_modules/greet/package.json',
    '{"version":"1.0.0","react-gpui":{"crate":"native"}}'
  )
  assert.throws(() => link(app), /greet has no crate/u)
  put(
    'node_modules/greet/native/Cargo.toml',
    '[package]\nname = "greet-native"'
  )

  const linked = link(app)

  assert.ok('manifest' in linked)

  const { manifest, name, target, toolchain } = linked
  const written = readFileSync(manifest, 'utf8')

  assert.equal(manifest, join(app, '.react-gpui/Cargo.toml'))
  assert.equal(name, 'app-acme-My-App')
  // The host is in no workspace here, so cargo builds where it would anyway.
  assert.equal(target, join(app, '.react-gpui/target'))
  assert.equal(toolchain, undefined)
  assert.match(written, /^name = "app-acme-My-App"$/mu)
  assert.ok(
    written.includes(
      `react-gpui = { path = ${JSON.stringify(join(app, 'node_modules/@react-gpui/host'))} }\ngreet-native = { path = ${JSON.stringify(join(app, 'node_modules/greet/native'))} }\n`
    )
  )
  assert.doesNotMatch(written, /plain/u)
  assert.match(
    readFileSync(join(app, '.react-gpui/src/main.rs'), 'utf8'),
    /react_gpui::main\("acme-My-App", &\[greet_native::module\]\);/u
  )

  // A host built ahead for this system is the app's, once it has all of that Rust in it, from
  // the line of releases the app's package is in. The host's package says what it was built with.
  const ahead = `node_modules/@react-gpui/host-${process.platform}-${process.arch}`
  const built = (described: object) => {
    put('node_modules/@react-gpui/host/package.json', JSON.stringify(described))

    return link(app)
  }

  put(`${ahead}/package.json`, '{}')
  put(`${ahead}/react-gpui`, '')
  assert.ok(
    'manifest' in
      built({
        version: '1.0.0',
      })
  )
  assert.ok(
    'manifest' in
      built({
        devDependencies: {
          greet: '*',
        },
        version: '1.1.0',
      })
  )
  assert.deepEqual(
    built({
      devDependencies: {
        greet: '*',
      },
      version: '1.0.5',
    }),
    {
      binary: join(app, ahead, 'react-gpui'),
    }
  )
  rmSync(app, {
    recursive: true,
  })
}

// The build command finds the entry in `src` or in the root, and bundles the assets beside it.
for (const folder of ['src', '.']) {
  const app = mkdtempSync(join(tmpdir(), 'react-gpui-'))

  mkdirSync(join(app, folder, 'assets'), {
    recursive: true,
  })
  // The bundle loads @react-gpui/core before the app, so the app must have it installed.
  mkdirSync(join(app, 'node_modules/@react-gpui'), {
    recursive: true,
  })
  symlinkSync(import.meta.dir, join(app, 'node_modules/@react-gpui/core'))
  writeFileSync(join(app, folder, 'index.ts'), 'globalThis.ran = true;')
  writeFileSync(join(app, folder, 'assets', 'logo.txt'), 'logo')

  const build = spawnSync([
    'bun',
    join(import.meta.dir, 'bin/react-gpui.ts'),
    'build',
    app,
  ])

  assert.equal(build.exitCode, 0, build.stderr.toString())
  assert.match(readFileSync(join(app, 'dist/index.js'), 'utf8'), /ran = true/u)
  assert.equal(readFileSync(join(app, 'dist/assets/logo.txt'), 'utf8'), 'logo')
  // What `app.json` says goes beside the bundle, for the host: here, what an app with none has.
  assert.deepEqual(
    JSON.parse(readFileSync(join(app, 'dist/app.json'), 'utf8')),
    {
      macos: {},
      name: 'App',
      scheme: [],
      slug: 'app',
      version: '1.0.0',
    }
  )
  rmSync(app, {
    recursive: true,
  })
}

const empty = mkdtempSync(join(tmpdir(), 'react-gpui-'))

assert.equal(
  spawnSync(['bun', join(import.meta.dir, 'bin/react-gpui.ts'), 'build', empty])
    .exitCode,
  1
)
rmSync(empty, {
  recursive: true,
})

// `start` refuses a platform it does not know, and one this machine is not, before opening anything.
const other = process.platform === 'linux' ? 'windows' : 'linux'

for (const [platform, code] of [
  ['beos', 2],
  [other, 1],
] as const) {
  const start = spawnSync([
    'bun',
    join(import.meta.dir, 'bin/react-gpui.ts'),
    'start',
    join(import.meta.dir, '../../apps/example'),
    '--platform',
    platform,
  ])

  assert.equal(start.exitCode, code, start.stderr.toString())
}

// The list: its layout maths, not the component.
{
  // A content's padding and border, the nearer name over the wider one.
  assert.deepEqual(insets(), {
    bottom: 0,
    left: 0,
    right: 0,
    top: 0,
  })
  assert.deepEqual(
    insets({
      borderTopWidth: 3,
      borderWidth: 1,
      padding: 10,
      paddingLeft: 5,
      paddingY: 20,
    }),
    {
      bottom: 21,
      left: 6,
      right: 11,
      top: 23,
    }
  )

  // One column: a plain list, with a gap between items and none before the first.
  const plain = place(4, (index) => [10, 20, 30, 40][index], 1, 5)

  assert.deepEqual([...plain.starts], [0, 15, 40, 75])
  assert.deepEqual([...plain.ends], [10, 35, 70, 115])
  assert.equal(plain.length, 115)

  // More: each item goes in the shortest column, the first when they are as short.
  const masonry = place(5, (index) => [30, 10, 10, 10, 50][index], 2)

  assert.deepEqual([...masonry.columns], [0, 1, 1, 1, 0])
  assert.deepEqual([...masonry.starts], [0, 0, 10, 20, 30])
  assert.equal(masonry.length, 80)

  // The range takes in an item that is partly in view, and stops before one that starts at the end.
  assert.deepEqual(range(plain, 0, 15), [0, 1])
  assert.deepEqual(range(plain, 10, 41), [1, 3])
  assert.deepEqual(range(plain, 200, 300), [4, 4])
  // A long item in one column keeps the range open while short ones go by in the other.
  assert.deepEqual(range(masonry, 25, 29), [0, 4])

  // Any part showing counts by default; the thresholds ask for more.
  assert.equal(viewable(90, 20, 0, 100), true)
  assert.equal(viewable(100, 20, 0, 100), false)
  assert.equal(
    viewable(90, 20, 0, 100, {
      itemVisiblePercentThreshold: 60,
    }),
    false
  )
  assert.equal(
    viewable(85, 20, 0, 100, {
      itemVisiblePercentThreshold: 60,
    }),
    true
  )
  assert.equal(
    viewable(-150, 200, 0, 100, {
      viewAreaCoveragePercentThreshold: 60,
    }),
    false
  )
  assert.equal(
    viewable(-100, 200, 0, 100, {
      viewAreaCoveragePercentThreshold: 60,
    }),
    true
  )
  // Whole in view is viewable however little of the view it covers.
  assert.equal(
    viewable(10, 5, 0, 100, {
      viewAreaCoveragePercentThreshold: 60,
    }),
    true
  )

  // Items 0 and 2 are sticky. Nothing is held before the first, then each is held at the top
  // until the next one pushes it out.
  const sticky = place(4, () => 20)

  assert.equal(stuck(sticky, [2], 10), undefined)
  assert.deepEqual(stuck(sticky, [0, 2], 10), {
    index: 0,
    start: 10,
  })
  assert.deepEqual(stuck(sticky, [0, 2], 30), {
    index: 0,
    start: 20,
  })
  assert.deepEqual(stuck(sticky, [0, 2], 70), {
    index: 2,
    start: 70,
  })
  assert.deepEqual(stuck(sticky, [0, 9], 70), {
    index: 0,
    start: 70,
  })

  // Nowhere if it shows, the least that shows it if not, its start if it cannot fit.
  assert.equal(reveal(120, 160, 100, 200), 100)
  assert.equal(reveal(60, 100, 100, 200), 60)
  assert.equal(reveal(280, 340, 100, 200), 140)
  assert.equal(reveal(280, 340, 100, 200, 10), 150)
  assert.equal(reveal(250, 500, 100, 200), 250)
}

// `app.json`: what the schema lets through, and what macOS is told from it.
{
  assert.equal(slugOf('@acme/notes'), 'acme-notes')
  assert.equal(slugOf(undefined), 'app')

  assert.equal(
    wrong(
      {
        identifier: 'com.example.notes',
        macos: {
          infoPlist: {
            anything: [1, true],
          },
        },
        scheme: ['notes', 'notes-dev'],
      },
      schema
    ),
    undefined
  )
  assert.equal(
    wrong(
      {
        scheme: 'notes',
      },
      schema
    ),
    undefined
  )
  assert.match(
    wrong(
      {
        identifer: 'com.example.notes',
      },
      schema
    ) ?? '',
    /app\.json has no identifer/u
  )
  assert.match(
    wrong(
      {
        identifier: 'notes',
      },
      schema
    ) ?? '',
    /app\.json\.identifier cannot be "notes"/u
  )
  assert.match(
    wrong(
      {
        scheme: ['notes', 'My App'],
      },
      schema
    ) ?? '',
    /app\.json\.scheme\[1\] cannot be "My App"/u
  )
  assert.match(
    wrong(
      {
        macos: {
          category: 7,
        },
      },
      schema
    ) ?? '',
    /app\.json\.macos\.category must be string, not number/u
  )

  assert.equal(
    plist({
      'a<b': ['x & y', true, 2, 1.5],
    }),
    '<dict><key>a&#60;b</key><array><string>x &#38; y</string><true/><integer>2</integer><real>1.5</real></array></dict>'
  )

  const told = info(
    {
      identifier: 'com.example.notes',
      macos: {
        infoPlist: {
          CFBundleName: 'Other',
        },
      },
      name: 'Notes',
      scheme: ['notes'],
      slug: 'notes',
      version: '1.2',
    },
    'Notes'
  )

  // The build is the version unless it is given, and `infoPlist` has the last word.
  assert.equal(told.CFBundleVersion, '1.2')
  assert.equal(told.CFBundleName, 'Other')
  assert.deepEqual(told.CFBundleURLTypes, [
    {
      CFBundleURLName: 'com.example.notes',
      CFBundleURLSchemes: ['notes'],
    },
  ])
  assert.equal('CFBundleIconFile' in told, false)
}

console.log('react-gpui: all checks passed')

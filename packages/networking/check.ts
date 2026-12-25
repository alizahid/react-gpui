// `bun check.ts` checks the JavaScript half against a stand-in for the Rust one.

import assert from 'node:assert/strict'
import { isPlatformObject } from '@react-gpui/core/platform-objects'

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
  'EventTarget',
  'Event',
  'MessageEvent',
  'EventSource',
  'Blob',
  'File',
  'FileReader',
  'FormData',
  'WebSocket',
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

// The module's events, as the host sends a package's.
const emit = (event: string, payload: object) =>
  (
    globalThis as unknown as {
      __dispatch: (kind: string, payload: string) => void
    }
  ).__dispatch(
    'nativeEvent',
    JSON.stringify({
      event,
      module: 'networking',
      payload,
    })
  )

// A call reaches the host under the module's name: at once as `networking.<method>`, and one
// that is answered later as `native`, with the module and the method in what is sent.
Object.assign(globalThis, {
  __host(op: string, payload?: string) {
    const sent = payload === undefined ? undefined : JSON.parse(payload)
    const [method, given] =
      op === 'native' && sent.module === 'networking'
        ? [sent.method, sent.payload]
        : [op.replace('networking.', ''), sent]
    const answer = host[method]?.(given as never)

    return answer === undefined ? undefined : JSON.stringify(answer)
  },
})

await import('./src/setup')

const { File } = await import('./src/file')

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
    emit(name, [last().requestId, ...rest])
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

  // The event says which signal it was, where Redux Toolkit's timeout reads the reason from.
  const first = new AbortController()
  const either = AbortSignal.any([first.signal, new AbortController().signal])
  const heard: unknown[] = []

  either.addEventListener('abort', (event) => {
    heard.push((event.target as AbortSignal).reason)
  })
  first.abort('gone')
  assert.deepEqual(heard, ['gone'])
  // Core's `structuredClone` refuses it, by a mark that core and these classes share.
  assert(isPlatformObject(either))

  // What a FileReader refuses with is the app's own DOMException.
  const reader = new FileReader()
  const read = new Blob(['hi'])

  reader.readAsText(read)
  assert.throws(() => reader.readAsText(read), DOMException)
}

// An EventSource asks with fetch, says what it hears as it comes, and stops the request as
// it closes.
{
  const heard: unknown[] = []
  const source = new EventSource('https://example.com/events')

  source.onopen = () => heard.push('open')
  source.onmessage = (event) => {
    // What is heard is the event itself, of the classes an app has.
    assert(event instanceof MessageEvent && event instanceof Event)
    heard.push([event.data, event.lastEventId])
  }
  source.addEventListener('tick', (event) => heard.push(['tick', event.data]))
  await new Promise((resolve) => setTimeout(resolve, 5))

  const asked = requests.at(-1) as Sent

  assert.equal(asked.url, 'https://example.com/events')
  assert.equal(
    (asked.headers as Record<string, string>).Accept,
    'text/event-stream'
  )
  emit('didReceiveNetworkResponse', [
    asked.requestId,
    200,
    {
      'Content-Type': 'text/event-stream',
    },
    asked.url,
  ])

  for (const piece of ['id: 4\ndata: one\n\nevent: ti', 'ck\ndata: two\n\n']) {
    emit('didReceiveNetworkIncrementalData', [
      asked.requestId,
      new TextEncoder().encode(piece).toBase64(),
      0,
      -1,
    ])
  }

  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(heard, ['open', ['one', '4'], ['tick', 'two']])
  assert.equal(source.readyState, EventSource.OPEN)
  stopped.length = 0
  source.close()
  assert.equal(source.readyState, EventSource.CLOSED)
  assert.deepEqual(stopped, [asked.requestId])
}

// A socket goes to the host as React Native's native module would be told of one, and hears
// from it by that module's events.
{
  const tell = emit
  const last = () => sockets.at(-1) as (typeof sockets)[number]
  const heard: unknown[] = []
  const socket = new WebSocket('wss://example.com/live', ['a', 'b'], {
    headers: {
      authorization: 'x',
    },
  })
  const id = last()[1].socketId as number

  assert.deepEqual(last(), [
    'connect',
    {
      headers: {
        authorization: 'x',
      },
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

  tell('websocketOpen', {
    id,
    protocol: 'b',
  })
  assert.equal(socket.readyState, WebSocket.OPEN)
  assert.equal(socket.protocol, 'b')

  // Text goes as it is, bytes as base64, and a blob by the name the host keeps it under.
  socket.send('héllo')
  assert.deepEqual(last(), [
    'send',
    {
      socketId: id,
      text: 'héllo',
    },
  ])
  socket.send(Uint8Array.of(255, 0))
  assert.deepEqual(last(), [
    'send',
    {
      base64: '/wA=',
      socketId: id,
    },
  ])
  socket.send(new Blob(['hi']))
  assert.equal((last()[1].blob as Named).size, 2)

  // What is heard is given as it came: text, bytes, or a blob once those are asked for. What
  // another socket heard is not this one's.
  tell('websocketMessage', {
    data: 'héllo',
    id,
    type: 'text',
  })
  tell('websocketMessage', {
    data: 'other',
    id: id + 1,
    type: 'text',
  })
  tell('websocketMessage', {
    data: '/wA=',
    id,
    type: 'binary',
  })
  socket.binaryType = 'blob'
  assert.deepEqual(last(), [
    'blobs',
    {
      on: true,
      socketId: id,
    },
  ])
  kept.set('heard', Uint8Array.of(1, 2, 3))
  tell('websocketMessage', {
    data: {
      blobId: 'heard',
      offset: 0,
      size: 3,
    },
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
    {
      code: 4001,
      reason: 'done',
      socketId: id,
    },
  ])
  tell('websocketClosed', {
    code: 4001,
    id,
    reason: 'done',
  })
  assert.equal(socket.readyState, WebSocket.CLOSED)
  assert.deepEqual(heard[4], [4001, 'done'])

  // One that fails says so, then closes as one that was cut off.
  const failed = new WebSocket('ws://nowhere')
  const failures: unknown[] = []

  failed.onerror = (event) => failures.push(event.type)
  failed.onclose = (event) => failures.push(event.code)
  tell('websocketFailed', {
    id: last()[1].socketId,
    message: 'refused',
  })
  assert.deepEqual(failures, ['error', 1006])
}

console.log('networking: all checks passed')

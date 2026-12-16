// biome-ignore-all lint/correctness/noUndeclaredVariables: this file runs in Bun
// biome-ignore-all lint/performance/noAwaitInLoops: in order
// The local server the network checks talk to: `bun run server`.

const PORT = 4318
const hits = new Map<string, number>()

const text = (body: string, init?: ResponseInit) => new Response(body, init)
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** A body that comes in pieces, with a pause before each. */
function pieces(parts: string[], ms: number) {
  return new ReadableStream({
    async start(controller) {
      try {
        for (const part of parts) {
          await pause(ms)
          controller.enqueue(new TextEncoder().encode(part))
        }
        controller.close()
      } catch {
        // The reader went away.
      }
    },
  })
}

const routes: Record<
  string,
  (request: Request, url: URL) => Response | Promise<Response>
> = {
  '/json': () => Response.json({ hello: 'world', list: [1, 2, 3] }),
  '/echo': async (request) => {
    const body = await request.arrayBuffer()
    return Response.json({
      method: request.method,
      headers: Object.fromEntries(request.headers),
      size: body.byteLength,
      text: body.byteLength < 1000 ? new TextDecoder().decode(body) : '',
      sum: new Uint8Array(body).reduce((sum, byte) => sum + byte, 0),
    })
  },
  '/slow': async (_, url) => {
    await pause(Number(url.searchParams.get('ms') ?? 2000))
    return text('slow')
  },
  '/redirect': () =>
    new Response(null, { status: 302, headers: { location: '/json' } }),
  '/cookie/set': () =>
    text('ok', {
      headers: { 'set-cookie': 'session=abc; Path=/; HttpOnly' },
    }),
  '/cookie/read': (request) => text(request.headers.get('cookie') ?? ''),
  '/form': async (request) => {
    const form = await request.formData()
    const out: [string, string][] = []
    for (const [name, value] of form.entries()) {
      out.push([
        name,
        typeof value === 'string'
          ? value
          : `${value.name} ${value.type} ${await value.text()}`,
      ])
    }
    return Response.json(out)
  },
  '/multipart': () => {
    const form = new FormData()
    form.append('a', '1')
    return new Response(form)
  },
  '/big': (_, url) =>
    new Response(new Uint8Array(Number(url.searchParams.get('bytes'))).fill(7)),
  '/stream': () =>
    new Response(pieces(['one ', 'two ', 'three ', 'four'], 150)),
  '/gzip': () =>
    new Response(Bun.gzipSync('squeezed '.repeat(100)), {
      headers: { 'content-encoding': 'gzip', 'content-type': 'text/plain' },
    }),
  '/status': (_, url) =>
    text('nope', { status: Number(url.searchParams.get('code')) }),
  // Three events and then a dropped connection; a client that comes back says where it was.
  '/sse': (request) => {
    const last = request.headers.get('last-event-id')
    const auth = request.headers.get('authorization') ?? 'nobody'
    const events = last
      ? [`event: resumed\ndata: after ${last}\n\n`]
      : [
          'retry: 100\n\n',
          `id: 1\ndata: ${auth}\n\n`,
          'id: 2\ndata: line one\ndata: line two\n\n',
          'id: 3\nevent: custom\ndata: ☕\n\n',
        ]
    return new Response(pieces(events, 50), {
      headers: { 'content-type': 'text/event-stream' },
    })
  },
  /** Fails the first `fail` times it is asked with one `key`. */
  '/flaky': (_, url) => {
    const key = url.searchParams.get('key') ?? ''
    const count = (hits.get(key) ?? 0) + 1
    hits.set(key, count)
    return count > Number(url.searchParams.get('fail') ?? 0)
      ? Response.json({ count })
      : text('not yet', { status: 500 })
  },
}

Bun.serve({
  hostname: '127.0.0.1',
  port: PORT,
  fetch(request) {
    const url = new URL(request.url)
    const route = routes[url.pathname]
    return route ? route(request, url) : text('not found', { status: 404 })
  },
})

console.log(`server on http://127.0.0.1:${PORT}`)

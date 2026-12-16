// biome-ignore-all lint/performance/noAwaitInLoops: in order
// Everything tRPC is used for, tried once on launch against `bun run server`.

import { File as DiskFile } from '@react-gpui/networking'
import { storage } from '@react-gpui/storage'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  persistQueryClientRestore,
  persistQueryClientSave,
} from '@tanstack/react-query-persist-client'
import {
  createTRPCClient,
  httpBatchLink,
  httpBatchStreamLink,
  httpLink,
  httpSubscriptionLink,
  isTRPCClientError,
  retryLink,
} from '@trpc/client'
import {
  createTRPCOptionsProxy,
  useSubscription,
} from '@trpc/tanstack-react-query'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import {
  makeClient,
  makeWS,
  TRPCProvider,
  URL_HTTP,
  URL_WS,
  useTRPC,
} from './client'
import type { Checks } from './harness'
import { expect, failure, probe, sleep, until } from './harness'
import type { AppRouter } from './router'

const client = makeClient()
const single = createTRPCClient<AppRouter>({
  links: [httpLink({ url: URL_HTTP })],
})
const batched = createTRPCClient<AppRouter>({
  links: [httpBatchLink({ url: URL_HTTP })],
})

type Client = typeof client
type Input = Parameters<Client['ticks']['subscribe']>[0]
interface Tick {
  data: {
    n: number
    connection: number
    from: number
    auth: string
    pad: string
  }
  id: string
}

/** Subscribes, and keeps everything that happens. */
function listen(on: Client, input: Input) {
  const seen = {
    ticks: [] as Tick['data'][],
    ids: [] as string[],
    states: [] as string[],
    started: 0,
    done: false,
    error: undefined as Error | undefined,
  }
  const sub = on.ticks.subscribe(input, {
    onStarted: () => {
      seen.started += 1
    },
    onData: (event: Tick) => {
      seen.ticks.push(event.data)
      seen.ids.push(event.id)
    },
    onConnectionStateChange: (state) => seen.states.push(state.state),
    onComplete: () => {
      seen.done = true
    },
    onError: (error) => {
      seen.error = error
    },
  })

  return { seen, sub }
}

const numbers = (ticks: Tick['data'][]) => ticks.map((tick) => tick.n).join('')

/** Runs a subscription that breaks after two numbers, and must still get all five once. */
async function survives(
  on: Client,
  key: string,
  fault: NonNullable<Input['fault']>,
  says = true
) {
  const started = Date.now()
  const { seen, sub } = listen(on, { key, total: 5, fault })
  try {
    await until(
      () => seen.done || seen.error !== undefined,
      `the end, having ${numbers(seen.ticks)} (${seen.states.join(' ')})`,
      8000
    )
    expect(!seen.error, String(seen.error))
    expect(numbers(seen.ticks) === '12345', `got ${numbers(seen.ticks)}`)
    const resumed = seen.ticks.at(-1)
    expect(
      resumed?.connection === 2 && resumed.from === 2,
      `connection ${resumed?.connection} from ${resumed?.from}`
    )
    expect(
      !says ||
        seen.states.indexOf('connecting', seen.states.indexOf('pending')) > 0,
      `never said it was reconnecting: ${seen.states.join(' ')}`
    )
    return `resumed after id 2, all 5 once, ${Date.now() - started} ms`
  } finally {
    sub.unsubscribe()
  }
}

async function collect<T>(iterable: AsyncIterable<T>) {
  const out: [T, number][] = []
  const started = Date.now()
  for await (const value of iterable) {
    out.push([value, Date.now() - started])
  }
  return out
}

/** Two calls made together, the first one slow: when each came back. */
async function race(on: Client, tag: string) {
  const started = Date.now()
  const timed = async (ms: number) => {
    const out = await on.wait.query({ ms, tag: `${tag}${ms}` })
    return { ...out, at: Date.now() - started }
  }
  const [slow, fast] = await Promise.all([timed(700), timed(30)])
  expect(slow.request === fast.request, 'two requests, not one batch')
  return { slow, fast }
}

async function paramsOver(url: string) {
  const { client: ws, socket } = makeWS({
    url,
    connectionParams: () => ({ token: 'ws-token' }),
  })
  try {
    const out = await Promise.race([
      ws.who.query('me'),
      sleep(3000).then(() => {
        throw new Error('never connected')
      }),
    ])
    expect(out.auth === 'ws-token', out.auth)
    return 'the server saw the token'
  } finally {
    socket.close()
  }
}

// --- Components ---

function Root({
  queries,
  children,
}: {
  queries?: QueryClient
  children: ReactNode
}) {
  const [queryClient] = useState(() => queries ?? new QueryClient())
  return (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider queryClient={queryClient} trpcClient={client}>
        {children}
      </TRPCProvider>
    </QueryClientProvider>
  )
}

type Done = (detail: string | Error) => void

/** Runs a component's `step` after each render until it says what happened. */
function useReport(done: Done, step: () => string | undefined) {
  const reported = useRef(false)
  useEffect(() => {
    if (reported.current) {
      return
    }
    try {
      const detail = step()
      if (detail) {
        reported.current = true
        done(detail)
      }
    } catch (error) {
      reported.current = true
      done(error as Error)
    }
  })
}

function Invalidate({ done }: { done: Done }) {
  const trpc = useTRPC()
  const queries = useQueryClient()
  const list = useQuery(trpc.post.list.queryOptions())
  const add = useMutation(
    trpc.post.add.mutationOptions({
      onSuccess: () => queries.invalidateQueries(trpc.post.pathFilter()),
    })
  )

  useReport(done, () => {
    expect(!list.error, String(list.error))
    if (list.data && add.isIdle) {
      add.mutate({ title: 'Added' })
    }
    if (list.data?.[0]?.title === 'Added') {
      expect(add.data?.title === 'Added', 'no mutation result')
      return `the list refetched with post ${list.data[0].id}`
    }
  })

  return null
}

function Optimistic({ done }: { done: Done }) {
  const trpc = useTRPC()
  const queries = useQueryClient()
  const key = trpc.post.list.queryKey()
  const list = useQuery(trpc.post.list.queryOptions())
  const seen = useRef(false)
  const add = useMutation(
    trpc.post.add.mutationOptions({
      onMutate: async () => {
        await queries.cancelQueries({ queryKey: key })
        const before = queries.getQueryData(key)
        queries.setQueryData(key, (old) => [
          { id: 0, title: 'Guess' },
          ...(old ?? []),
        ])
        return { before }
      },
      onError: (_error, _input, context) =>
        queries.setQueryData(key, context?.before),
    })
  )

  useReport(done, () => {
    if (list.data && add.isIdle) {
      // Refused by the server, which wants a title.
      add.mutate({ title: '' })
    }
    seen.current ||= list.data?.[0]?.title === 'Guess'
    if (add.isError && seen.current && list.data?.[0]?.title !== 'Guess') {
      expect(add.error.data?.code === 'BAD_REQUEST', add.error.message)
      return 'shown at once, rolled back on BAD_REQUEST'
    }
  })

  return null
}

function Infinite({ done }: { done: Done }) {
  const trpc = useTRPC()
  const pages = useInfiniteQuery(
    trpc.post.page.infiniteQueryOptions(
      { limit: 10 },
      { getNextPageParam: (last) => last.nextCursor }
    )
  )

  useReport(done, () => {
    expect(!pages.error, String(pages.error))
    if (pages.data && pages.hasNextPage && !pages.isFetching) {
      pages.fetchNextPage()
    }
    if (pages.data && !pages.hasNextPage) {
      const ids = pages.data.pages.flatMap((page) =>
        page.items.map((p) => p.id)
      )
      expect(
        ids.every((id, index) => id === index + 1),
        ids.join()
      )
      expect(ids.length >= 23, `${ids.length} posts`)
      return `${pages.data.pages.length} pages, ${ids.length} posts in order`
    }
  })

  return null
}

function Streamed({ done }: { done: Done }) {
  const trpc = useTRPC()
  const query = useQuery(
    trpc.countdown.queryOptions({ from: 3, gap: 100, tag: 'hook' })
  )
  const seen = useRef<string[]>([])

  useReport(done, () => {
    expect(!query.error, String(query.error))
    const now = query.data?.join()
    if (now && seen.current.at(-1) !== now) {
      seen.current.push(now)
    }
    if (query.data?.length === 3 && !query.isFetching) {
      expect(seen.current.length === 3, `rendered ${seen.current.join(' | ')}`)
      return `rendered ${seen.current.join(' then ')}`
    }
  })

  return null
}

function Waiter({ tag }: { tag: string }) {
  const trpc = useTRPC()
  useQuery(
    trpc.wait.queryOptions(
      { ms: 3000, tag },
      { trpc: { abortOnUnmount: true } }
    )
  )
  return null
}

function Unmount({ done }: { done: Done }) {
  const [shown, setShown] = useState(true)

  useEffect(() => {
    const run = async () => {
      await sleep(200)
      setShown(false)
      await until(() => single.aborted.query('unmount'), 'the server to hear')
      done('the server saw the request aborted')
    }
    run().catch(done)
  }, [done])

  return shown ? <Waiter tag="unmount" /> : null
}

function Ticker({ done }: { done: Done }) {
  const trpc = useTRPC()
  const [enabled, setEnabled] = useState(true)
  const ticks = useSubscription(
    trpc.ticks.subscriptionOptions({ key: 'hook', total: 1000 }, { enabled })
  )
  const seen = useRef(new Set<string>())
  const n = ticks.data?.data.n ?? 0

  useReport(done, () => {
    expect(!ticks.error, String(ticks.error))
    seen.current.add(ticks.status)
    if (n >= 3 && enabled) {
      setEnabled(false)
    }
    if (!enabled && ticks.status === 'idle') {
      expect(
        seen.current.has('connecting') && seen.current.has('pending'),
        [...seen.current].join()
      )
      return `${[...seen.current].join(' -> ')}, data up to ${n || 3}`
    }
  })

  return null
}

const hook = (render: (done: Done) => ReactNode) => () =>
  probe((done) => <Root>{render(done)}</Root>)

// --- Checks ---

const asyncStorage = {
  getItem: (key: string) => storage.get<string>(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
}

/** Saves what one QueryClient fetched, and restores it into a new one. */
async function persisted(store: typeof asyncStorage | undefined) {
  const persister = createAsyncStoragePersister({
    storage: store,
    key: 'trpc-queries',
    throttleTime: 0,
  })
  const first = new QueryClient()
  const trpc = createTRPCOptionsProxy<AppRouter>({ client, queryClient: first })
  const options = trpc.who.queryOptions('kept')
  const data = await first.fetchQuery(options)
  await persistQueryClientSave({ queryClient: first, persister })
  await sleep(50)

  const second = new QueryClient()
  await persistQueryClientRestore({ queryClient: second, persister })
  const restored = second.getQueryData(options.queryKey)
  await persister.removeClient()
  expect(restored?.request === data.request, 'nothing was restored')
  return 'a new QueryClient has the data, with no request'
}

export const checks: Checks = {
  // --- Queries and mutations ---
  'query and mutation': async () => {
    await client.reset.mutate()
    const added = await client.post.add.mutate({ title: 'First' })
    const [top] = await client.post.list.query()
    expect(added.id === 24 && top?.title === 'First', JSON.stringify(top))
    return `post ${added.id} listed`
  },
  'mutation invalidates (hooks)': hook((done) => <Invalidate done={done} />),
  'optimistic update rolls back': hook((done) => <Optimistic done={done} />),
  'infinite query': hook((done) => <Infinite done={done} />),
  'options proxy without React': async () => {
    const queries = new QueryClient()
    const trpc = createTRPCOptionsProxy<AppRouter>({
      client,
      queryClient: queries,
    })
    const data = await queries.fetchQuery(trpc.who.queryOptions('proxy'))
    expect(data.input === 'proxy', data.input)
    expect(
      queries.getQueryData(trpc.who.queryKey('proxy'))?.input === 'proxy',
      'not cached under its key'
    )
    return 'fetched and cached'
  },

  // --- Batching ---
  'calls share one request': async () => {
    const out = await Promise.all(
      ['a', 'b', 'c'].map((x) => client.who.query(x))
    )
    expect(out.map((o) => o.input).join('') === 'abc', 'mixed up')
    expect(new Set(out.map((o) => o.request)).size === 1, 'not batched')
    return `3 calls, request ${out[0]?.request}`
  },
  'httpBatchLink waits for the slowest (control)': async () => {
    const { fast } = await race(batched, 'plain')
    expect(fast.at >= 650, `fast one after only ${fast.at} ms`)
    return `fast call took ${fast.at} ms`
  },
  'batch stream: each result as it finishes': async () => {
    const { slow, fast } = await race(client, 'stream')
    expect(
      fast.at < 400 && slow.at >= 650,
      `fast ${fast.at} ms, slow ${slow.at} ms`
    )
    return `fast ${fast.at} ms, slow ${slow.at} ms, one request`
  },
  'batch stream: async generator': async () => {
    const out = await collect(
      await client.countdown.query({ from: 4, gap: 150, tag: 'gen' })
    )
    const times = out.map(([, at]) => at)
    expect(out.map(([n]) => n).join('') === '4321', 'wrong values')
    expect(
      (times[3] ?? 0) - (times[0] ?? 0) > 300,
      `all at once: ${times.join()}`
    )
    return `4 values at ${times.join(', ')} ms`
  },
  'generator query renders as it grows': hook((done) => (
    <Streamed done={done} />
  )),

  // --- Cancel ---
  'cancel a query': async () => {
    const abort = new AbortController()
    const promise = single.wait.query(
      { ms: 3000, tag: 'cancel' },
      { signal: abort.signal }
    )
    setTimeout(() => abort.abort(), 100)
    const error = await failure(promise)
    expect(
      isTRPCClientError(error) && error.cause?.name === 'AbortError',
      `${error.name}: ${error.message}, cause ${(error.cause as Error)?.name}`
    )
    await until(() => single.aborted.query('cancel'), 'the server to hear')
    return 'AbortError here, aborted on the server'
  },
  'cancel a whole batch': async () => {
    const abort = new AbortController()
    const both = ['batch1', 'batch2'].map((tag) =>
      failure(client.wait.query({ ms: 3000, tag }, { signal: abort.signal }))
    )
    setTimeout(() => abort.abort(), 100)
    await Promise.all(both)
    await until(
      async () =>
        (await single.aborted.query('batch1')) &&
        (await single.aborted.query('batch2')),
      'the server to hear'
    )
    return 'both rejected, both aborted on the server'
  },
  'cancel a stream midway': async () => {
    const abort = new AbortController()
    const got: number[] = []
    const stream = await client.countdown.query(
      { from: 50, gap: 60, tag: 'midway' },
      { signal: abort.signal }
    )
    const read = async () => {
      for await (const n of stream) {
        got.push(n)
        if (got.length === 2) {
          abort.abort()
        }
      }
    }
    await failure(read())
    await until(() => single.aborted.query('midway'), 'the server to hear')
    expect(got.length < 4, `${got.length} values`)
    return `stopped after ${got.length} values, server too`
  },
  'unmount aborts (abortOnUnmount)': hook((done) => <Unmount done={done} />),

  // --- Errors ---
  'errors carry code and status': async () => {
    const error = await failure(client.fail.query('NOT_FOUND'))
    expect(isTRPCClientError<AppRouter>(error), 'not a TRPCClientError')
    expect(error.data?.code === 'NOT_FOUND', String(error.data?.code))
    expect(error.data.httpStatus === 404, String(error.data.httpStatus))
    expect(error.message === 'it is NOT_FOUND', error.message)
    return 'NOT_FOUND 404'
  },
  'one failure in a batch stays its own': async () => {
    const [bad, good] = await Promise.allSettled([
      client.fail.query('CONFLICT'),
      client.who.query('fine'),
    ])
    expect(bad.status === 'rejected', 'it did not fail')
    expect(good.status === 'fulfilled', 'the other one failed too')
    return 'CONFLICT rejected, the other resolved'
  },
  'zod issues via errorFormatter': async () => {
    const error = await failure(client.post.add.mutate({ title: '' }))
    expect(isTRPCClientError<AppRouter>(error), 'not a TRPCClientError')
    expect(error.data?.fields?.[0] === 'title', JSON.stringify(error.data))
    return 'BAD_REQUEST naming the field'
  },
  'network down': async () => {
    const down = createTRPCClient<AppRouter>({
      links: [httpBatchStreamLink({ url: 'http://127.0.0.1:1/trpc' })],
    })
    const error = await failure(down.who.query('x'))
    expect(isTRPCClientError(error) && error.cause, error.message)
    return error.message.slice(0, 60)
  },
  retryLink: async () => {
    const retrying = createTRPCClient<AppRouter>({
      links: [
        retryLink({ retry: (opts) => opts.attempts < 3 }),
        httpLink({ url: URL_HTTP }),
      ],
    })
    const attempts = await retrying.flaky.query({ key: 'link', fail: 2 })
    expect(attempts === 3, `${attempts} attempts`)
    return 'third attempt answered'
  },
  'TanStack retries': async () => {
    const queries = new QueryClient()
    const trpc = createTRPCOptionsProxy<AppRouter>({
      client,
      queryClient: queries,
    })
    const attempts = await queries.fetchQuery(
      trpc.flaky.queryOptions(
        { key: 'query', fail: 2 },
        { retry: 3, retryDelay: 20 }
      )
    )
    expect(attempts === 3, `${attempts} attempts`)
    return 'third attempt answered'
  },

  // --- Large payloads ---
  '5 MB result, httpLink': async () => {
    const started = Date.now()
    const text = await single.big.query(5_000_000)
    expect(
      text.length === 5_000_000 && text.endsWith('abcdef'),
      `${text.length}`
    )
    return `${Date.now() - started} ms`
  },
  '5 MB result, batch stream': async () => {
    const started = Date.now()
    const text = await client.big.query(5_000_000)
    expect(
      text.length === 5_000_000 && text.endsWith('abcdef'),
      `${text.length}`
    )
    return `${Date.now() - started} ms`
  },
  '2 MB input': async () => {
    const length = await client.size.mutate('x'.repeat(2_000_000))
    expect(length === 2_000_000, `${length}`)
    return `${length} characters`
  },

  // --- Files ---
  'FormData with a File': async () => {
    const form = new FormData()
    form.append('name', 'ali ☕')
    form.append(
      'file',
      new File(['in memory'], 'a.txt', { type: 'text/plain' })
    )
    const out = JSON.stringify(await client.form.mutate(form))
    expect(out.includes('ali ☕') && out.includes('in memory'), out)
    expect(out.includes('a.txt text/plain'), out)
    return out
  },
  'FormData with a file from disk': async () => {
    const form = new FormData()
    form.append('file', new DiskFile('assets/note.txt'))
    const out = JSON.stringify(await client.form.mutate(form))
    expect(out.includes('note.txt') && out.includes('read from disk ☕'), out)
    return out
  },
  'octet input: Uint8Array': async () => {
    const bytes = new Uint8Array(1_000_000).fill(3)
    const out = await client.bytes.mutate(bytes)
    expect(out.size === 1_000_000 && out.sum === 3_000_000, JSON.stringify(out))
    return `${out.size} bytes`
  },
  'octet input: Blob': async () => {
    const out = await client.bytes.mutate(new Blob(['abc']))
    expect(out.size === 3 && out.sum === 294, JSON.stringify(out))
    return `${out.size} bytes`
  },
  'octet input: file from disk': async () => {
    const out = await client.bytes.mutate(new DiskFile('assets/note.txt'))
    expect(out.size === 19, JSON.stringify(out))
    return `${out.size} bytes`
  },

  // --- Subscriptions over SSE ---
  'SSE: data, ids and completion': async () => {
    const { seen, sub } = listen(client, { key: 'sse', total: 4 })
    await until(() => seen.done, 'completion')
    sub.unsubscribe()
    expect(numbers(seen.ticks) === '1234', numbers(seen.ticks))
    expect(seen.ids.join('') === '1234', seen.ids.join())
    expect(seen.started === 1, `started ${seen.started} times`)
    return '4 events, then stopped'
  },
  'SSE: events arrive as they are sent': async () => {
    const times: number[] = []
    const sub = client.ticks.subscribe(
      { key: 'times', total: 4, gap: 150 },
      { onData: () => times.push(Date.now()) }
    )
    await until(() => times.length === 4, '4 events')
    sub.unsubscribe()
    const spread = (times[3] ?? 0) - (times[0] ?? 0)
    expect(spread > 300, `all within ${spread} ms`)
    return `spread over ${spread} ms`
  },
  'SSE: resumes after a dropped connection': () =>
    survives(client, 'drop', 'drop'),
  'SSE: resumes after a silent connection': () =>
    survives(client, 'stall', 'stall'),
  'SSE: resumes after a server error': () => survives(client, 'error', 'error'),
  'SSE: FORBIDDEN ends it': async () => {
    const { seen, sub } = listen(client, {
      key: 'forbid',
      total: 5,
      fault: 'forbid',
    })
    await until(() => seen.error !== undefined, 'an error')
    sub.unsubscribe()
    expect(
      isTRPCClientError<AppRouter>(seen.error) &&
        seen.error.data?.code === 'FORBIDDEN',
      String(seen.error)
    )
    return `after ${seen.ticks.length} events: ${seen.error.message}`
  },
  'SSE: unsubscribe reaches the server': async () => {
    const { seen, sub } = listen(client, { key: 'stop', total: 1000 })
    await until(() => seen.ticks.length >= 2, 'events')
    sub.unsubscribe()
    const count = seen.ticks.length
    await until(
      async () => !(await single.running.query('stop')),
      'the server to stop'
    )
    expect(seen.ticks.length === count, 'events after unsubscribe')
    return 'no more events, and the generator ended'
  },
  'SSE: connectionParams': async () => {
    const authed = createTRPCClient<AppRouter>({
      links: [
        httpSubscriptionLink({
          url: URL_HTTP,
          connectionParams: () => ({ token: 'param-token' }),
        }),
      ],
    })
    const { seen, sub } = listen(authed, { key: 'params', total: 1 })
    await until(() => seen.done, 'completion')
    sub.unsubscribe()
    expect(seen.ticks[0]?.auth === 'param-token', String(seen.ticks[0]?.auth))
    return 'the server saw the token'
  },
  'SSE: headers through eventSourceOptions': async () => {
    const authed = createTRPCClient<AppRouter>({
      links: [
        httpSubscriptionLink({
          url: URL_HTTP,
          eventSourceOptions: {
            fetch: (url: string | URL, init?: object) =>
              fetch(url, {
                ...init,
                headers: {
                  ...(init as { headers?: Record<string, string> })?.headers,
                  authorization: 'header-token',
                },
              }),
          } as never,
        }),
      ],
    })
    const { seen, sub } = listen(authed, { key: 'headers', total: 1 })
    await until(() => seen.done, 'completion')
    sub.unsubscribe()
    expect(seen.ticks[0]?.auth === 'header-token', String(seen.ticks[0]?.auth))
    return 'the server saw the header'
  },
  'SSE: 1 MB events': async () => {
    const { seen, sub } = listen(client, {
      key: 'big',
      total: 3,
      pad: 1_000_000,
    })
    await until(() => seen.done, 'completion', 8000)
    sub.unsubscribe()
    expect(
      seen.ticks.length === 3 &&
        seen.ticks.every((t) => t.pad === 'é☕'.repeat(500_000)),
      'damaged'
    )
    return '3 events of 1M characters, intact'
  },
  useSubscription: hook((done) => <Ticker done={done} />),

  // --- WebSocket ---
  'WS: queries and mutations': async () => {
    const { client: ws, socket } = makeWS()
    try {
      const [a, b] = await Promise.all([ws.who.query('a'), ws.who.query('b')])
      expect(a.via === 'ws' && b.input === 'b', JSON.stringify(a))
      const error = await failure(ws.fail.query('UNAUTHORIZED'))
      expect(error.message === 'it is UNAUTHORIZED', error.message)
      return 'answered over one socket'
    } finally {
      await socket.close()
    }
  },
  'WS: subscription and unsubscribe': async () => {
    const { client: ws, socket } = makeWS()
    try {
      const { seen, sub } = listen(ws, { key: 'wsstop', total: 1000 })
      await until(() => seen.ticks.length >= 3, 'events')
      sub.unsubscribe()
      await until(
        async () => !(await single.running.query('wsstop')),
        'the server to stop'
      )
      return `${seen.ticks.length} events, then the generator ended`
    } finally {
      await socket.close()
    }
  },
  // Without a path, the host writes `GET ?connectionParams=1` as the request line.
  'WS: connectionParams, default URL': () => paramsOver(URL_WS),
  'WS: connectionParams, URL ending in /': () => paramsOver(`${URL_WS}/`),
  'WS: resumes after a dropped connection': async () => {
    const { client: ws, socket } = makeWS()
    try {
      return await survives(ws, 'wsdrop', 'drop')
    } finally {
      await socket.close()
    }
  },
  'WS: keepAlive finds a silent connection': async () => {
    const { client: ws, socket } = makeWS({
      keepAlive: { enabled: true, intervalMs: 300, pongTimeoutMs: 300 },
    })
    try {
      return await survives(ws, 'wsstall', 'stall')
    } finally {
      await socket.close()
    }
  },
  'WS: server says reconnect': async () => {
    const { client: ws, socket } = makeWS()
    try {
      // The old socket serves until the new one opens, so it may not say it is reconnecting.
      return await survives(ws, 'wsrestart', 'restart', false)
    } finally {
      await socket.close()
    }
  },
  'WS: lazy connection closes and reopens': async () => {
    let opened = 0
    let closed = 0
    const { client: ws, socket } = makeWS({
      lazy: { enabled: true, closeMs: 100 },
      onOpen: () => {
        opened += 1
      },
      onClose: () => {
        closed += 1
      },
    })
    try {
      await sleep(150)
      expect(opened === 0, 'connected before it was needed')
      await ws.who.query('a')
      await until(() => closed === 1, 'it to close')
      await ws.who.query('b')
      expect(Number(opened) === 2, `opened ${opened} times`)
      return 'opened on demand, closed when idle, opened again'
    } finally {
      await socket.close()
    }
  },
  'WS: 5 MB result': async () => {
    const { client: ws, socket } = makeWS()
    try {
      const started = Date.now()
      const text = await ws.big.query(5_000_000)
      expect(text.length === 5_000_000, `${text.length}`)
      return `${Date.now() - started} ms`
    } finally {
      await socket.close()
    }
  },

  // --- Persistence and TanStack's environment ---
  'persist: web default (window.localStorage)': () =>
    persisted(
      (globalThis as unknown as { localStorage?: typeof asyncStorage })
        .localStorage
    ),
  'persist: @react-gpui/storage': () => persisted(asyncStorage),
  'refetch on focus/reconnect: default': () => {
    // TanStack listens on `window` for `visibilitychange`, `online` and `offline`.
    const { addEventListener } = globalThis as { addEventListener?: unknown }
    expect(
      typeof addEventListener === 'function',
      'window has no events, so focusManager and onlineManager never fire'
    )
    return Promise.resolve('window has events')
  },
  'refetch on focus: told by hand': async () => {
    const queries = new QueryClient()
    const trpc = createTRPCOptionsProxy<AppRouter>({
      client,
      queryClient: queries,
    })
    queries.mount()
    try {
      let fetched = 0
      const options = trpc.who.queryOptions('focus')
      await queries.fetchQuery(options)
      const unsubscribe = queries.getQueryCache().subscribe((event) => {
        if (event.type === 'updated' && event.action.type === 'success') {
          fetched += 1
        }
      })
      // An observer, as a mounted `useQuery` is.
      const { QueryObserver } = await import('@tanstack/react-query')
      const stop = new QueryObserver(queries, {
        ...options,
        staleTime: 0,
        refetchOnMount: false,
      }).subscribe(() => undefined)
      focusManager.setFocused(false)
      focusManager.setFocused(true)
      await until(() => fetched > 0, 'a refetch')
      stop()
      unsubscribe()
      return 'focusManager.setFocused(true) refetched'
    } finally {
      focusManager.setFocused(undefined)
      queries.unmount()
    }
  },
}

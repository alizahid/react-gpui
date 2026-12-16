// biome-ignore-all lint/correctness/useExhaustiveDependencies: a check effect runs on what it watches
// biome-ignore-all lint/suspicious/useAwait: what a check or a storage gives is a promise
// biome-ignore-all lint/style/useDefaultParameterLast: urql calls the handler with these
// biome-ignore-all lint/style/useDestructuring: the first of a list, by its place
// urql, set up as its docs do it: the document cache or Graphcache, fetchExchange, and
// subscriptionExchange with graphql-ws. SSE is tried both as urql does it itself
// (`fetchSubscriptions`) and with graphql-sse.

import { Text } from '@react-gpui/core'
import { File as DiskFile } from '@react-gpui/networking'
import { storage } from '@react-gpui/storage'
import {
  cacheExchange as graphcache,
  offlineExchange,
} from '@urql/exchange-graphcache'
import { makeDefaultStorage } from '@urql/exchange-graphcache/default-storage'
import { relayPagination } from '@urql/exchange-graphcache/extras'
import { createClient as createSseClient } from 'graphql-sse'
import { createClient as createWsClient } from 'graphql-ws'
import type { ReactNode } from 'react'
import { Suspense, useEffect, useRef } from 'react'
import type {
  CombinedError,
  Exchange,
  OperationResult,
  TypedDocumentNode,
} from 'urql'
import {
  Client,
  cacheExchange,
  fetchExchange,
  gql,
  Provider,
  subscriptionExchange,
  useMutation,
  useQuery,
  useSubscription,
} from 'urql'
import type { Page, Todo } from './documents'
import * as doc from './documents'
import type { Checks } from './harness'
import {
  count,
  drop,
  expect,
  HTTP,
  probe,
  SERVER,
  sleep,
  until,
  WS,
} from './harness'
import note from './note.svg'

type Vars = Record<string, unknown>
const q = <D, V extends Vars = Vars>(source: string) =>
  gql(source) as TypedDocumentNode<D, V>

export const TODOS = q<{ todos: Todo[] }, { list: string }>(doc.TODOS)
export const PAGE = q<
  Page,
  { after?: string | null; first: number; list: string }
>(doc.PAGE)
export const ADD = q<{ addTodo: Todo }, { list: string; title: string }>(
  doc.ADD
)
export const SET_DONE = q<
  { setDone: Todo },
  { done: boolean; id: string; ms?: number }
>(doc.SET_DONE)
export const TICKS = q<{ ticks: number }, { key: string }>(doc.TICKS)
const SLOW = q<{ slow: string }, { key: string; ms: number }>(doc.SLOW)
const COUNTDOWN = q<{ countdown: number }, { from: number }>(doc.COUNTDOWN)
const WHOAMI = q<{ whoami: string }>(doc.WHOAMI)
const FAIL = q<{ fail: string | null }>(doc.FAIL)
const PARTIAL = q<{ partial: { bad: string | null; good: string } }>(
  doc.PARTIAL
)
const BIG = q<{ big: Todo[] }, { count: number }>(doc.BIG)
const UPLOAD = q<{ upload: string }, { file: unknown }>(doc.UPLOAD)

export const normalized = () =>
  graphcache({
    keys: {
      PageInfo: () => null,
      TodoConnection: () => null,
      TodoEdge: () => null,
    },
    optimistic: {
      setDone: ({ id, done }) => ({ __typename: 'Todo', done, id }),
    },
    resolvers: { Query: { page: relayPagination() } },
    updates: {
      Mutation: {
        addTodo: (result, args, cache) => {
          cache.updateQuery(
            { query: TODOS, variables: { list: args.list as string } },
            (old) =>
              old ? { todos: [...old.todos, result.addTodo as Todo] } : old
          )
        },
      },
    },
  })

export function createUrql({
  url = HTTP,
  cache = cacheExchange as Exchange,
  transport = 'ws' as 'fetch' | 'sse' | 'ws',
  token = 'urql-token',
  suspense = false,
} = {}) {
  const exchanges = [cache]
  if (transport === 'ws') {
    const ws = createWsClient({
      connectionParams: { authorization: token },
      url: WS,
    })
    exchanges.push(
      fetchExchange,
      subscriptionExchange({
        forwardSubscription: (request) => ({
          subscribe: (sink) => ({
            unsubscribe: ws.subscribe(
              { ...request, query: request.query ?? '' },
              sink
            ),
          }),
        }),
      })
    )
  } else if (transport === 'sse') {
    const sse = createSseClient({
      headers: { authorization: token },
      url: HTTP,
    })
    exchanges.push(
      fetchExchange,
      subscriptionExchange({
        forwardSubscription: (request) => ({
          subscribe: (sink) => ({
            unsubscribe: sse.subscribe(
              { ...request, query: request.query ?? '' },
              sink
            ),
          }),
        }),
      })
    )
  } else {
    exchanges.push(fetchExchange)
  }
  return new Client({
    exchanges,
    fetchOptions: { headers: { authorization: token } },
    fetchSubscriptions: transport === 'fetch',
    preferGetMethod: false,
    suspense,
    url,
  })
}

export const urql = createUrql({ cache: normalized() })

function listen<D, V extends Vars>(
  client: Client,
  query: TypedDocumentNode<D, V>,
  variables?: V
) {
  const seen: D[] = []
  const errors: CombinedError[] = []
  let completed = false
  const subscription = client
    .subscription(query, variables as V)
    .subscribe((result) => {
      if (result.error) {
        errors.push(result.error)
      } else if (result.data) {
        seen.push(result.data)
      }
      if (!(result.hasNext || result.stale)) {
        completed = true
      }
    })
  return { completed: () => completed, errors, seen, subscription }
}

async function reconnects(client: Client, key: string, clean = false) {
  const { seen, errors, subscription } = listen(client, TICKS, { key })
  try {
    await until(() => seen.length >= 3, 'three ticks')
    expect((await drop(clean)) > 0, 'nothing was dropped')
    // The server counts from 1 again for a new subscription.
    await until(
      () => seen.filter((each) => each.ticks === 1).length >= 2,
      `ticks after the drop (errors: ${errors.join()})`,
      10_000
    )
    return `resubscribed, ${seen.length} ticks`
  } finally {
    subscription.unsubscribe()
  }
}

/** The latest of what a query has said, as it changes. */
function watch<D, V extends Vars>(
  client: Client,
  query: TypedDocumentNode<D, V>,
  variables: V
) {
  const held: { last?: OperationResult<D> } = {}
  const subscription = client.query(query, variables).subscribe((result) => {
    held.last = result
  })
  return { held, subscription }
}

const names = {
  fetch: 'urql sse (built in)',
  sse: 'urql sse (graphql-sse)',
  ws: 'urql ws',
}

function transportChecks(transport: 'fetch' | 'sse' | 'ws'): Checks {
  const name = names[transport]
  const client = () => createUrql({ transport })
  const checks: Checks = {
    [`${name}: subscription runs to completion`]: async () => {
      const { seen, completed, errors } = listen(client(), COUNTDOWN, {
        from: 3,
      })
      await until(completed, `complete ${errors.join()}`)
      const values = seen.map((each) => each.countdown).join()
      expect(values.startsWith('3,2,1,0'), `${values} ${errors.join()}`)
      return values
    },
    [`${name}: auth reaches the server`]: async () => {
      const { seen, errors } = listen(
        client(),
        q<{ whoami: string }>(doc.WHOAMI_STREAM)
      )
      await until(() => seen.length, `a value ${errors.join()}`)
      expect(seen[0].whoami === 'urql-token', seen[0].whoami)
      return seen[0].whoami
    },
    [`${name}: unsubscribe stops the server`]: async () => {
      const key = `urql-${transport}-cancel`
      const { seen, subscription, errors } = listen(client(), TICKS, { key })
      await until(() => seen.length >= 2, `two ticks ${errors.join()}`)
      expect((await count(`open:${key}`)) === 1, 'not open on the server')
      subscription.unsubscribe()
      await until(
        async () => (await count(`open:${key}`)) === 0,
        'server closed'
      )
      return `closed after ${seen.length} ticks`
    },
    [`${name}: a failing stream reports its error`]: async () => {
      const { errors } = listen(client(), q<{ failing: number }>(doc.FAILING))
      await until(() => errors.length, 'an error')
      expect(errors[0].message.includes('the stream broke'), errors[0].message)
      return errors[0].message
    },
  }
  if (transport === 'fetch') {
    // urql's own SSE has no retry, in a browser too: what counts is that it says so.
    checks[`${name}: a dropped stream is reported`] = async () => {
      const { seen, errors, subscription } = listen(client(), TICKS, {
        key: 'urql-fetch-drop',
      })
      await until(() => seen.length >= 3, 'three ticks')
      expect((await drop()) > 0, 'nothing was dropped')
      await until(() => errors.length, 'an error for the drop')
      subscription.unsubscribe()
      return errors[0].message
    }
  } else if (transport === 'sse') {
    checks[`${name}: reconnects after the server drops it`] = () =>
      reconnects(client(), 'urql-sse-drop')
  } else {
    checks[`${name}: reconnects after a close frame (1012), default options`] =
      () => reconnects(client(), 'urql-ws-restart', true)
    checks[`${name}: reconnects after a lost connection, default options`] =
      () => reconnects(client(), 'urql-ws-drop')
  }
  return checks
}

/** Graphcache's offline support, over `@react-gpui/storage`. */
const kept = () => ({
  onOnline: () => undefined,
  // Without these two, offlineExchange quietly keeps nothing.
  readMetadata: async () => storage.get<never[]>('urql-meta') ?? [],
  writeMetadata: (requests: unknown[]) => storage.set('urql-meta', requests),
  readData: async () =>
    storage.get<Record<string, string | undefined>>('urql-cache') ?? {},
  writeData: async (delta: Record<string, string | undefined>) => {
    storage.set('urql-cache', {
      ...storage.get<object>('urql-cache'),
      ...delta,
    })
  },
})

async function persisted(
  adapter: () => Parameters<typeof offlineExchange>[0]['storage']
) {
  const variables = { list: 'urql_persist' }
  const first = createUrql({ cache: offlineExchange({ storage: adapter() }) })
  const sent = await first.query(TODOS, variables).toPromise()
  expect(sent.data, String(sent.error))
  // Graphcache writes what changed after the answer has been given.
  await sleep(300)
  const second = createUrql({
    cache: offlineExchange({ storage: adapter() }),
    url: `${SERVER}/broken`,
  })
  const { data, error } = await second
    .query(TODOS, variables, { requestPolicy: 'cache-first' })
    .toPromise()
  expect(
    data?.todos.length === 7,
    `restored ${data?.todos.length}: ${error?.message}`
  )
  return '7 todos with no server'
}

type Done = (detail: string | Error) => void

function UseQuery({ done }: { done: Done }) {
  const [{ data, error, fetching }] = useQuery({
    query: TODOS,
    variables: { list: 'urql_hook' },
  })
  const [, add] = useMutation(ADD)
  const loaded = useRef(false)
  useEffect(() => {
    if (error) {
      done(error)
    }
    if (data?.todos.length === 7 && !loaded.current) {
      loaded.current = true
      add({ list: 'urql_hook', title: 'from a hook' })
    }
    if (data?.todos.length === 8) {
      done('loaded 7, mutated, refetched 8')
    }
  }, [data, error])
  return <Text>{fetching ? 'loading' : `useQuery: ${data?.todos.length}`}</Text>
}

function UseSubscription({ done }: { done: Done }) {
  // urql hands the handler the last value once more as a subscription completes.
  const [{ data, error }] = useSubscription(
    { query: COUNTDOWN, variables: { from: 3 } },
    (all: number[] = [], next) =>
      all.at(-1) === next.countdown ? all : [...all, next.countdown]
  )
  useEffect(() => {
    if (error) {
      done(error)
    }
    if (data?.at(-1) === 0) {
      done(data.join() === '3,2,1,0' ? data.join() : new Error(data.join()))
    }
  }, [data, error])
  return <Text>{`useSubscription: ${data?.join(' ') ?? '…'}`}</Text>
}

function Read({
  done,
  suspended,
}: {
  done: Done
  suspended: { current: boolean }
}) {
  const [{ data }] = useQuery({
    query: TODOS,
    variables: { list: 'urql_suspense' },
  })
  useEffect(() => {
    done(
      suspended.current && data?.todos.length === 7
        ? 'fallback, then 7 todos'
        : new Error(`suspended ${suspended.current}, ${data?.todos.length}`)
    )
  }, [data])
  return <Text>{`suspense useQuery: ${data?.todos.length}`}</Text>
}

function Fallback({ onShow }: { onShow: () => void }) {
  useEffect(onShow, [])
  return <Text>suspended</Text>
}

function Suspending({ done }: { done: Done }) {
  const suspended = useRef(false)
  return (
    <Suspense
      fallback={
        <Fallback
          onShow={() => {
            suspended.current = true
          }}
        />
      }
    >
      <Read done={done} suspended={suspended} />
    </Suspense>
  )
}

const hook =
  (
    node: (done: Done) => ReactNode,
    options?: Parameters<typeof createUrql>[0]
  ) =>
  () => {
    const client = createUrql(options)
    return probe((done) => <Provider value={client}>{node(done)}</Provider>)
  }

export const urqlChecks: Checks = {
  'urql: query, then a document cache hit': async () => {
    const client = createUrql()
    const variables = { list: 'urql_query' }
    const { data } = await client.query(TODOS, variables).toPromise()
    await client.query(TODOS, variables).toPromise()
    const asked = await count('todos:urql_query')
    expect(
      data?.todos.length === 7 && asked === 1,
      `${data?.todos.length} todos, asked ${asked} times`
    )
    return '7 todos, one request for two queries'
  },
  'urql: headers in fetchOptions': async () => {
    const { data, error } = await createUrql().query(WHOAMI, {}).toPromise()
    expect(data?.whoami === 'urql-token', String(error ?? data?.whoami))
    return data.whoami
  },
  'urql: a mutation refetches what it touched (document cache)': async () => {
    const client = createUrql()
    const variables = { list: 'urql_mutate' }
    const { held, subscription } = watch(client, TODOS, variables)
    await until(() => held.last?.data, 'the list')
    await client.mutation(ADD, { ...variables, title: 'added' }).toPromise()
    await until(() => held.last?.data?.todos.length === 8, 'the refetch')
    subscription.unsubscribe()
    return '7 then 8'
  },
  'urql: Graphcache updates and optimistic results': async () => {
    const client = createUrql({ cache: normalized() })
    const variables = { list: 'urql_graph' }
    const { held, subscription } = watch(client, TODOS, variables)
    await until(() => held.last?.data, 'the list')
    const sent = client
      .mutation(SET_DONE, { done: true, id: 'urql_graph:1', ms: 400 })
      .toPromise()
    await until(
      () => held.last?.data?.todos[0].done,
      'the optimistic result',
      300
    )
    expect((await sent).data, 'mutation failed')
    await client.mutation(ADD, { ...variables, title: 'added' }).toPromise()
    await until(
      () => held.last?.data?.todos.at(-1)?.title === 'added',
      'the update'
    )
    const refused = client
      .mutation(SET_DONE, { done: false, id: 'urql_graph:99', ms: 100 })
      .toPromise()
    expect((await refused).error, 'the refused mutation had no error')
    const asked = await count('todos:urql_graph')
    subscription.unsubscribe()
    expect(asked === 1, `asked ${asked} times`)
    return 'optimistic, then added, with one list request'
  },
  'urql: pagination with relayPagination': async () => {
    const client = createUrql({ cache: normalized() })
    const list = 'urql_page'
    let after: string | null = null
    let edges: Page['page']['edges'] = []
    for (let page = 0; page < 3; page += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: a page at a time
      const { data, error }: OperationResult<Page> = await client
        .query(PAGE, { after, first: 3, list })
        .toPromise()
      expect(data, String(error))
      after = data.page.pageInfo.endCursor
      edges = data.page.edges
    }
    const ids = new Set(edges.map((edge) => edge.node.id))
    expect(edges.length === 7 && ids.size === 7, `${edges.length} edges`)
    return '3 + 3 + 1 merged into 7'
  },
  'urql: GraphQL errors': async () => {
    const { error } = await createUrql().query(FAIL, {}).toPromise()
    const code = error?.graphQLErrors[0]?.extensions?.code
    expect(code === 'ASKED', String(error))
    return `CombinedError, code ${code}`
  },
  'urql: partial data beside errors': async () => {
    const { data, error } = await createUrql().query(PARTIAL, {}).toPromise()
    expect(
      data?.partial.good === 'here' && data.partial.bad === null && error,
      JSON.stringify(data)
    )
    return `${data.partial.good}, and ${error.message}`
  },
  'urql: an HTTP 500 is a networkError': async () => {
    const { error } = await createUrql({ url: `${SERVER}/broken` })
      .query(WHOAMI, {})
      .toPromise()
    expect(error?.networkError && error.response.status === 500, String(error))
    return `${error.response.status} ${error.message}`
  },
  'urql: a server that is not there': async () => {
    const { error } = await createUrql({ url: 'http://127.0.0.1:1/graphql' })
      .query(WHOAMI, {})
      .toPromise()
    expect(error?.networkError, String(error))
    return error.message
  },
  'urql: teardown aborts the request': async () => {
    const { subscription } = watch(createUrql(), SLOW, {
      key: 'urql-teardown',
      ms: 3000,
    })
    await until(
      async () => (await count('started:urql-teardown')) === 1,
      'the request'
    )
    subscription.unsubscribe()
    await until(
      async () => (await count('aborted:urql-teardown')) === 1,
      'the server seeing the abort',
      2000
    )
    return 'the server saw it'
  },
  'urql: 20,000 objects': async () => {
    const start = performance.now()
    const { data, error } = await createUrql()
      .query(BIG, { count: 20_000 })
      .toPromise()
    const ms = Math.round(performance.now() - start)
    expect(
      data?.big.length === 20_000 &&
        data.big[19_999].title.includes('☕ 19999'),
      String(error)
    )
    return `${ms} ms`
  },
  'urql: 5,000 objects through Graphcache': async () => {
    const start = performance.now()
    const { data, error } = await createUrql({ cache: normalized() })
      .query(BIG, { count: 5000 })
      .toPromise()
    const ms = Math.round(performance.now() - start)
    expect(data?.big.length === 5000, String(error))
    return `${ms} ms`
  },
  'urql: uploads a web File (multipart)': async () => {
    const { data, error } = await createUrql()
      .mutation(UPLOAD, { file: new File(['hello ☕'], 'hello.txt') })
      .toPromise()
    expect(
      data?.upload === 'hello.txt 9 hello ☕',
      String(error ?? data?.upload)
    )
    return data.upload
  },
  'urql: uploads a File from disk by its path': async () => {
    const { data, error } = await createUrql()
      .mutation(UPLOAD, { file: new DiskFile(note) })
      .toPromise()
    expect(
      data?.upload.startsWith('note') && data.upload.includes('<svg'),
      String(error ?? data?.upload)
    )
    return String(data?.upload).slice(0, 50)
  },
  'urql persistence: Graphcache default storage': () =>
    persisted(() => makeDefaultStorage({ idbName: 'graphql' })),
  'urql persistence: Graphcache over @react-gpui/storage': async () => {
    storage.delete('urql-cache')
    try {
      return await persisted(kept)
    } finally {
      storage.delete('urql-cache')
    }
  },
  ...transportChecks('ws'),
  ...transportChecks('sse'),
  ...transportChecks('fetch'),
  'urql hooks: useQuery and useMutation': hook((done) => (
    <UseQuery done={done} />
  )),
  'urql hooks: useSubscription': hook((done) => (
    <UseSubscription done={done} />
  )),
  'urql hooks: suspense useQuery': hook((done) => <Suspending done={done} />, {
    suspense: true,
  }),
}

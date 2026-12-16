// biome-ignore-all lint/correctness/useExhaustiveDependencies: a check effect runs on what it watches
// biome-ignore-all lint/suspicious/useAwait: what a check or a storage gives is a promise
// biome-ignore-all lint/correctness/noUnusedInstantiation: constructing is what is checked
// biome-ignore-all lint/suspicious/noLoopFunc: the loop waits for each page
// biome-ignore-all lint/suspicious/noShadow: the data of a result is called data
// @apollo/client, set up as its docs do it: HttpLink for queries and mutations,
// GraphQLWsLink for subscriptions, InMemoryCache. SSE is graphql-sse's client behind a link.

import type { TypedDocumentNode } from '@apollo/client'
import {
  ApolloClient,
  ApolloLink,
  CombinedGraphQLErrors,
  gql,
  HttpLink,
  InMemoryCache,
  ServerError,
} from '@apollo/client'
import { SetContextLink } from '@apollo/client/link/context'
import { GraphQLWsLink } from '@apollo/client/link/subscriptions'
import type { QueryRef } from '@apollo/client/react'
import {
  ApolloProvider,
  useBackgroundQuery,
  useLoadableQuery,
  useMutation,
  useQuery,
  useReadQuery,
  useSubscription,
  useSuspenseQuery,
} from '@apollo/client/react'
import { relayStylePagination } from '@apollo/client/utilities'
import { Text } from '@react-gpui/core'
import { storage } from '@react-gpui/storage'
import { print } from 'graphql'
import type { Client } from 'graphql-sse'
import { createClient as createSseClient } from 'graphql-sse'
import { createClient as createWsClient } from 'graphql-ws'
import type { ReactNode } from 'react'
import { Suspense, useEffect, useRef, useTransition } from 'react'
import { Observable } from 'rxjs'
import type { Page, Todo } from './documents'
import * as doc from './documents'
import type { Checks } from './harness'
import { count, drop, expect, HTTP, probe, SERVER, until, WS } from './harness'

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

/** graphql-sse's recipe for Apollo. */
class SseLink extends ApolloLink {
  readonly client: Client
  constructor(client: Client) {
    super()
    this.client = client
  }
  request(operation: ApolloLink.Operation) {
    return new Observable<ApolloLink.Result>((sink) =>
      this.client.subscribe(
        {
          operationName: operation.operationName,
          query: print(operation.query),
          variables: operation.variables,
        },
        {
          complete: () => sink.complete(),
          error: (error) => sink.error(error),
          next: (value) => sink.next(value as ApolloLink.Result),
        }
      )
    )
  }
}

export const newCache = () =>
  new InMemoryCache({
    typePolicies: {
      Query: { fields: { page: relayStylePagination(['list']) } },
    },
  })

/** Makes a client, and says what that threw. */
function attempt() {
  try {
    new ApolloClient({
      cache: new InMemoryCache(),
      link: ApolloLink.empty(),
    })
  } catch (error) {
    return error as Error
  }
}

// The first client of the app: Apollo suggests installing its devtools only for that one.
const withDefaults = attempt()

export function createApollo({
  uri = HTTP,
  transport = 'ws' as 'sse' | 'ws',
  token = 'apollo-token',
} = {}) {
  const http = new SetContextLink((previous) => ({
    headers: { ...previous.headers, authorization: token },
  })).concat(new HttpLink({ uri }))
  const stream =
    transport === 'ws'
      ? new GraphQLWsLink(
          createWsClient({
            connectionParams: { authorization: token },
            url: WS,
          })
        )
      : new SseLink(
          createSseClient({ headers: { authorization: token }, url: HTTP })
        )

  return new ApolloClient({
    cache: newCache(),
    link: ApolloLink.split(
      ({ operationType }) => operationType === 'subscription',
      stream,
      http
    ),
  })
}

export const apollo = createApollo()

const failure = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    return error as Error
  }
  throw new Error('it did not fail')
}

/** Listens to a subscription, keeping what came and what went wrong. */
function listen<D, V extends Vars>(
  client: ApolloClient,
  query: TypedDocumentNode<D, V>,
  variables?: V
) {
  const seen: D[] = []
  const errors: Error[] = []
  let completed = false
  const subscription = client
    .subscribe({ query, variables: variables as V })
    .subscribe({
      complete: () => {
        completed = true
      },
      error: (error) => errors.push(error),
      next: ({ data, error }) => {
        if (error) {
          errors.push(error)
        } else if (data) {
          seen.push(data as D)
        }
      },
    })
  return { completed: () => completed, errors, seen, subscription }
}

async function reconnects(client: ApolloClient, key: string, clean = false) {
  const { seen, errors, subscription } = listen(client, TICKS, { key })
  try {
    await until(() => seen.length >= 3, 'three ticks')
    expect((await drop(clean)) > 0, 'nothing was dropped')
    // The server counts from 1 again for a new subscription.
    await until(
      () => seen.filter((each) => each.ticks === 1).length >= 2,
      `ticks after the drop (errors: ${errors.map(String).join()})`,
      10_000
    )
    return `resubscribed, ${seen.length} ticks`
  } finally {
    subscription.unsubscribe()
  }
}

function transportChecks(transport: 'sse' | 'ws'): Checks {
  const name = `apollo ${transport}`
  const client = () => createApollo({ transport })
  return {
    [`${name}: subscription runs to completion`]: async () => {
      const { seen, completed } = listen(client(), COUNTDOWN, { from: 3 })
      await until(completed, 'complete')
      const values = seen.map((each) => each.countdown).join()
      expect(values === '3,2,1,0', values)
      return values
    },
    [`${name}: auth reaches the server`]: async () => {
      const { seen } = listen(
        client(),
        q<{ whoami: string }>(doc.WHOAMI_STREAM)
      )
      await until(() => seen.length, 'a value')
      expect(seen[0].whoami === 'apollo-token', seen[0].whoami)
      return seen[0].whoami
    },
    [`${name}: unsubscribe stops the server`]: async () => {
      const key = `apollo-${transport}-cancel`
      const { seen, subscription } = listen(client(), TICKS, { key })
      await until(() => seen.length >= 2, 'two ticks')
      expect((await count(`open:${key}`)) === 1, 'not open on the server')
      subscription.unsubscribe()
      await until(
        async () => (await count(`open:${key}`)) === 0,
        'server closed'
      )
      return `closed after ${seen.length} ticks`
    },
    [`${name}: a failing stream reports its error`]: async () => {
      const { seen, errors } = listen(
        client(),
        q<{ failing: number }>(doc.FAILING)
      )
      await until(() => errors.length, 'an error')
      expect(seen.length === 1, `${seen.length} values`)
      expect(errors[0].message.includes('the stream broke'), errors[0].message)
      return errors[0].message
    },
  }
}

function UseQuery({ done }: { done: (detail: string | Error) => void }) {
  const { data, error, loading } = useQuery(TODOS, {
    variables: { list: 'apollo_hook' },
  })
  const [add] = useMutation(ADD, {
    update: (cache, result) => {
      cache.updateQuery(
        { query: TODOS, variables: { list: 'apollo_hook' } },
        (old) =>
          old && result.data
            ? { todos: [...old.todos, result.data.addTodo] }
            : old
      )
    },
  })
  const loaded = useRef(false)
  useEffect(() => {
    if (error) {
      done(error)
    }
    if (data?.todos.length === 7 && !loaded.current) {
      loaded.current = true
      add({ variables: { list: 'apollo_hook', title: 'from a hook' } }).catch(
        done
      )
    }
    if (data?.todos.length === 8) {
      done('loaded 7, mutated, rendered 8')
    }
  }, [data, error, add, done])
  return <Text>{loading ? 'loading' : `useQuery: ${data?.todos.length}`}</Text>
}

function UseSubscription({ done }: { done: (detail: string | Error) => void }) {
  const seen = useRef<number[]>([])
  const { data } = useSubscription(COUNTDOWN, {
    onData: ({ data: result }) => {
      seen.current.push(result.data?.countdown as number)
    },
    onComplete: () =>
      done(
        seen.current.join() === '3,2,1,0'
          ? seen.current.join()
          : new Error(seen.current.join())
      ),
    onError: done,
    variables: { from: 3 },
  })
  return <Text>{`useSubscription: ${data?.countdown ?? '…'}`}</Text>
}

function Fallback({ onShow }: { onShow: () => void }) {
  useEffect(onShow, [])
  return <Text>suspended</Text>
}

function Suspended({
  children,
  done,
  then,
}: {
  children: (ready: (detail: string) => void) => ReactNode
  done: (detail: string | Error) => void
  then: string
}) {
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
      {children((detail) =>
        done(
          suspended.current
            ? `${then}: ${detail}`
            : new Error('never showed the fallback')
        )
      )}
    </Suspense>
  )
}

function SuspenseRead({ ready }: { ready: (detail: string) => void }) {
  const { data } = useSuspenseQuery(TODOS, {
    variables: { list: 'apollo_suspense' },
  })
  useEffect(() => ready(`${data.todos.length} todos`), [data])
  return <Text>{`useSuspenseQuery: ${data.todos.length}`}</Text>
}

function Read({
  queryRef,
  ready,
}: {
  queryRef: QueryRef<{ todos: Todo[] }>
  ready: (detail: string) => void
}) {
  const { data } = useReadQuery(queryRef)
  useEffect(() => ready(`${data.todos.length} todos`), [data])
  return <Text>{`useReadQuery: ${data.todos.length}`}</Text>
}

function Background({ ready }: { ready: (detail: string) => void }) {
  const [queryRef] = useBackgroundQuery(TODOS, {
    variables: { list: 'apollo_background' },
  })
  return (
    <Suspense fallback={<Fallback onShow={() => undefined} />}>
      <Read queryRef={queryRef} ready={ready} />
    </Suspense>
  )
}

function Loadable({ done }: { done: (detail: string | Error) => void }) {
  const [load, queryRef] = useLoadableQuery(TODOS)
  // Once: `load` is made again at every render, and is meant for event handlers.
  useEffect(() => load({ list: 'apollo_loadable' }), [])
  return (
    <Suspense fallback={<Text>loading</Text>}>
      {queryRef ? (
        <Read queryRef={queryRef} ready={done} />
      ) : (
        <Text>not asked yet</Text>
      )}
    </Suspense>
  )
}

function Transition({ done }: { done: (detail: string | Error) => void }) {
  const [pending, start] = useTransition()
  const { data, fetchMore } = useSuspenseQuery(PAGE, {
    variables: { first: 3, list: 'apollo_transition' },
  })
  const wasPending = useRef(false)
  wasPending.current ||= pending
  useEffect(() => {
    if (data.page.edges.length === 3) {
      start(() => {
        fetchMore({ variables: { after: data.page.pageInfo.endCursor } })
      })
    }
  }, [])
  useEffect(() => {
    if (data.page.edges.length === 6 && !pending) {
      done(
        wasPending.current
          ? '3 to 6 rows, the old ones kept while pending'
          : new Error('never pending')
      )
    }
  }, [data, pending])
  return (
    <Text>{`transition: ${data.page.edges.length}${pending ? ' …' : ''}`}</Text>
  )
}

const hook =
  (
    node: (done: (detail: string | Error) => void) => ReactNode,
    onError?: (error: Error, done: (detail: string | Error) => void) => void
  ) =>
  () => {
    const client = createApollo()
    return probe(
      (done) => <ApolloProvider client={client}>{node(done)}</ApolloProvider>,
      onError
    )
  }

function SuspenseFail() {
  useSuspenseQuery(FAIL)
  return <Text>no error</Text>
}

export const apolloChecks: Checks = {
  'apollo: new ApolloClient with default options': async () => {
    expect(!withDefaults, `${withDefaults}`)
    return 'constructed'
  },
  'apollo: query, then a cache hit': async () => {
    const client = createApollo()
    const variables = { list: 'apollo_query' }
    const { data } = await client.query({ query: TODOS, variables })
    await client.query({ query: TODOS, variables })
    const asked = await count('todos:apollo_query')
    expect(
      data?.todos.length === 7 && asked === 1,
      `${data?.todos.length} todos, asked ${asked} times`
    )
    return '7 todos, one request for two queries'
  },
  'apollo: headers from a link': async () => {
    const { data } = await createApollo().query({ query: WHOAMI })
    expect(data?.whoami === 'apollo-token', String(data?.whoami))
    return data.whoami
  },
  'apollo: mutations update the cache and its watchers': async () => {
    const client = createApollo()
    const variables = { list: 'apollo_mutate' }
    let latest: Todo[] = []
    const watch = client
      .watchQuery({ query: TODOS, variables })
      .subscribe((result) => {
        latest = (result.data?.todos ?? []) as Todo[]
      })
    await until(() => latest.length === 7, 'the list')
    await client.mutate({
      mutation: SET_DONE,
      variables: { done: true, id: 'apollo_mutate:1' },
    })
    await until(() => latest[0].done, 'normalized update')
    await client.mutate({
      mutation: ADD,
      update: (cache, { data }) =>
        cache.updateQuery({ query: TODOS, variables }, (old) =>
          old && data ? { todos: [...old.todos, data.addTodo] } : old
        ),
      variables: { ...variables, title: 'added' },
    })
    await until(() => latest.at(-1)?.title === 'added', 'the added one')
    watch.unsubscribe()
    return 'done flag by id, added one by update'
  },
  'apollo: optimistic response, and rollback on error': async () => {
    const client = createApollo()
    const variables = { list: 'apollo_optimistic' }
    await client.query({ query: TODOS, variables })
    const read = () =>
      client.readQuery({ query: TODOS, variables })?.todos[0].done
    const optimistic = (id: string) => ({
      setDone: { __typename: 'Todo', done: true, id, title: 'Todo 1' },
    })
    const id = 'apollo_optimistic:1'
    const sent = client.mutate({
      mutation: SET_DONE,
      optimisticResponse: optimistic(id),
      variables: { done: true, id, ms: 300 },
    })
    let early: boolean | undefined
    const watch = client
      .watchQuery({ query: TODOS, variables })
      .subscribe((result) => {
        early ??= (result.data as { todos: Todo[] } | undefined)?.todos?.[0]
          .done
      })
    await until(() => early !== undefined, 'a result')
    expect(early === true, 'not optimistic')
    await sent
    watch.unsubscribe()
    // One the server refuses: written at once, taken back after.
    client.writeQuery({
      data: {
        todos: [
          {
            __typename: 'Todo',
            done: false,
            id: 'apollo_optimistic:99',
            title: 'ghost',
          } as Todo,
        ],
      },
      query: TODOS,
      variables,
    })
    const refused = client.mutate({
      mutation: SET_DONE,
      optimisticResponse: optimistic('apollo_optimistic:99'),
      variables: { done: true, id: 'apollo_optimistic:99', ms: 200 },
    })
    await failure(refused)
    expect(read() === false, 'not rolled back')
    return 'shown before the answer, undone on refusal'
  },
  'apollo: pagination with fetchMore and relayStylePagination': async () => {
    const client = createApollo()
    let latest: Page['page'] | undefined
    const observable = client.watchQuery({
      query: PAGE,
      variables: { first: 3, list: 'apollo_page' },
    })
    const watch = observable.subscribe((result) => {
      latest = (result.data as Page | undefined)?.page
    })
    await until(() => latest?.edges.length === 3, 'page one')
    while (latest?.pageInfo.hasNextPage) {
      const before = latest.edges.length
      // biome-ignore lint/performance/noAwaitInLoops: a page at a time
      await observable.fetchMore({
        variables: { after: latest.pageInfo.endCursor },
      })
      await until(() => (latest?.edges.length ?? 0) > before, 'the next page')
    }
    watch.unsubscribe()
    const edges = latest?.edges ?? []
    const ids = new Set(edges.map((edge) => edge.node.id))
    expect(edges.length === 7 && ids.size === 7, `${edges.length} edges`)
    return '3 + 3 + 1 merged into 7'
  },
  'apollo: GraphQL errors': async () => {
    const error = await failure(createApollo().query({ query: FAIL }))
    expect(CombinedGraphQLErrors.is(error), error.message)
    const code = error.errors[0].extensions?.code
    expect(code === 'ASKED', String(code))
    return `CombinedGraphQLErrors, code ${code}`
  },
  'apollo: partial data with errorPolicy all': async () => {
    const { data, error } = await createApollo().query({
      errorPolicy: 'all',
      query: PARTIAL,
    })
    expect(
      data?.partial?.good === 'here' && data.partial.bad === null && error,
      JSON.stringify(data)
    )
    return `${data.partial.good}, and ${error.message}`
  },
  'apollo: an HTTP 500 is a ServerError': async () => {
    const error = await failure(
      createApollo({ uri: `${SERVER}/broken` }).query({ query: WHOAMI })
    )
    expect(
      ServerError.is(error) && error.statusCode === 500,
      `${error.name}: ${error.message}`
    )
    return `${error.statusCode} ${error.bodyText}`
  },
  'apollo: a server that is not there': async () => {
    const error = await failure(
      createApollo({ uri: 'http://127.0.0.1:1/graphql' }).query({
        query: WHOAMI,
      })
    )
    return `${error.name}: ${error.message}`
  },
  'apollo: the last unsubscribe aborts the request': async () => {
    const watch = createApollo()
      .watchQuery({
        query: SLOW,
        variables: { key: 'apollo-unwatch', ms: 3000 },
      })
      .subscribe(() => undefined)
    await until(
      async () => (await count('started:apollo-unwatch')) === 1,
      'the request'
    )
    watch.unsubscribe()
    await until(
      async () => (await count('aborted:apollo-unwatch')) === 1,
      'the server seeing the abort',
      2000
    )
    return 'the server saw it'
  },
  'apollo: AbortSignal cancels a query': async () => {
    const controller = new AbortController()
    const sent = failure(
      createApollo().query({
        context: { fetchOptions: { signal: controller.signal } },
        query: SLOW,
        variables: { key: 'apollo-signal', ms: 3000 },
      })
    )
    await until(
      async () => (await count('started:apollo-signal')) === 1,
      'the request'
    )
    controller.abort()
    const error = await sent
    expect(error.name === 'AbortError', `${error.name}: ${error.message}`)
    await until(
      async () => (await count('aborted:apollo-signal')) === 1,
      'the server seeing the abort',
      2000
    )
    return error.name
  },
  'apollo: 20,000 objects into the cache': async () => {
    const client = createApollo()
    const start = performance.now()
    const { data } = await client.query({
      query: BIG,
      variables: { count: 20_000 },
    })
    const ms = Math.round(performance.now() - start)
    expect(
      data?.big.length === 20_000 &&
        data.big[19_999].title.includes('☕ 19999'),
      `${data?.big.length}`
    )
    return `${ms} ms`
  },
  'apollo: cache kept in storage and restored': async () => {
    const client = createApollo()
    const variables = { list: 'apollo_persist' }
    await client.query({ query: TODOS, variables })
    storage.set('apollo-cache', client.cache.extract())
    const cache = newCache().restore(storage.get('apollo-cache') as never)
    const restored = new ApolloClient({
      cache,
      link: ApolloLink.empty(),
    })
    const { data } = await restored.query({ query: TODOS, variables })
    storage.delete('apollo-cache')
    expect(data?.todos.length === 7, `${data?.todos.length}`)
    return '7 todos with no link'
  },
  ...transportChecks('ws'),
  'apollo ws: reconnects after a close frame (1012), default options': () =>
    reconnects(createApollo(), 'apollo-ws-restart', true),
  'apollo ws: reconnects after a lost connection, default options': () =>
    reconnects(createApollo(), 'apollo-ws-drop'),
  ...transportChecks('sse'),
  'apollo sse: reconnects after the server drops it': () =>
    reconnects(createApollo({ transport: 'sse' }), 'apollo-sse-drop'),
  'apollo hooks: useQuery and useMutation': hook((done) => (
    <UseQuery done={done} />
  )),
  'apollo hooks: useSubscription': hook((done) => (
    <UseSubscription done={done} />
  )),
  'apollo hooks: useSuspenseQuery': hook((done) => (
    <Suspended done={done} then="fallback, then">
      {(ready) => <SuspenseRead ready={ready} />}
    </Suspended>
  )),
  'apollo hooks: useBackgroundQuery and useReadQuery': hook((done) => (
    <Background ready={done} />
  )),
  'apollo hooks: useLoadableQuery': hook((done) => <Loadable done={done} />),
  'apollo hooks: a suspense error reaches the boundary': hook(
    () => (
      <Suspense fallback={<Text>loading</Text>}>
        <SuspenseFail />
      </Suspense>
    ),
    (error, done) =>
      done(CombinedGraphQLErrors.is(error) ? error.message : error)
  ),
  'apollo hooks: fetchMore in a transition': hook((done) => (
    <Suspense fallback={<Text>loading</Text>}>
      <Transition done={done} />
    </Suspense>
  )),
}

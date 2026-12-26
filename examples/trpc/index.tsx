// A small feed on tRPC and TanStack Query, with checks of what tRPC is used for running
// beside it. It needs `bun run server`.

import type { ViewHandle } from '@react-gpui/core'
import { App, AppState, render, Text, View, Window } from '@react-gpui/core'
import { Scrollbar, TextField } from '@react-gpui/ui'
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { useSubscription } from '@trpc/tanstack-react-query'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { checks } from './checks'
import { makeClient, TRPCProvider, useTRPC } from './client'
import { Line, sleep, stage } from './harness'

// Queries are fetched again when the app comes to the front. TanStack Query listens to `window`
// for it, which has no events here.
focusManager.setEventListener((setFocused) => {
  const listener = AppState.addEventListener('change', (state) => {
    setFocused(state === 'active')
  })

  return () => listener.remove()
})

const surface = { padding: 8, borderRadius: 6, background: '#1e293b' } as const

function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <View
      onClick={onPress}
      style={{
        ...surface,
        alignItems: 'center',
        background: { default: '#1e293b', ':hover': '#334155' },
      }}
    >
      <Text>{label}</Text>
    </View>
  )
}

/** What scrolls, with a scrollbar over its right edge. */
function Scroll({ children, gap }: { children: ReactNode; gap?: number }) {
  const view = useRef<ViewHandle>(null)

  return (
    <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <View ref={view} style={{ flex: 1, gap, overflow: 'scroll' }}>
        {children}
      </View>
      <Scrollbar.Root
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 6 }}
        target={view}
      >
        <Scrollbar.Thumb style={{ borderRadius: 3, background: '#94a3b8' }} />
      </Scrollbar.Root>
    </View>
  )
}

function Feed() {
  const trpc = useTRPC()
  const queries = useQueryClient()
  const [title, setTitle] = useState('')
  const feed = useInfiniteQuery(
    trpc.post.page.infiniteQueryOptions(
      { limit: 8 },
      { getNextPageParam: (last) => last.nextCursor }
    )
  )
  const add = useMutation(
    trpc.post.add.mutationOptions({
      onSuccess: () => {
        setTitle('')
        return queries.invalidateQueries(trpc.post.pathFilter())
      },
    })
  )
  const live = useSubscription(
    trpc.ticks.subscriptionOptions({ key: 'feed', total: 100_000, gap: 1000 })
  )

  return (
    <View style={{ width: 280, gap: 8 }}>
      <Text style={{ color: '#94a3b8' }}>
        {`Live: ${live.status} ${live.data?.data.n ?? ''}`}
      </Text>
      <TextField
        onChange={(event) => setTitle(event.value)}
        placeholder="New post"
        style={surface}
        value={title}
      />
      <Button
        label={add.isPending ? 'Adding' : 'Add'}
        onPress={() => add.mutate({ title })}
      />
      {add.error ? (
        <Text style={{ color: '#f87171' }}>
          {add.error.data?.fields?.length
            ? 'A post needs a title'
            : add.error.message}
        </Text>
      ) : null}
      {feed.error ? (
        <Text style={{ color: '#f87171' }}>{feed.error.message}</Text>
      ) : null}
      <Scroll gap={4}>
        {feed.data?.pages
          .flatMap((page) => page.items)
          .map((post) => (
            <View key={post.id} style={surface}>
              <Text>{post.title}</Text>
            </View>
          ))}
        {feed.hasNextPage ? (
          <Button label="Load more" onPress={() => feed.fetchNextPage()} />
        ) : null}
      </Scroll>
    </View>
  )
}

interface Result {
  detail: string
  ok: boolean
}

function Home() {
  const [results, setResults] = useState<Record<string, Result>>({})
  const [probes, setProbes] = useState<{ id: number; node: ReactNode }[]>([])
  const [finished, setFinished] = useState(false)
  const [queryClient] = useState(() => new QueryClient())
  const [client] = useState(makeClient)
  const total = Object.keys(checks).length

  useEffect(() => {
    let id = 0
    stage.show = (node) => {
      id += 1
      setProbes([{ id, node }])
    }

    const run = async () => {
      let passed = 0
      for (const [name, check] of Object.entries(checks)) {
        let result: Result
        try {
          // biome-ignore lint/performance/noAwaitInLoops: one at a time, to say which broke
          const detail = await Promise.race([
            check(),
            sleep(12_000).then(() => {
              throw new Error('timed out')
            }),
          ])
          result = { ok: true, detail }
          passed += 1
        } catch (error) {
          result = { ok: false, detail: String(error).slice(0, 200) }
        }
        setProbes([])
        console.log(
          `[check] ${result.ok ? 'PASS' : 'FAIL'} ${name}: ${result.detail}`
        )
        setResults((before) => ({ ...before, [name]: result }))
      }
      console.log(`[check] done: ${passed}/${total}`)
      // Now the feed, so that its subscription is not in the way of the checks.
      setFinished(true)
    }
    run()
  }, [total])

  const all = Object.entries(results)
  const passed = all.filter(([, result]) => result.ok).length

  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        flexDirection: 'row',
        gap: 12,
        padding: 12,
        background: '#0f172a',
        color: '#e2e8f0',
        fontSize: 12,
      }}
    >
      {finished ? (
        <QueryClientProvider client={queryClient}>
          <TRPCProvider queryClient={queryClient} trpcClient={client}>
            <Feed />
          </TRPCProvider>
        </QueryClientProvider>
      ) : (
        <View style={{ width: 280 }}>
          <Text>Running checks</Text>
        </View>
      )}
      <Scroll gap={2}>
        <Text style={{ fontSize: 14, fontWeight: 700 }}>
          {`${passed}/${all.length} passed, of ${total}`}
        </Text>
        {all.map(([name, result]) => (
          <Line key={name} name={name} {...result} />
        ))}
      </Scroll>
      {/* The components the checks render. */}
      {probes.map(({ id, node }) => (
        <View key={id}>{node}</View>
      ))}
    </View>
  )
}

render(
  <App>
    <Window height={900} title="tRPC" width={1000}>
      <Home />
    </Window>
  </App>
)

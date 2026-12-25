// Every Convex feature that leans on the runtime, run against the real backend. Each check
// shows here and prints to the terminal.

import { useSignUpWithUsernamePassword } from '@convex-dev/auth/methods/username-password/react'
import { useAuthActions } from '@convex-dev/auth/react'
import type { ViewHandle } from '@react-gpui/core'
import { app, Text, View } from '@react-gpui/core'
import { File } from '@react-gpui/networking'
import { ConvexHttpClient } from 'convex/browser'
import { useConvexAuth } from 'convex/react'
import type { FunctionArgs, FunctionReference } from 'convex/server'
import { ConvexError } from 'convex/values'
import { useEffect, useRef, useState } from 'react'
import { convex, URL_CLOUD, URL_SITE } from './client'
import { api } from './convex/_generated/api'
import { Bar, Button, colors, Row } from './ui'

function expect(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw new Error(message)
  }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Subscribes to a query and resolves once a result passes. */
function until<Query extends FunctionReference<'query'>>(
  query: Query,
  args: FunctionArgs<Query>,
  passes: (result: Query['_returnType']) => boolean
) {
  return new Promise<void>((resolve, reject) => {
    const watch = convex.watchQuery(query, args)
    const look = () => {
      const result = watch.localQueryResult()
      if (result !== undefined && passes(result)) {
        clearTimeout(timer)
        unsubscribe()
        resolve()
      }
    }
    const unsubscribe = watch.onUpdate(look)
    const timer = setTimeout(() => {
      unsubscribe()
      reject(new Error('subscription never got there'))
    }, 12_000)
    look()
  })
}

/** Reads a streamed answer, noting how it arrived. */
async function read(request: Promise<Response>) {
  const started = performance.now()
  const response = await request
  expect(response.ok, `HTTP ${response.status}`)
  expect(response.body, 'response has no body stream')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let chunks = 0
  let first = 0
  while (true) {
    // biome-ignore lint/performance/noAwaitInLoops: a stream is read in order
    const { done, value } = await reader.read()
    text += decoder.decode(value, { stream: !done })
    if (done) {
      return { text, chunks, first, all: performance.now() - started }
    }
    chunks += 1
    first ||= performance.now() - started
  }
}

async function upload(body: Blob | File, type: string) {
  const url = await convex.mutation(api.files.uploadUrl, {})
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': type },
    body,
  })
  expect(response.ok, `upload: HTTP ${response.status}`)
  const { storageId } = await response.json()
  return storageId
}

const room = 'checks'

const checks: Record<string, () => Promise<string>> = {
  'values: int64, bytes, unicode': async () => {
    const sent = {
      big: -(2n ** 62n) - 1n,
      bytes: new Uint8Array([0, 1, 128, 255]).buffer,
      text: 'naïve 日本語 👩‍👩‍👧',
      nested: { list: [1.5, null] },
    }
    const got = await convex.query(api.values.echo, sent)
    expect(got.big === sent.big, `int64 came back ${got.big}`)
    expect(new Uint8Array(got.bytes).join() === '0,1,128,255', 'bytes differ')
    expect(got.text === sent.text, `text came back ${got.text}`)
    expect(got.nested.list[1] === null, 'null lost')
    return 'all round-trip'
  },
  'ConvexError data': async () => {
    try {
      await convex.query(api.values.fail, {})
    } catch (error) {
      expect(error instanceof ConvexError, `not a ConvexError: ${error}`)
      expect(error.data.code === 'TEAPOT', 'data lost')
      return 'thrown with its data'
    }
    throw new Error('did not throw')
  },
  'action calling a mutation': async () => {
    const result = await convex.action(api.jobs.run, { label: 'check' })
    expect(result === 'ran check', result)
    return result
  },
  'scheduler + live query': async () => {
    const id = await convex.mutation(api.jobs.schedule, {
      label: 'later',
      delayMs: 800,
    })
    await until(api.jobs.list, {}, ({ jobs }) =>
      jobs.some((job) => job._id === id && job.done)
    )
    return 'pushed to the subscription when it ran'
  },
  cron: async () => {
    await until(api.jobs.list, {}, ({ ticks }) => ticks > 0)
    return 'ticking'
  },
  'optimistic update': async () => {
    const watch = convex.watchQuery(api.jobs.list, {})
    const unsubscribe = watch.onUpdate(() => undefined)
    try {
      await until(api.jobs.list, {}, () => true)
      const pending = convex.mutation(
        api.jobs.schedule,
        { label: 'optimistic', delayMs: 0 },
        {
          optimisticUpdate: (store) => {
            const now = store.getQuery(api.jobs.list, {})
            if (now) {
              store.setQuery(api.jobs.list, {}, { ...now, ticks: -1 })
            }
          },
        }
      )
      expect(watch.localQueryResult()?.ticks === -1, 'not applied at once')
      await pending
      expect(watch.localQueryResult()?.ticks !== -1, 'not rolled back')
      return 'applied at once, then replaced'
    } finally {
      unsubscribe()
    }
  },
  pagination: async () => {
    await convex.mutation(api.messages.clear, { room })
    for (const body of ['one', 'two', 'zebra']) {
      // biome-ignore lint/performance/noAwaitInLoops: they are to be in this order
      await convex.mutation(api.messages.send, { room, author: 'check', body })
    }
    const first = await convex.query(api.messages.list, {
      room,
      paginationOpts: { numItems: 2, cursor: null },
    })
    const rest = await convex.query(api.messages.list, {
      room,
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    })
    expect(first.page.length === 2 && rest.page.length === 1, 'wrong pages')
    return 'two pages'
  },
  'full text search': async () => {
    const found = await convex.query(api.messages.search, {
      room,
      text: 'zeb',
    })
    expect(found[0]?.body === 'zebra', `found ${found.length}`)
    return 'found by prefix'
  },
  'rate limiter component': async () => {
    const author = crypto.randomUUID()
    const sends = await Promise.allSettled(
      Array.from({ length: 40 }, () =>
        convex.mutation(api.messages.send, {
          room: 'limited',
          author,
          body: 'spam',
        })
      )
    )
    await convex.mutation(api.messages.clear, { room: 'limited' })
    const refused = sends.filter((send) => send.status === 'rejected')
    expect(refused.length > 0, 'nothing refused')
    const [{ reason }] = refused
    expect(reason instanceof ConvexError, `refused with ${reason}`)
    expect(reason.data.kind === 'RateLimited', 'wrong error')
    return `${refused.length} of 40 refused`
  },
  'vector search': async () => {
    const names = await convex.action(api.colors.nearest, {
      rgb: [1, 0.1, 0],
    })
    expect(names[0] === 'red', names.join())
    return names.join(', ')
  },
  'HTTP stream, split character': async () => {
    const { text, chunks } = await read(fetch(`${URL_SITE}/split`))
    expect(text === 'a☕b', `decoded ${JSON.stringify(text)}`)
    return `${chunks} chunks, decoded whole`
  },
  'persistent text streaming': async () => {
    const streamId = await convex.mutation(api.stories.create, {
      prompt: 'check',
    })
    const got = await read(
      fetch(`${URL_SITE}/story`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ streamId }),
      })
    )
    expect(got.chunks > 5, `only ${got.chunks} chunks`)
    expect(got.first < got.all / 2, 'arrived all at once')
    await until(api.stories.body, { streamId }, (b) => b.status === 'done')
    const kept = await convex.query(api.stories.body, { streamId })
    expect(kept.text === got.text, 'stored text differs from streamed')
    return `${got.chunks} chunks, first after ${Math.round(got.first)}ms of ${Math.round(got.all)}ms`
  },
  'abort a stream': async () => {
    const streamId = await convex.mutation(api.stories.create, {
      prompt: 'abort',
    })
    const controller = new AbortController()
    const response = await fetch(`${URL_SITE}/story`, {
      method: 'POST',
      body: JSON.stringify({ streamId }),
      signal: controller.signal,
    })
    const reader = response.body?.getReader()
    expect(reader, 'no reader')
    await reader.read()
    controller.abort()
    try {
      while (true) {
        // biome-ignore lint/performance/noAwaitInLoops: a stream is read in order
        if ((await reader.read()).done) {
          throw new Error('read to the end after abort')
        }
      }
    } catch (error) {
      expect((error as Error).name === 'AbortError', `${error}`)
      return 'AbortError'
    }
  },
  ConvexHttpClient: async () => {
    const http = new ConvexHttpClient(URL_CLOUD)
    const { ticks } = await http.query(api.jobs.list, {})
    expect(typeof ticks === 'number', 'no result')
    return 'queried over HTTP'
  },
  'upload a Blob, download it': async () => {
    const storageId = await upload(
      new Blob(['hello ☕'], { type: 'text/plain' }),
      'text/plain'
    )
    const id = await convex.mutation(api.files.save, {
      name: 'blob.txt',
      storageId,
    })
    const file = (await convex.query(api.files.list, {})).find(
      (f) => f._id === id
    )
    expect(file?.url, 'no url')
    const text = await (await fetch(file.url)).text()
    await convex.mutation(api.files.remove, { id })
    expect(text === 'hello ☕', text)
    return 'same bytes back'
  },
  'upload a file from disk': async () => {
    const disk = new File('assets/gradient.png')
    expect(disk.exists, 'asset missing')
    const wanted = (await disk.arrayBuffer()).byteLength
    const storageId = await upload(disk, 'image/png')
    await convex.mutation(api.files.save, { name: 'gradient.png', storageId })
    const file = (await convex.query(api.files.list, {})).find(
      (f) => f.storageId === storageId
    )
    expect(file?.url, 'no url')
    const got = (await (await fetch(file.url)).arrayBuffer()).byteLength
    expect(file.size === wanted && got === wanted, `${file.size} of ${wanted}`)
    return `${wanted} bytes, shown in Files`
  },
  'websocket connected': async () => {
    await sleep(0)
    expect(convex.connectionState().isWebSocketConnected, 'not connected')
    return 'yes'
  },
}

interface Result {
  detail: string
  ok: boolean
}

/** Sign up, see the server know who it is, and sign out: through the hooks, as an app does. */
function useAuthCheck(report: (name: string, result: Result) => void) {
  const { isAuthenticated, isLoading } = useConvexAuth()
  const { signUp } = useSignUpWithUsernamePassword(api.auth)
  const { signOut } = useAuthActions()
  const step = useRef<'idle' | 'signing' | 'done'>('idle')
  const [wanted, setWanted] = useState(false)

  useEffect(() => {
    if (!wanted || isLoading) {
      return
    }
    const done = (ok: boolean, detail: string) => {
      step.current = 'done'
      setWanted(false)
      report('auth: sign up, identity, sign out', { ok, detail })
    }
    if (step.current === 'idle') {
      if (isAuthenticated) {
        done(true, 'skipped: you are signed in')
        return
      }
      step.current = 'signing'
      signUp({
        username: `check${Date.now()}`,
        password: crypto.randomUUID(),
      }).then(
        (result) => {
          if (result.status !== 'complete') {
            done(false, result.userError.error)
          }
        },
        (error) => done(false, String(error))
      )
    } else if (step.current === 'signing' && isAuthenticated) {
      step.current = 'done'
      convex
        .query(api.users.me, {})
        .then(async (id) => {
          expect(id, 'server sees nobody')
          await signOut()
          done(true, 'signed up, known to the server, signed out')
        })
        .catch((error) => done(false, String(error)))
    }
  }, [wanted, isAuthenticated, isLoading, signUp, signOut, report])

  return () => {
    step.current = 'idle'
    setWanted(true)
  }
}

export function Checks() {
  const [results, setResults] = useState<Record<string, Result>>({})
  const view = useRef<ViewHandle>(null)
  const report = useRef((name: string, result: Result) => {
    console.log(
      `[check] ${result.ok ? 'PASS' : 'FAIL'} ${name}: ${result.detail}`
    )
    setResults((all) => ({ ...all, [name]: result }))
  }).current
  const auth = useAuthCheck(report)

  const run = async () => {
    setResults({})
    for (const [name, check] of Object.entries(checks)) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: one at a time, to say which broke
        const detail = await Promise.race([
          check(),
          sleep(20_000).then(() => {
            throw new Error('timed out')
          }),
        ])
        report(name, { ok: true, detail })
      } catch (error) {
        report(name, { ok: false, detail: String(error) })
      }
    }
    auth()
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when first shown
  useEffect(() => {
    run()
  }, [])

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View
        ref={view}
        style={{ flex: 1, padding: 16, gap: 6, overflow: 'scroll' }}
      >
        <Row>
          <Button label="Run again" onPress={run} />
          <Button label="Quit" onPress={() => app.quit()} />
        </Row>
        {Object.entries(results).map(([name, { ok, detail }]) => (
          <Row key={name}>
            <Text style={{ color: ok ? colors.good : colors.bad, width: 40 }}>
              {ok ? 'PASS' : 'FAIL'}
            </Text>
            <Text style={{ width: 260 }}>{name}</Text>
            <Text style={{ color: colors.muted, flex: 1 }}>{detail}</Text>
          </Row>
        ))}
      </View>
      <Bar target={view} />
    </View>
  )
}

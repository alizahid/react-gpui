// biome-ignore-all lint/performance/noAwaitInLoops: these send one at a time
// The tRPC router. The server runs it, and the app imports only its type.

import { initTRPC, TRPCError, tracked } from '@trpc/server'
import { octetInputParser } from '@trpc/server/http'
import { z } from 'zod'

export interface Context {
  auth: string
  /** One per HTTP request or WebSocket, so calls that share one were batched. */
  request: number
  via: 'http' | 'ws'
}

/** Ways to break the network, which `server.ts` fills in. */
export const net: Record<'drop' | 'stall', (via: Context['via']) => void> & {
  restart: () => void
} = { drop: () => 0, restart: () => 0, stall: () => 0 }

const t = initTRPC.context<Context>().create({
  errorFormatter: ({ shape, error }) => ({
    ...shape,
    data: {
      ...shape.data,
      fields:
        error.cause instanceof z.ZodError
          ? error.cause.issues.map((issue) => issue.path.join('.'))
          : null,
    },
  }),
  sse: {
    client: { reconnectAfterInactivityMs: 1500 },
    ping: { enabled: true, intervalMs: 300 },
  },
})

const seed = () =>
  Array.from({ length: 23 }, (_, index) => ({
    id: index + 1,
    title: `Post ${index + 1}`,
  }))

let posts = seed()
const hits = new Map<string, number>()
const aborted = new Set<string>()
const running = new Set<string>()

const count = (key: string) => {
  const next = (hits.get(key) ?? 0) + 1
  hits.set(key, next)
  return next
}

/** Waits, or gives up when the request does. */
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(new Error('aborted'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal?.addEventListener('abort', stop, { once: true })
  })

const bytesOf = async (stream: ReadableStream<Uint8Array>) => {
  const bytes = new Uint8Array(
    await new Response(stream as never).arrayBuffer()
  )
  return {
    size: bytes.length,
    sum: bytes.reduce((sum, byte) => sum + byte, 0),
  }
}

export const router = t.router({
  reset: t.procedure.mutation(() => {
    posts = seed()
    hits.clear()
    aborted.clear()
  }),

  post: t.router({
    list: t.procedure.query(() => posts.slice(-5).reverse()),
    add: t.procedure
      .input(z.object({ title: z.string().min(1) }))
      .mutation(({ input }) => {
        const post = { id: posts.length + 1, title: input.title }
        posts.push(post)
        return post
      }),
    page: t.procedure
      .input(z.object({ cursor: z.number().nullish(), limit: z.number() }))
      .query(({ input }) => {
        const from = input.cursor ?? 0
        const end = from + input.limit
        return {
          items: posts.slice(from, end),
          nextCursor: end < posts.length ? end : null,
        }
      }),
  }),

  who: t.procedure
    .input(z.string())
    .query(({ input, ctx }) => ({ input, ...ctx })),

  wait: t.procedure
    .input(z.object({ ms: z.number(), tag: z.string() }))
    .query(async ({ input, ctx, signal }) => {
      try {
        await pause(input.ms, signal)
      } catch (error) {
        aborted.add(input.tag)
        throw error
      }
      return { tag: input.tag, request: ctx.request }
    }),

  /** A query that answers a piece at a time. */
  countdown: t.procedure
    .input(z.object({ from: z.number(), gap: z.number(), tag: z.string() }))
    .query(async function* ({ input, signal }) {
      try {
        for (let n = input.from; n > 0; n -= 1) {
          await pause(input.gap, signal)
          yield n
        }
      } finally {
        if (signal?.aborted) {
          aborted.add(input.tag)
        }
      }
    }),

  aborted: t.procedure
    .input(z.string())
    .query(({ input }) => aborted.has(input)),
  running: t.procedure
    .input(z.string())
    .query(({ input }) => running.has(input)),

  fail: t.procedure
    .input(z.enum(['NOT_FOUND', 'UNAUTHORIZED', 'CONFLICT']))
    .query(({ input }) => {
      throw new TRPCError({ code: input, message: `it is ${input}` })
    }),

  flaky: t.procedure
    .input(z.object({ key: z.string(), fail: z.number() }))
    .query(({ input }) => {
      const attempt = count(input.key)
      if (attempt <= input.fail) {
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR' })
      }
      return attempt
    }),

  big: t.procedure
    .input(z.number())
    .query(({ input }) => '0123456789abcdef'.repeat(input / 16)),
  size: t.procedure.input(z.string()).mutation(({ input }) => input.length),

  form: t.procedure
    .input(z.instanceof(FormData))
    .mutation(async ({ input }) => {
      const out: [string, string][] = []
      for (const [name, value] of input.entries()) {
        out.push([
          name,
          typeof value === 'string'
            ? value
            : `${value.name} ${value.type} ${(await value.text()).trim()}`,
        ])
      }
      return out
    }),
  bytes: t.procedure
    .input(octetInputParser)
    .mutation(({ input }) => bytesOf(input)),

  /** Numbers from 1, each with an id, from after the last one the client saw. */
  ticks: t.procedure
    .input(
      z.object({
        key: z.string(),
        total: z.number(),
        gap: z.number().default(40),
        pad: z.number().default(0),
        /** What goes wrong, the first time only, after `after` numbers. */
        fault: z
          .enum(['drop', 'stall', 'error', 'forbid', 'restart'])
          .optional(),
        after: z.number().default(2),
        lastEventId: z.string().nullish(),
      })
    )
    .subscription(async function* ({ input, ctx, signal }) {
      const connection = count(`ticks ${input.key}`)
      const from = Number(input.lastEventId ?? 0)
      running.add(input.key)

      try {
        for (let n = from + 1; n <= input.total; n += 1) {
          await pause(input.gap, signal)
          yield tracked(String(n), {
            n,
            connection,
            from,
            auth: ctx.auth,
            pad: 'é☕'.repeat(input.pad / 2),
          })

          if (connection === 1 && n === input.after && input.fault) {
            // Time for what was just yielded to be on its way.
            await pause(150, signal)

            if (input.fault === 'error') {
              throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR' })
            }
            if (input.fault === 'forbid') {
              throw new TRPCError({ code: 'FORBIDDEN', message: 'no more' })
            }
            if (input.fault === 'restart') {
              net.restart()
            } else {
              net[input.fault](ctx.via)
            }
            await pause(60_000, signal)
          }
        }
      } finally {
        if (hits.get(`ticks ${input.key}`) === connection) {
          running.delete(input.key)
        }
      }
    }),
})

export type AppRouter = typeof router

import type { StreamId } from '@convex-dev/persistent-text-streaming'
import {
  PersistentTextStreaming,
  StreamIdValidator,
} from '@convex-dev/persistent-text-streaming'
import { v } from 'convex/values'
import { components } from './_generated/api'
import { httpAction, mutation, query } from './_generated/server'

const streaming = new PersistentTextStreaming(
  components.persistentTextStreaming
)

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

export const create = mutation({
  args: { prompt: v.string() },
  handler: async (ctx, { prompt }) => {
    const streamId: string = await streaming.createStream(ctx)
    await ctx.db.insert('stories', { prompt, streamId })
    return streamId
  },
})

export const latest = query({
  args: {},
  handler: (ctx) => ctx.db.query('stories').order('desc').first(),
})

export const body = query({
  args: { streamId: StreamIdValidator },
  handler: (ctx, { streamId }) =>
    streaming.getStreamBody(ctx, streamId as StreamId),
})

const STORY =
  'Once upon a time a React app had no browser. It drew with a GPU instead. ☕ Its sockets stayed open. Its streams arrived word by word. Some words were odd: naïve, façade, 日本語, 👩‍👩‍👧. Nothing was lost on the way. The end.'

/** Writes a story a word at a time, as a model would, and keeps it as it goes. */
export const write = httpAction(async (ctx, request) => {
  const { streamId } = (await request.json()) as { streamId: StreamId }
  return await streaming.stream(
    ctx,
    request,
    streamId,
    async (_ctx, _request, _id, append) => {
      for (const word of STORY.split(' ')) {
        // biome-ignore lint/performance/noAwaitInLoops: a word at a time is the point
        await append(`${word} `)
        await sleep(60)
      }
    }
  )
})

/** Sends a character in two halves, which the reader has to put back together. */
// biome-ignore lint/suspicious/useAwait: an HTTP action returns a promise
export const split = httpAction(async () => {
  const bytes = new TextEncoder().encode('a☕b')
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(bytes.slice(0, 2))
      await sleep(200)
      controller.enqueue(bytes.slice(2))
      controller.close()
    },
  })
  // The app's typecheck reads this file too, and react-gpui's `Response` takes no stream.
  return new Response(stream as never)
})

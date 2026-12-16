// biome-ignore-all lint/correctness/noUndeclaredVariables: this file runs in Bun
// The server the chat talks to, with the SDK's mock model in place of a provider's:
// `bun run server`. What a message starts with picks what the model does.

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { UIMessage } from 'ai'
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  isStepCount,
  Output,
  simulateReadableStream,
  streamText,
  tool,
  toUIMessageStream,
} from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { z } from 'zod'
import { REPLY, recipe, recipeSchema } from './shared'

const PORT = 4321

type Model = InstanceType<typeof MockLanguageModelV4>
type Options = Parameters<Model['doStream']>[0]
type Chunk =
  Awaited<ReturnType<Model['doStream']>>['stream'] extends ReadableStream<
    infer C
  >
    ? C
    : never

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}
const finish = (reason: 'stop' | 'tool-calls'): Chunk => ({
  type: 'finish',
  finishReason: { unified: reason, raw: reason },
  usage,
})

const words = (text: string) => text.match(/\S+\s*/gu) ?? []

const say = (deltas: string[]): Chunk[] => [
  { type: 'text-start', id: 't' },
  ...deltas.map((delta): Chunk => ({ type: 'text-delta', id: 't', delta })),
  { type: 'text-end', id: 't' },
  finish('stop'),
]

/** A tool call, its input streamed in two pieces first. */
function call(toolName: string, input: object): Chunk[] {
  const json = JSON.stringify(input)
  const id = `call-${crypto.randomUUID()}`
  return [
    { type: 'tool-input-start', id, toolName },
    { type: 'tool-input-delta', id, delta: json.slice(0, 4) },
    { type: 'tool-input-delta', id, delta: json.slice(4) },
    { type: 'tool-input-end', id },
    { type: 'tool-call', toolCallId: id, toolName, input: json },
    finish('tool-calls'),
  ]
}

const model = (chunks: (options: Options) => Chunk[], delay: number | null) =>
  new MockLanguageModelV4({
    doStream: async (options) => ({
      stream: simulateReadableStream({
        chunks: chunks(options),
        initialDelayInMs: delay,
        chunkDelayInMs: delay,
      }),
    }),
  })

const tools = {
  weather: tool({
    description: 'The weather in a city',
    inputSchema: z.object({ city: z.string() }),
    execute: ({ city }) => ({ city, celsius: 21 }),
  }),
  // No `execute`: the app runs these.
  getLocation: tool({ inputSchema: z.object({}) }),
  confirm: tool({ inputSchema: z.object({ message: z.string() }) }),
}

const toolCalls: Record<string, () => Chunk[]> = {
  weather: () => call('weather', { city: 'Lisbon' }),
  location: () => call('getLocation', {}),
  confirm: () => call('confirm', { message: 'Delete 3 files?' }),
}

/** What the model was given of the files. */
function describeFiles(options: Options) {
  const files: string[] = []
  for (const message of options.prompt) {
    if (message.role !== 'user') {
      continue
    }
    for (const part of message.content) {
      if (part.type === 'file' && part.data.type === 'data') {
        const { data } = part.data
        const bytes =
          typeof data === 'string' ? Buffer.from(data, 'base64') : data
        const sum = bytes.reduce((total, byte) => total + byte, 0)
        files.push(
          `${part.filename} ${part.mediaType} ${bytes.length} bytes sum ${sum}`
        )
      }
    }
  }
  return files.join('; ') || 'no files'
}

const aborted = new Set<string>()
const failed = new Set<string>()
/** The events of the answers still being written, or written, by chat: for resuming. */
const streams = new Map<
  string,
  { done: boolean; events: string[]; wake: Set<() => void> }
>()

function chunksFor(command: string, args: string[], messages: number) {
  return (options: Options): Chunk[] => {
    // A tool's answer is back: say what it was.
    const last = options.prompt.at(-1)
    if (last?.role === 'tool') {
      const [result] = last.content
      return say([
        `The tool said ${result?.type === 'tool-result' && result.output.type !== 'execution-denied' ? JSON.stringify(result.output.value) : 'no'}`,
      ])
    }
    if (toolCalls[command]) {
      return toolCalls[command]()
    }
    switch (command) {
      case 'stream':
        return [
          { type: 'reasoning-start', id: 'r' },
          { type: 'reasoning-delta', id: 'r', delta: 'Thinking it over.' },
          { type: 'reasoning-end', id: 'r' },
          ...say(words(REPLY)),
        ]
      case 'slow':
        return say(Array.from({ length: 200 }, (_, i) => `${i} `))
      case 'big':
        return say(Array.from({ length: Number(args[0]) }, () => 'word '))
      case 'file':
        return say([describeFiles(options)])
      case 'history':
        return say([`I was sent ${messages} messages`])
      default:
        return say(words(`You said: ${[command, ...args].join(' ')}`))
    }
  }
}

const delays: Record<string, number | null> = {
  slow: 30,
  big: null,
  file: null,
}

async function chat(request: Request) {
  const { messages, id } = (await request.json()) as {
    messages: UIMessage[]
    id: string
  }
  const text =
    messages
      .findLast((message) => message.role === 'user')
      ?.parts.findLast((part) => part.type === 'text')?.text ?? ''
  const [command = '', ...args] = text.split(' ')

  // The first try of each chat fails, the next succeeds.
  if (command === 'fail' && !failed.has(id)) {
    failed.add(id)
    return new Response('the model is overloaded', { status: 500 })
  }
  if (command === 'midfail' && !failed.has(id)) {
    failed.add(id)
    return createUIMessageStreamResponse({
      stream: toUIMessageStream({
        stream: streamText({
          model: model(
            () => [
              { type: 'text-start', id: 't' },
              { type: 'text-delta', id: 't', delta: 'Half an ans' },
              { type: 'error', error: new Error('provider went away') },
            ],
            50
          ),
          prompt: text,
          onError: () => undefined,
        }).stream,
        onError: (error) => (error as Error).message,
      }),
    })
  }
  // The connection is cut in the middle of the answer.
  if (command === 'drop') {
    const encoder = new TextEncoder()
    const events = [
      { type: 'start' },
      { type: 'text-start', id: 't' },
      { type: 'text-delta', id: 't', delta: 'Cut off ' },
    ]
    return new Response(
      new ReadableStream({
        async pull(controller) {
          const event = events.shift()
          await Bun.sleep(100)
          if (event) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
            )
          } else {
            controller.error(new Error('dropped on purpose'))
          }
        },
      }),
      {
        headers: {
          'content-type': 'text/event-stream',
          'x-vercel-ai-ui-message-stream': 'v1',
        },
      }
    )
  }
  if (command === 'wait') {
    request.signal.addEventListener('abort', () => aborted.add(id))
    await Bun.sleep(3000)
  }
  if (command === 'status') {
    return createUIMessageStreamResponse({
      stream: createUIMessageStream({
        execute: ({ writer }) => {
          writer.write({ type: 'start', messageMetadata: { model: 'mock' } })
          writer.write({
            type: 'data-progress',
            data: { percent: 50 },
            transient: true,
          })
          writer.write({ type: 'data-source', data: { title: 'A page' } })
          writer.write({ type: 'finish' })
        },
      }),
    })
  }

  // A resumable answer goes on when the client leaves; any other is stopped with it.
  const resumable = command === 'resume'
  if (!resumable) {
    request.signal.addEventListener('abort', () => aborted.add(id))
  }
  const result = streamText({
    model: model(
      chunksFor(command, args, messages.length),
      command in delays ? (delays[command] as number | null) : 60
    ),
    messages: await convertToModelMessages(messages, { tools }),
    tools,
    stopWhen: isStepCount(3),
    abortSignal: resumable ? undefined : request.signal,
  })

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({ stream: result.stream, tools }),
    consumeSseStream: resumable
      ? async ({ stream }) => {
          const kept = {
            done: false,
            events: [] as string[],
            wake: new Set<() => void>(),
          }
          streams.set(id, kept)
          for await (const event of stream) {
            kept.events.push(event)
            for (const wake of kept.wake) {
              wake()
            }
          }
          kept.done = true
          for (const wake of kept.wake) {
            wake()
          }
        }
      : undefined,
  })
}

function resume(id: string) {
  const kept = streams.get(id)
  if (!kept || kept.done) {
    return new Response(null, { status: 204 })
  }
  let sent = 0
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      async pull(controller) {
        while (sent === kept.events.length && !kept.done) {
          // biome-ignore lint/performance/noAwaitInLoops: waiting for more
          await new Promise<void>((wake) => kept.wake.add(wake))
        }
        if (sent === kept.events.length) {
          controller.close()
          return
        }
        controller.enqueue(encoder.encode(kept.events.slice(sent).join('')))
        sent = kept.events.length
      },
    }),
    {
      headers: {
        'content-type': 'text/event-stream',
        'x-vercel-ai-ui-message-stream': 'v1',
      },
    }
  )
}

/** `useObject` and `useCompletion`, and a plain text stream. */
async function object(request: Request) {
  const input = await request.json()
  if (input === 'fail') {
    return new Response('no recipes today', { status: 500 })
  }
  const json = JSON.stringify(input === 'wrong' ? { name: 5 } : recipe)
  const result = streamText({
    model: model(() => say(json.match(/.{1,8}/gu) ?? []), 40),
    output: Output.object({ schema: recipeSchema }),
    prompt: String(input),
    abortSignal: request.signal,
  })
  return new Response(result.textStream.pipeThrough(new TextEncoderStream()), {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })
}

function plain(prompt: string, sse: boolean) {
  const result = streamText({
    model: model(() => say(words(`Completed: ${prompt}`)), 40),
    prompt,
  })
  return sse
    ? createUIMessageStreamResponse({
        stream: toUIMessageStream({ stream: result.stream }),
      })
    : new Response(result.textStream.pipeThrough(new TextEncoderStream()))
}

/** A file on disk for the app to attach: it has no way of its own to write one. */
const fixture = join(tmpdir(), 'react-gpui-ai-chat.bin')
const bytes = new Uint8Array(1_000_000).map((_, i) => i % 251)
await Bun.write(fixture, bytes)

Bun.serve({
  hostname: '127.0.0.1',
  port: PORT,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    const [, first, second, third] = pathname.split('/')
    if (pathname === '/api/chat') {
      return await chat(request)
    }
    if (first === 'api' && second === 'chat' && third) {
      return resume(decodeURIComponent(third))
    }
    if (pathname === '/api/object') {
      return await object(request)
    }
    if (pathname === '/api/completion' || pathname === '/api/text') {
      const { prompt, messages } = await request.json()
      return plain(
        prompt ?? messages.at(-1).parts[0].text,
        pathname === '/api/completion'
      )
    }
    if (first === 'aborted') {
      return Response.json(aborted.has(second ?? ''))
    }
    if (pathname === '/fixture') {
      return Response.json({
        path: fixture,
        size: bytes.length,
        sum: bytes.reduce((total, byte) => total + byte, 0),
      })
    }
    return new Response('not found', { status: 404 })
  },
})

console.log(`server on ${PORT}`)

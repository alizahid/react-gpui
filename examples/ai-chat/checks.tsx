// Each check renders one of the SDK's hooks, drives it and looks at what it rendered.

import {
  useChat,
  useCompletion,
  experimental_useObject as useObject,
} from '@ai-sdk/react'
import { Text } from '@react-gpui/core'
import { File as FileOnDisk } from '@react-gpui/networking'
import { storage } from '@react-gpui/storage'
import type { ChatOnFinishCallback, UIMessage } from 'ai'
import {
  DefaultChatTransport,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithToolCalls,
  streamText,
  TextStreamChatTransport,
} from 'ai'
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import type { ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { toFilePart } from './attach'
import { REPLY, recipe, recipeSchema, SERVER } from './shared'

const api = `${SERVER}/api/chat`
const transport = new DefaultChatTransport({ api })

export const stage: { show: (node: ReactNode) => void } = {
  show: () => undefined,
}

function expect(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw new Error(message)
  }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function until(ok: () => unknown, what: string, ms = 5000) {
  const end = Date.now() + ms
  while (!ok()) {
    expect(Date.now() < end, `never ${what}`)
    // biome-ignore lint/performance/noAwaitInLoops: waiting
    await sleep(10)
  }
}

interface Frame<T> {
  at: number
  value: T
}
type Script<T> = (now: () => T, frames: Frame<T>[]) => Promise<string>

function Hook<T>({
  use,
  script,
  done,
}: {
  use: () => T
  script: Script<T>
  done: (result: string | Error) => void
}) {
  const value = use()
  const frames = useRef<Frame<T>[]>([])
  const latest = useRef(value)
  latest.current = value
  // A copy: the SDK goes on writing to the message it first gave out.
  frames.current.push({
    at: performance.now(),
    value: JSON.parse(JSON.stringify(value)),
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when first shown
  useEffect(() => {
    script(() => latest.current, frames.current).then(done, done)
  }, [])
  return <Text>{`running a hook, ${frames.current.length} renders`}</Text>
}

let shown = 0
/** Renders a hook of its own and runs the script against it. */
function drive<T>(use: () => T, script: Script<T>) {
  return new Promise<string>((resolve, reject) => {
    shown += 1
    stage.show(
      <Hook
        done={(result) =>
          typeof result === 'string' ? resolve(result) : reject(result)
        }
        key={shown}
        script={script}
        use={use}
      />
    )
  })
}

const textOf = (message?: UIMessage) =>
  message?.parts.map((part) => (part.type === 'text' ? part.text : '')).join('')
const answer = (chat: { messages: UIMessage[] }) =>
  textOf(chat.messages.findLast((m) => m.role === 'assistant')) ?? ''

const settled = (chat: { status: string }) =>
  chat.status === 'ready' || chat.status === 'error'

/** How the text grew, render by render. */
function growth(frames: Frame<string>[]) {
  const grown = frames.filter(
    (frame, i) => frame.value && frame.value !== frames[i - 1]?.value
  )
  const took = Math.round((grown.at(-1)?.at ?? 0) - (grown[0]?.at ?? 0))
  return { steps: new Set(grown.map((f) => f.value.length)).size, took }
}

type Finish = Parameters<ChatOnFinishCallback<UIMessage>>[0]

const newId = () => crypto.randomUUID()

/** A chat that sends one message and waits for the whole answer. */
function once(
  text: string,
  look: (
    chat: ReturnType<typeof useChat>,
    frames: Frame<ReturnType<typeof useChat>>[]
  ) => string,
  options: Parameters<typeof useChat>[0] = {}
) {
  return drive(
    () => useChat({ transport, ...options }),
    async (now, frames) => {
      await now().sendMessage({ text })
      await until(() => settled(now()), 'finished', 20_000)
      // The last render may be a tick behind.
      await sleep(50)
      return look(now(), frames)
    }
  )
}

/** `onFinish`'s account of a connection that failed. */
async function disconnect(text: string, url: string, fetcher?: typeof fetch) {
  let finished: Finish | undefined
  const detail = await once(text, (chat) => `${chat.error?.message}`, {
    transport: new DefaultChatTransport({ api: url, fetch: fetcher }),
    onFinish: (event) => {
      finished = event
    },
  })
  expect(finished?.isError, `no error reported: ${detail}`)
  expect(finished.isDisconnect, `isDisconnect is false for "${detail}"`)
  return `isDisconnect, ${detail}`
}

async function fixture() {
  const response = await fetch(`${SERVER}/fixture`)
  return (await response.json()) as { path: string; size: number; sum: number }
}

export const checks: Record<string, () => Promise<string>> = {
  'useChat: text arrives in pieces': () =>
    once('stream', (chat, frames) => {
      expect(answer(chat) === REPLY, `got ${answer(chat)}`)
      expect(
        chat.messages[1]?.parts.some((p) => p.type === 'reasoning'),
        'no reasoning part'
      )
      const { steps, took } = growth(
        frames.map((f) => ({ at: f.at, value: answer(f.value) }))
      )
      expect(steps >= 6 && took >= 300, `${steps} steps over ${took} ms`)
      const statuses = [...new Set(frames.map((f) => f.value.status))]
      expect(
        statuses.join() === 'ready,submitted,streaming',
        `statuses ${statuses}`
      )
      return `${steps} renders over ${took} ms, reasoning, unicode intact`
    }),

  'useChat: stop mid-stream': () => {
    let finished: Finish | undefined
    const id = newId()
    return drive(
      () =>
        useChat({
          id,
          transport,
          onFinish: (event) => {
            finished = event
          },
        }),
      async (now) => {
        now().sendMessage({ text: 'slow' })
        await until(() => answer(now()).length > 6, 'streamed')
        await now().stop()
        await until(() => now().status === 'ready', 'ready')
        const kept = answer(now())
        await sleep(400)
        expect(answer(now()) === kept, 'text kept growing')
        expect(finished?.isAbort, 'onFinish without isAbort')
        expect(!now().error, `error: ${now().error?.message}`)
        const seen = await (await fetch(`${SERVER}/aborted/${id}`)).json()
        expect(seen, 'the server was not told')
        await now().sendMessage({ text: 'history' })
        await until(() => answer(now()).includes('3 messages'), 'sent again')
        return `kept ${kept.length} chars, server saw it, next send works`
      }
    )
  },

  'useChat: stop before the answer starts': () => {
    const id = newId()
    return drive(
      () => useChat({ id, transport }),
      async (now) => {
        const sent = now().sendMessage({ text: 'wait' })
        await until(() => now().status === 'submitted', 'submitted')
        await sleep(200)
        const start = performance.now()
        now().stop()
        await sent
        await until(() => now().status === 'ready', 'ready')
        const took = Math.round(performance.now() - start)
        expect(took < 1000, `took ${took} ms`)
        expect(!now().error, `error: ${now().error?.message}`)
        await sleep(200)
        const seen = await (await fetch(`${SERVER}/aborted/${id}`)).json()
        expect(seen, 'the server was not told')
        return `ready after ${took} ms, no error, server saw it`
      }
    )
  },

  'useChat: HTTP error, then regenerate': () => {
    let reported = ''
    return drive(
      () =>
        useChat({
          transport,
          onError: (error) => {
            reported = error.message
          },
        }),
      async (now) => {
        await now().sendMessage({ text: 'fail' })
        await until(() => now().status === 'error', 'in error')
        const message = now().error?.message ?? ''
        expect(message.includes('overloaded'), `error was ${message}`)
        expect(reported === message, 'onError not called')
        await now().regenerate()
        await until(() => answer(now()) === 'You said: fail', 'retried')
        await until(() => now().status === 'ready' && !now().error, 'cleared')
        return `"${message}", retried fine`
      }
    )
  },

  'useChat: error mid-stream, then regenerate': () =>
    drive(
      () => useChat({ transport }),
      async (now) => {
        await now().sendMessage({ text: 'midfail' })
        await until(() => now().status === 'error', 'in error')
        const kept = answer(now())
        expect(now().error?.message === 'provider went away', 'wrong error')
        expect(kept === 'Half an ans', `kept "${kept}"`)
        await now().regenerate()
        await until(() => answer(now()) === 'You said: midfail', 'retried')
        expect(now().messages.length === 2, 'half answer left behind')
        return 'error part reached the hook, half answer replaced'
      }
    ),

  'useChat: a dropped connection is an error': () =>
    once('drop', (chat) => {
      expect(chat.status === 'error', `status ${chat.status}: cut unnoticed`)
      expect(answer(chat) === 'Cut off ', `kept "${answer(chat)}"`)
      return `${chat.error?.message}`
    }),

  'default: dropped connection is isDisconnect': () => disconnect('drop', api),
  'default: server unreachable is isDisconnect': () =>
    disconnect('hi', 'http://127.0.0.1:1/api/chat'),

  'useChat: resume a stream after leaving it': async () => {
    const id = newId()
    let messages: UIMessage[] = []
    await drive(
      () => useChat({ id, transport }),
      async (now) => {
        now().sendMessage({ text: `resume ${'and on '.repeat(15)}` })
        await until(() => answer(now()).length > 10, 'streamed')
        messages = now().messages.slice(0, 1)
        await now().stop()
        return 'left'
      }
    )
    const whole = `You said: resume ${'and on '.repeat(15)}`
    return await drive(
      () => useChat({ id, transport, messages, resume: true }),
      async (now) => {
        await until(() => answer(now()) === whole, 'resumed to the end', 8000)
        await until(() => now().status === 'ready', 'ready')
        expect(now().messages.length === 2, `${now().messages.length} messages`)
        return `${whole.length} chars replayed and followed`
      }
    )
  },

  'useChat: resume with nothing to resume': () =>
    drive(
      () => useChat({ id: newId(), transport, resume: true }),
      async (now) => {
        await sleep(500)
        expect(now().status === 'ready' && !now().error, `${now().status}`)
        return '204 leaves it ready'
      }
    ),

  'tools: run by the server': () =>
    once('weather', (chat, frames) => {
      const states = new Set(
        frames.flatMap((f) =>
          f.value.messages.flatMap((m) =>
            m.parts.filter(isToolUIPart).map((p) => p.state)
          )
        )
      )
      expect(states.has('input-streaming'), `states ${[...states]}`)
      expect(states.has('output-available'), `states ${[...states]}`)
      expect(answer(chat).includes('"celsius":21'), answer(chat))
      return [...states].join(' > ')
    }),

  'tools: run by the app (onToolCall)': () =>
    drive(
      () => {
        const chat = useChat({
          transport,
          sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
          onToolCall({ toolCall }) {
            if (toolCall.toolName === 'getLocation') {
              chat.addToolOutput({
                tool: 'getLocation',
                toolCallId: toolCall.toolCallId,
                output: 'Lisbon',
              })
            }
          },
        })
        return chat
      },
      async (now) => {
        await now().sendMessage({ text: 'location' })
        await until(() => answer(now()).includes('"Lisbon"'), 'got the output')
        return answer(now())
      }
    ),

  'tools: answered by the user': () =>
    drive(
      () =>
        useChat({
          transport,
          sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
        }),
      async (now) => {
        await now().sendMessage({ text: 'confirm' })
        const part = () => now().messages.at(-1)?.parts.find(isToolUIPart)
        await until(() => part()?.state === 'input-available', 'asked')
        const asked = part()
        expect(asked, 'no part')
        await sleep(200)
        expect(!answer(now()), 'went on without the answer')
        now().addToolOutput({
          tool: 'confirm',
          toolCallId: asked.toolCallId,
          output: 'yes',
        })
        await until(() => answer(now()).includes('"yes"'), 'sent the answer')
        return answer(now())
      }
    ),

  'data parts and metadata': () => {
    let percent = 0
    return once(
      'status',
      (chat) => {
        const message = chat.messages.at(-1)
        const types = message?.parts.map((p) => p.type).join()
        expect(percent === 50, 'transient data not given to onData')
        expect(types === 'data-source', `parts ${types}`)
        expect(
          (message?.metadata as { model?: string } | undefined)?.model ===
            'mock',
          'no metadata'
        )
        return 'onData, a kept part and metadata'
      },
      {
        onData: (part) => {
          if (part.type === 'data-progress') {
            ;({ percent } = part.data as { percent: number })
          }
        },
      }
    )
  },

  'default: files as a FileList': async () => {
    const { path } = await fixture()
    // What a file input gives on the web.
    const list = { 0: new FileOnDisk(path), length: 1 } as never
    await drive(
      () => useChat({ transport }),
      async (now) => {
        await now().sendMessage({ text: 'file', files: list })
        return 'sent'
      }
    )
    return 'sent a FileList'
  },

  'files: a 1 MB file from disk': async () => {
    const { path, size, sum } = await fixture()
    const start = performance.now()
    const files = [await toFilePart(new FileOnDisk(path))]
    return await drive(
      () => useChat({ transport }),
      async (now) => {
        await now().sendMessage({ text: 'file', files })
        await until(() => settled(now()), 'finished', 20_000)
        await until(() => answer(now()), 'answered')
        const wanted = `${size} bytes sum ${sum}`
        expect(answer(now()).includes(wanted), answer(now()))
        return `model got ${wanted} in ${Math.round(performance.now() - start)} ms`
      }
    )
  },

  'files: made in memory': async () => {
    // The web's `File`, made of parts: the global, not the package's file by path, which
    // has the same name.
    const file = new File(['héllo ☕'], 'note.txt', {
      type: 'text/plain',
    })
    const files = [await toFilePart(file as never)]
    return await drive(
      () => useChat({ transport }),
      async (now) => {
        await now().sendMessage({ text: 'file', files })
        await until(() => answer(now()), 'answered')
        expect(
          answer(now()).startsWith('note.txt text/plain 10 bytes'),
          answer(now())
        )
        return answer(now())
      }
    )
  },

  'messages: kept and restored': async () => {
    await once('weather', (chat) => {
      storage.set('check', chat.messages)
      return 'saved'
    })
    const saved = storage.get<UIMessage[]>('check') ?? []
    storage.delete('check')
    expect(saved.length === 2, `${saved.length} saved`)
    return await drive(
      () => useChat({ transport, messages: saved }),
      async (now) => {
        expect(now().messages[1]?.parts.some(isToolUIPart), 'tool part lost')
        await now().sendMessage({ text: 'history' })
        await until(() => answer(now()) === 'I was sent 3 messages', 'answered')
        return 'restored with its tool parts and sent back'
      }
    )
  },

  'large: 3000 deltas': () => {
    const start = performance.now()
    return once('big 3000', (chat) => {
      expect(
        answer(chat) === 'word '.repeat(3000),
        `${answer(chat).length} chars`
      )
      return `15000 chars in ${Math.round(performance.now() - start)} ms`
    })
  },

  TextStreamChatTransport: () =>
    once(
      'plain text',
      (chat) => {
        expect(answer(chat) === 'Completed: plain text', answer(chat))
        return answer(chat)
      },
      { transport: new TextStreamChatTransport({ api: `${SERVER}/api/text` }) }
    ),

  useCompletion: () =>
    drive(
      () => useCompletion({ api: `${SERVER}/api/completion` }),
      async (now) => {
        await now().complete('a b c d')
        await until(() => now().completion === 'Completed: a b c d', 'done')
        expect(!now().isLoading, 'still loading')
        return now().completion
      }
    ),

  'useObject: fills in as it streams': () => {
    let finished: unknown
    return drive(
      () =>
        useObject({
          api: `${SERVER}/api/object`,
          schema: recipeSchema,
          onFinish: (event) => {
            finished = event.object
          },
        }),
      async (now, frames) => {
        now().submit('dinner')
        await until(() => finished, 'finished')
        const partials = new Set(
          frames.map((f) => JSON.stringify(f.value.object))
        )
        expect(partials.size >= 5, `${partials.size} partial objects`)
        expect(
          JSON.stringify(finished) === JSON.stringify(recipe),
          JSON.stringify(finished)
        )
        return `${partials.size} partial objects, then valid`
      }
    )
  },

  'useObject: stop, error, wrong shape': () => {
    let invalid: Error | undefined
    return drive(
      () =>
        useObject({
          api: `${SERVER}/api/object`,
          schema: recipeSchema,
          onFinish: (event) => {
            invalid = event.error
          },
        }),
      async (now) => {
        now().submit('dinner')
        await until(() => now().object?.name, 'started')
        now().stop()
        await sleep(100)
        const kept = JSON.stringify(now().object)
        await sleep(400)
        expect(JSON.stringify(now().object) === kept, 'kept filling in')
        expect(!(now().isLoading || now().error), 'not stopped cleanly')
        now().submit('fail')
        await until(() => now().error, 'errored')
        expect(now().error?.message === 'no recipes today', 'wrong error')
        now().submit('wrong')
        await until(() => invalid, 'validated')
        return 'stopped, 500 shown, schema mismatch reported'
      }
    )
  },

  'streamText inside the app': async () => {
    const result = streamText({
      model: new MockLanguageModelV4({
        doStream: async () => ({
          stream: simulateReadableStream({
            chunkDelayInMs: 20,
            chunks: [
              { type: 'text-start', id: 't' },
              { type: 'text-delta', id: 't', delta: 'on ' },
              { type: 'text-delta', id: 't', delta: 'device' },
              { type: 'text-end', id: 't' },
              {
                type: 'finish',
                finishReason: { unified: 'stop', raw: 'stop' },
                usage: {
                  inputTokens: {
                    total: 1,
                    noCache: 1,
                    cacheRead: 0,
                    cacheWrite: 0,
                  },
                  outputTokens: { total: 2, text: 2, reasoning: 0 },
                },
              },
            ],
          }),
        }),
      }),
      prompt: 'hi',
    })
    const parts: string[] = []
    for await (const part of result.textStream) {
      parts.push(part)
    }
    expect(parts.join('|') === 'on |device', parts.join('|'))
    expect((await result.usage).totalTokens === 3, 'no usage')
    return 'for await over textStream, usage'
  },
}

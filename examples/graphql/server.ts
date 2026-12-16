// biome-ignore-all lint/suspicious/useAwait: a server route gives a promise
// biome-ignore-all lint/style/noNonNullAssertion: an event stream has a body
// biome-ignore-all lint/suspicious/noEmptyBlockStatements: replaced as the stream starts
// biome-ignore-all lint/correctness/noUndeclaredVariables: this file runs in Bun
// biome-ignore-all lint/performance/noAwaitInLoops: in order
// The local GraphQL server the app and its checks talk to: `bun run server`.
// Queries, mutations, multipart uploads and SSE subscriptions are graphql-yoga's, and
// WebSocket subscriptions are graphql-ws's, both over one schema.

import type { ServerWebSocket } from 'bun'
import { GraphQLError } from 'graphql'
import { handleProtocols, makeHandler } from 'graphql-ws/use/bun'
import { createPubSub, createSchema, createYoga } from 'graphql-yoga'

const PORT = 4323

interface Todo {
  done: boolean
  id: string
  title: string
}

interface Context {
  connectionParams?: Record<string, unknown>
  request?: Request
}

const lists = new Map<string, Todo[]>()
const pubsub = createPubSub<{ todoAdded: [list: string, todo: Todo] }>()
/** How many of each thing the server has seen or has open, by a key a check chooses. */
const counts = new Map<string, number>()
const sockets = new Set<ServerWebSocket<unknown>>()
const streams = new Set<() => void>()
let serial = 0

const bump = (key: string, by = 1) =>
  counts.set(key, (counts.get(key) ?? 0) + by)
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

function todos(list: string) {
  let found = lists.get(list)
  if (!found) {
    found = Array.from({ length: 7 }, (_, index) => ({
      done: false,
      id: `${list}:${index + 1}`,
      title: `Todo ${index + 1}`,
    }))
    lists.set(list, found)
  }
  return found
}

function find(id: string) {
  const todo = todos(id.split(':')[0]).find((each) => each.id === id)
  if (!todo) {
    throw new GraphQLError(`no todo ${id}`, {
      extensions: { code: 'NOT_FOUND' },
    })
  }
  return todo
}

const schema = createSchema<Context>({
  typeDefs: /* GraphQL */ `
    scalar File
    type Todo {
      id: ID!
      title: String!
      done: Boolean!
    }
    type TodoEdge {
      cursor: String!
      node: Todo!
    }
    type PageInfo {
      hasNextPage: Boolean!
      endCursor: String
    }
    type TodoConnection {
      edges: [TodoEdge!]!
      pageInfo: PageInfo!
    }
    type Partial {
      good: String!
      bad: String
    }
    type Query {
      todos(list: String!): [Todo!]!
      page(list: String!, first: Int!, after: String): TodoConnection!
      whoami: String!
      partial: Partial!
      fail: String
      slow(key: String!, ms: Int!): String!
      big(count: Int!): [Todo!]!
      count(key: String!): Int!
    }
    type Mutation {
      addTodo(list: String!, title: String!): Todo!
      setDone(id: ID!, done: Boolean!, ms: Int): Todo!
      upload(file: File!): String!
    }
    type Subscription {
      countdown(from: Int!): Int!
      ticks(key: String!): Int!
      whoami: String!
      failing: Int!
      todoAdded(list: String!): Todo!
    }
  `,
  resolvers: {
    Query: {
      todos: (_, { list }) => {
        bump(`todos:${list}`)
        return todos(list)
      },
      page: (_, { list, first, after }) => {
        const all = todos(list)
        const start = after ? all.findIndex(({ id }) => id === after) + 1 : 0
        const nodes = all.slice(start, start + first)
        return {
          edges: nodes.map((node) => ({ cursor: node.id, node })),
          pageInfo: {
            hasNextPage: start + first < all.length,
            endCursor: nodes.at(-1)?.id ?? null,
          },
        }
      },
      whoami: (_, __, { request }) =>
        request?.headers.get('authorization') ?? 'nobody',
      partial: () => ({ good: 'here' }),
      fail: () => {
        throw new GraphQLError('you asked for it', {
          extensions: { code: 'ASKED' },
        })
      },
      slow: async (_, { key, ms }, { request }) => {
        bump(`started:${key}`)
        request?.signal.addEventListener('abort', () => bump(`aborted:${key}`))
        await pause(ms)
        return 'slow'
      },
      big: (_, { count }) =>
        Array.from({ length: count }, (__, index) => ({
          done: index % 2 === 0,
          id: `big:${index}`,
          title: `Item ${index} with a title of some length, café ☕ ${index}`,
        })),
      count: (_, { key }) => counts.get(key) ?? 0,
    },
    Partial: {
      bad: () => {
        throw new GraphQLError('bad field')
      },
    },
    Mutation: {
      addTodo: (_, { list, title }) => {
        serial += 1
        const todo = { done: false, id: `${list}:new${serial}`, title }
        todos(list).push(todo)
        pubsub.publish('todoAdded', list, todo)
        return todo
      },
      setDone: async (_, { id, done, ms }) => {
        await pause(ms ?? 0)
        const todo = find(id)
        todo.done = done
        return todo
      },
      upload: async (_, { file }: { file: File }) =>
        `${file.name} ${file.size} ${(await file.text()).slice(0, 40)}`,
    },
    Subscription: {
      countdown: {
        subscribe: async function* countdown(_, { from }) {
          for (let left = from; left >= 0; left -= 1) {
            await pause(30)
            yield { countdown: left }
          }
        },
      },
      ticks: {
        // Counts itself open until the client, or its connection, goes away.
        subscribe: async function* ticks(_, { key }) {
          bump(`open:${key}`)
          try {
            for (let tick = 1; ; tick += 1) {
              await pause(50)
              yield { ticks: tick }
            }
          } finally {
            bump(`open:${key}`, -1)
          }
        },
      },
      whoami: {
        subscribe: async function* whoami(_, __, context) {
          yield {
            whoami: String(
              context.connectionParams?.authorization ??
                context.request?.headers.get('authorization') ??
                'nobody'
            ),
          }
        },
      },
      failing: {
        subscribe: async function* failing() {
          yield { failing: 1 }
          await pause(30)
          throw new GraphQLError('the stream broke')
        },
      },
      todoAdded: {
        subscribe: (_, { list }) => pubsub.subscribe('todoAdded', list),
        resolve: (todo: Todo) => todo,
      },
    },
  },
})

const yoga = createYoga({ schema, maskedErrors: false, logging: 'warn' })

const socketHandler = makeHandler({
  schema,
  context: (ctx) => ({ connectionParams: ctx.connectionParams }),
})

/** An SSE answer that `/drop` can cut off, as a failing network would. */
function cuttable(response: Response) {
  const reader = response.body!.getReader()
  let cut = () => {}
  const body = new ReadableStream({
    start(controller) {
      cut = () => {
        streams.delete(cut)
        controller.error(new Error('dropped'))
        reader.cancel()
      }
      streams.add(cut)
    },
    async pull(controller) {
      const { done, value } = await reader.read()
      if (done) {
        streams.delete(cut)
        controller.close()
      } else {
        controller.enqueue(value)
      }
    },
    cancel(reason) {
      streams.delete(cut)
      return reader.cancel(reason)
    },
  })
  return new Response(body, response)
}

Bun.serve({
  hostname: '127.0.0.1',
  port: PORT,
  idleTimeout: 60,
  async fetch(request, server) {
    const { pathname, searchParams } = new URL(request.url)

    if (request.headers.get('upgrade') === 'websocket') {
      const protocol = request.headers.get('sec-websocket-protocol') ?? ''
      return handleProtocols(protocol) && server.upgrade(request, { data: {} })
        ? undefined
        : new Response('wrong protocol', { status: 400 })
    }
    if (pathname === '/drop') {
      const dropped = sockets.size + streams.size
      for (const socket of sockets) {
        if (searchParams.has('clean')) {
          socket.close(1012, 'restarting')
        } else {
          socket.terminate()
        }
      }
      for (const cut of [...streams]) {
        cut()
      }
      return Response.json({ dropped })
    }
    if (pathname === '/reset') {
      lists.clear()
      counts.clear()
      return new Response('ok')
    }
    if (pathname === '/broken') {
      return new Response('the server fell over', { status: 500 })
    }

    const response = await yoga.fetch(request, {})
    return response.headers.get('content-type')?.includes('text/event-stream')
      ? cuttable(response)
      : response
  },
  websocket: {
    ...socketHandler,
    open(socket) {
      sockets.add(socket)
      return socketHandler.open?.(socket as never)
    },
    close(socket, code, reason) {
      sockets.delete(socket)
      return socketHandler.close?.(socket as never, code, reason)
    },
  } as never,
})

console.log(`server on http://127.0.0.1:${PORT}`)

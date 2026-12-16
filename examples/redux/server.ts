// biome-ignore-all lint/correctness/noUndeclaredVariables: this file runs in Bun
// The local server the app and its checks talk to: `bun run server`.

const PORT = 4326

interface Todo {
  done: boolean
  id: number
  title: string
}

const seed = (): Todo[] => [
  { id: 1, title: 'Write the slices', done: true },
  { id: 2, title: 'Try RTK Query', done: false },
]

let todos = seed()
const hits = new Map<string, number>()
const aborted = new Set<string>()
const sockets = new Map<string, number>()
const ticks = new Map<string, number>()

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const hit = (key: string) => {
  const count = (hits.get(key) ?? 0) + 1
  hits.set(key, count)
  return count
}

type Socket = Bun.ServerWebSocket<{ room: string; timer?: Timer }>

async function route(request: Request, url: URL): Promise<Response> {
  const key = url.searchParams.get('key') ?? ''
  const number = (name: string) => Number(url.searchParams.get(name) ?? 0)
  const id = Number(url.pathname.split('/')[2])
  switch (`${request.method} ${url.pathname.split('/')[1]}`) {
    case 'POST reset':
      todos = seed()
      hits.clear()
      aborted.clear()
      return Response.json(true)
    case 'GET todos':
      return Response.json(todos)
    case 'POST todos': {
      const { title } = (await request.json()) as { title: string }
      if (!title.trim()) {
        return Response.json({ message: 'title is empty' }, { status: 422 })
      }
      const todo = { id: todos.length + 1, title, done: false }
      todos.push(todo)
      return Response.json(todo)
    }
    case 'PATCH todos': {
      const change = (await request.json()) as Partial<Todo>
      await pause(200)
      if (change.title === 'boom') {
        return Response.json({ message: 'no' }, { status: 500 })
      }
      todos = todos.map((todo) =>
        todo.id === id ? { ...todo, ...change } : todo
      )
      return Response.json(true)
    }
    case 'GET stamp':
      return Response.json({ n: hit(key) })
    case 'GET hits':
      return Response.json(hits.get(key) ?? 0)
    case 'GET slow':
      request.signal.addEventListener('abort', () => aborted.add(key))
      await pause(number('ms'))
      return Response.json('slow')
    case 'GET aborted':
      return Response.json(aborted.has(key))
    case 'GET flaky': {
      const count = hit(key)
      return count > number('fail')
        ? Response.json({ count })
        : Response.json({ message: 'not yet' }, { status: 500 })
    }
    case 'GET page': {
      const page = number('page')
      return Response.json({
        items: [0, 1, 2].map((i) => page * 3 + i),
        next: page < 2 ? page + 1 : null,
      })
    }
    case 'GET big':
      return Response.json(
        Array.from({ length: number('n') }, (_, i) => ({
          id: i,
          title: `Row ${i}`,
          body: 'x'.repeat(200),
        }))
      )
    case 'GET sockets':
      return Response.json(sockets.get(key) ?? 0)
    default:
      return Response.json({ message: 'not found' }, { status: 404 })
  }
}

Bun.serve<{ room: string; timer?: Timer }>({
  hostname: '127.0.0.1',
  port: PORT,
  fetch(request, server) {
    const url = new URL(request.url)
    if (url.pathname === '/ws') {
      const room = url.searchParams.get('room') ?? ''
      return server.upgrade(request, { data: { room } })
        ? undefined
        : new Response('upgrade failed', { status: 400 })
    }
    return route(request, url)
  },
  websocket: {
    open(socket: Socket) {
      const { room } = socket.data
      sockets.set(room, (sockets.get(room) ?? 0) + 1)
      socket.data.timer = setInterval(() => {
        const n = (ticks.get(room) ?? 0) + 1
        ticks.set(room, n)
        socket.send(JSON.stringify({ n }))
      }, 50)
    },
    // `drop` closes the connection from this end, for the client to come back.
    message(socket: Socket, message) {
      if (message === 'drop') {
        socket.close(1012, 'restart')
      }
    },
    close(socket: Socket) {
      const { room, timer } = socket.data
      clearInterval(timer)
      sockets.set(room, (sockets.get(room) ?? 1) - 1)
    },
  },
})

console.log(`server on http://127.0.0.1:${PORT}`)

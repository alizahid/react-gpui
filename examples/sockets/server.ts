// biome-ignore-all lint/correctness/noUndeclaredVariables: this file runs in Bun
// The local socket.io server the app and its checks talk to: `bun run server`.
import { createServer } from 'node:http'
import type { Socket } from 'socket.io'
import { Server } from 'socket.io'

const PORT = 4325
const flaky = new Map<string, number>()
const reasons = new Map<string, string>()

const describe = (data: unknown) =>
  Buffer.isBuffer(data)
    ? {
        binary: true,
        bytes: data.length,
        sum: data.reduce((sum, byte) => sum + byte, 0),
      }
    : { binary: false, bytes: String(data).length, sum: 0 }

function rooms(socket: Socket) {
  socket.on('join', async (room: string, ack) => {
    await socket.join(room)
    ack(true)
  })
  socket.on('say', (room: string, message: string, ack) => {
    socket.nsp.to(room).emit('said', { from: socket.id, room, message })
    ack(true)
  })
}

function start() {
  let notes: number[] = []
  const http = createServer()
  const io = new Server(http, {
    connectionStateRecovery: {},
    maxHttpBufferSize: 5e7,
    pingInterval: 1000,
    pingTimeout: 30_000,
  })

  io.on('connection', (socket) => {
    rooms(socket)
    socket.emit('hello', socket.recovered)
    socket.on('disconnect', (reason) => reasons.set(socket.id, reason))
    socket.on('reason', (id: string, ack) => ack(reasons.get(id)))
    socket.on('echo', (data, ack) => ack(describe(data), data))
    socket.on('bytes', (size: number, ack) => ack(Buffer.alloc(size, 7)))
    socket.on('whoami', (ack) =>
      ack({
        header: socket.handshake.headers['x-api-key'] ?? null,
        auth: socket.handshake.auth,
        transport: socket.conn.transport.name,
      })
    )
    socket.on('slow', (ms: number, ack) => setTimeout(() => ack('slow'), ms))
    socket.on('ask', async (ack) =>
      ack(await socket.timeout(2000).emitWithAck('question', 6))
    )
    // Answers the third time it is asked.
    socket.on('flaky', (key: string, ack) => {
      const count = (flaky.get(key) ?? 0) + 1
      flaky.set(key, count)
      if (count > 2) {
        ack(count)
      }
    })
    socket.on('note', (note: number) => notes.push(note))
    socket.on('notes', (ack) => ack(notes))
    socket.on('burst', (count: number) => {
      for (let i = 0; i < count; i += 1) {
        socket.emit('tick', i)
      }
    })
    socket.on('later', (ms: number) => {
      const room = socket.id as string
      setTimeout(() => io.to(room).emit('missed', 'while away'), ms)
    })
    socket.on('kick', () => socket.disconnect(true))
    // The whole server goes away and comes back, with nothing kept.
    socket.on('restart', (ms: number) => {
      setTimeout(() => {
        notes = []
        io.close()
        http.closeAllConnections()
        setTimeout(start, ms)
      }, 50)
    })
  })

  io.of('/chat')
    .use((socket, next) => {
      if (socket.handshake.auth.token === 'letmein') {
        return next()
      }
      next(Object.assign(new Error('unauthorized'), { data: { code: 401 } }))
    })
    .on('connection', rooms)

  http.listen(PORT, '127.0.0.1', () =>
    console.log(`server on http://127.0.0.1:${PORT}`)
  )
}

start()

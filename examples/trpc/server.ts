// The local tRPC server the app talks to: `bun run server`. HTTP (with SSE) and WebSocket
// on one port, as tRPC's standalone and ws adapters serve them.

import type { ServerResponse } from 'node:http'
import { createServer } from 'node:http'
import { createHTTPHandler } from '@trpc/server/adapters/standalone'
import { applyWSSHandler } from '@trpc/server/adapters/ws'
import { WebSocketServer } from 'ws'
import { net, router } from './router'

const PORT = 4324
let requests = 0

const handler = createHTTPHandler({
  router,
  basePath: '/trpc/',
  createContext: ({ req, info }) => {
    requests += 1
    return {
      auth:
        info.connectionParams?.token ?? req.headers.authorization ?? 'nobody',
      request: requests,
      via: 'http' as const,
    }
  },
})

const streams = new Set<ServerResponse>()

const server = createServer((req, res) => {
  if (req.headers.accept?.includes('text/event-stream')) {
    streams.add(res)
    res.on('close', () => streams.delete(res))
  }
  handler(req, res)
})

const wss = new WebSocketServer({ server })
const ws = applyWSSHandler({
  wss,
  router,
  createContext: ({ info }) => {
    requests += 1
    return {
      auth: info.connectionParams?.token ?? 'nobody',
      request: requests,
      via: 'ws' as const,
    }
  },
})

/** The connection is gone, with no goodbye. */
net.drop = (via) => {
  if (via === 'ws') {
    for (const client of wss.clients) {
      client.terminate()
    }
  } else {
    for (const res of streams) {
      res.socket?.destroy()
      res.destroy()
    }
    streams.clear()
  }
}

/** The connection stays open and nothing more arrives on it. */
net.stall = (via) => {
  if (via === 'ws') {
    for (const client of wss.clients) {
      client.send = () => undefined
    }
  } else {
    for (const res of streams) {
      res.write = () => true
    }
    streams.clear()
  }
}

/** Tells WebSocket clients to reconnect, as a server does before it restarts. */
net.restart = () => ws.broadcastReconnectNotification()

server.listen(PORT, '127.0.0.1', () => {
  console.log(
    `tRPC on http://127.0.0.1:${PORT}/trpc and ws://127.0.0.1:${PORT}`
  )
})

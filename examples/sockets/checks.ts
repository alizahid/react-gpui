import type { ManagerOptions, Socket, SocketOptions } from 'socket.io-client'
import { io, Manager } from 'socket.io-client'

export const SERVER = 'http://127.0.0.1:4325'

type Options = Partial<ManagerOptions & SocketOptions>

const modes: Record<string, Options> = {
  default: {},
  websocket: { transports: ['websocket'] },
  polling: { transports: ['polling'] },
}

const quick = {
  reconnectionDelay: 200,
  reconnectionDelayMax: 500,
  randomizationFactor: 0,
}

function expect(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw new Error(message)
  }
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

async function until(what: string, ok: () => unknown, ms = 5000) {
  for (let waited = 0; !ok(); waited += 20) {
    expect(waited < ms, `never ${what}`)
    // biome-ignore lint/performance/noAwaitInLoops: polling
    await sleep(20)
  }
}

const opened: Socket[] = []

/** A socket with a connection of its own, closed when its check ends. */
function open(options: Options = {}, path = '') {
  const socket = io(`${SERVER}${path}`, { forceNew: true, ...options })
  opened.push(socket)
  return socket
}

async function connected(options: Options = {}, path = '') {
  const socket = open(options, path)
  await until('connected', () => socket.connected)
  return socket
}

/** Connected, and past the upgrade where there is one. */
async function settled(options: Options) {
  const socket = await connected(options)
  const transports = options.transports ?? ['polling', 'websocket']
  if (transports.length > 1) {
    await until(
      'upgraded',
      () => socket.io.engine.transport.name === 'websocket'
    )
  }
  return socket
}

const ask = <T>(socket: Socket, event: string, ...args: unknown[]) =>
  socket.timeout(5000).emitWithAck(event, ...args) as Promise<T>

interface Echo {
  binary: boolean
  bytes: number
  sum: number
}

/** Sends `data` with its ack and says what the server got, and what came back. */
function echo(socket: Socket, data: unknown) {
  return new Promise<[Echo, unknown]>((resolve, reject) => {
    socket
      .timeout(8000)
      .emit('echo', data, (error: Error | null, got: Echo, back: unknown) =>
        error ? reject(error) : resolve([got, back])
      )
  })
}

async function bytes(socket: Socket, data: unknown, expected: number[]) {
  const [got, back] = await echo(socket, data)
  const sum = expected.reduce((a, b) => a + b, 0)
  expect(got.binary, 'the server did not get binary')
  expect(
    got.bytes === expected.length && got.sum === sum,
    `server got ${got.bytes} bytes, sum ${got.sum}`
  )
  expect(back instanceof ArrayBuffer, `came back as ${typeof back}`)
  expect(
    String(new Uint8Array(back)) === String(expected),
    'came back different'
  )
  return `${got.bytes} bytes both ways`
}

const view = new Uint8Array([9, 9, 1, 2, 255, 0, 9]).subarray(2, 6)

function binaryChecks(name: string, options: Options) {
  return {
    [`${name}: ArrayBuffer`]: async () =>
      bytes(
        await settled(options),
        new Uint8Array([1, 2, 255, 0]).buffer,
        [1, 2, 255, 0]
      ),
    [`${name}: Uint8Array view`]: async () =>
      bytes(await settled(options), view, [1, 2, 255, 0]),
    [`${name}: Blob`]: async () => {
      const text = 'blob ☕ é'
      const utf8 = [...new TextEncoder().encode(text)]
      return bytes(await settled(options), new Blob([text]), utf8)
    },
    [`${name}: 4 MB binary`]: async () => {
      const socket = await settled(options)
      const data = new Uint8Array(4 * 1024 * 1024).fill(3)
      const start = Date.now()
      const [got, back] = await echo(socket, data.buffer)
      expect(
        got.bytes === data.length && got.sum === data.length * 3,
        `server got ${got.bytes}`
      )
      expect(
        back instanceof ArrayBuffer && back.byteLength === data.length,
        'short on the way back'
      )
      return `${Date.now() - start} ms round trip`
    },
  }
}

function modeChecks(name: string, options: Options) {
  return {
    [`${name}: connects and settles`]: async () => {
      const socket = await connected(options)
      const first = socket.io.engine.transport.name
      let upgraded = ''
      socket.io.engine.once('upgrade', (transport) => {
        upgraded = transport.name
      })
      if (name === 'default') {
        await until('upgraded', () => upgraded || first === 'websocket')
        expect(first === 'polling', `started on ${first}`)
        expect(upgraded === 'websocket', `upgraded to ${upgraded}`)
      } else {
        await sleep(500)
        expect(first === name && !upgraded, `on ${first}, then ${upgraded}`)
      }
      const me = await ask<{ transport: string }>(socket, 'whoami')
      const last = socket.io.engine.transport.name
      expect(me.transport === last, `server says ${me.transport}, not ${last}`)
      return name === 'default' ? `${first} -> ${last}` : last
    },
    [`${name}: acks both ways, and ack timeout`]: async () => {
      const socket = await settled(options)
      socket.on('question', (n: number, ack: (answer: number) => void) =>
        ack(n * 7)
      )
      expect((await ask<number>(socket, 'ask')) === 42, 'server ack wrong')
      expect((await ask(socket, 'slow', 10)) === 'slow', 'ack wrong')
      const error = await socket
        .timeout(100)
        .emitWithAck('slow', 1000)
        .then(() => null)
        .catch((e: Error) => e)
      expect(error?.message.includes('timed out'), 'did not time out')
      return error?.message ?? ''
    },
    [`${name}: receives binary`]: async () => {
      const socket = await settled(options)
      const back = await ask<ArrayBuffer>(socket, 'bytes', 100_000)
      expect(
        back instanceof ArrayBuffer && back.byteLength === 100_000,
        `got ${back?.byteLength}`
      )
      expect(
        new Uint8Array(back).every((byte) => byte === 7),
        'wrong bytes'
      )
      return '100000 bytes as ArrayBuffer'
    },
    [`${name}: 4 MB multibyte string`]: async () => {
      const socket = await settled(options)
      const data = 'é☕😀 plain '.repeat(200_000)
      const start = Date.now()
      const [, back] = await echo(socket, data)
      expect(back === data, 'came back different')
      return `${data.length} chars in ${Date.now() - start} ms`
    },
    [`${name}: 1000 messages in order`]: async () => {
      const socket = await settled(options)
      const ticks: number[] = []
      socket.on('tick', (i: number) => ticks.push(i))
      socket.emit('burst', 1000)
      await until('got them all', () => ticks.length === 1000)
      expect(
        ticks.every((tick, i) => tick === i),
        'out of order'
      )
      return 'in order'
    },
    [`${name}: server restart, reconnect, offline buffer`]: async () => {
      const socket = await settled({ ...options, ...quick })
      const { id } = socket
      let reason = ''
      let attempts = 0
      socket.on('disconnect', (why) => {
        reason = why
      })
      socket.io.on('reconnect_attempt', () => {
        attempts += 1
      })
      socket.emit('restart', 1000)
      await until('disconnected', () => !socket.connected)
      socket.emit('note', 1)
      socket.volatile.emit('note', 99)
      socket.emit('note', 2)
      await until('reconnected', () => socket.connected, 8000)
      const notes = await ask<number[]>(socket, 'notes')
      // 99 has a check of its own.
      const kept = notes.filter((note) => note !== 99)
      expect(String(kept) === '1,2', `server has notes [${notes}]`)
      expect(socket.id !== id && attempts > 0, 'not a new connection')
      return `${reason}; ${attempts} attempts; buffered 1,2 in order`
    },
    // socket.io-client's own behaviour, the same in Node: a closed WebSocket transport
    // still says it is writable, so a volatile packet is buffered rather than dropped.
    [`${name}: volatile emit while offline is dropped`]: async () => {
      const socket = await settled({ ...options, ...quick })
      const mark = Date.now()
      socket.io.engine.close()
      expect(!socket.connected, 'still connected')
      socket.volatile.emit('note', mark)
      await until('reconnected', () => socket.connected)
      const notes = await ask<number[]>(socket, 'notes')
      expect(!notes.includes(mark), 'it was buffered and sent')
      return 'dropped'
    },
  }
}

export const checks: Record<string, () => Promise<string>> = {
  ...modeChecks('default', modes.default as Options),
  ...modeChecks('websocket', modes.websocket as Options),
  ...modeChecks('polling', modes.polling as Options),
  ...binaryChecks('default', modes.default as Options),
  ...binaryChecks('websocket', modes.websocket as Options),
  ...binaryChecks('polling', modes.polling as Options),
  'default, no upgrade: socket usable after a binary emit': async () => {
    const socket = await connected({ upgrade: false })
    try {
      socket.emit('echo', view, () => undefined)
    } catch {
      // Reported by the checks above; this one is about what is left.
    }
    const [, back] = await echo(socket, 'still here')
    expect(back === 'still here', 'wrong answer')
    return 'usable'
  },
  'namespaces share one connection, rooms reach only members': async () => {
    const manager = new Manager(SERVER)
    const main = manager.socket('/')
    const chat = manager.socket('/chat', { auth: { token: 'letmein' } })
    opened.push(main, chat)
    await until('connected', () => main.connected && chat.connected)
    const [member, outsider] = await Promise.all(
      [0, 1].map(() => connected({ auth: { token: 'letmein' } }, '/chat'))
    )
    expect(member && outsider, 'no sockets')
    const heard = { main: 0, chat: 0, member: 0, outsider: 0 }
    main.on('said', () => {
      heard.main += 1
    })
    chat.on('said', () => {
      heard.chat += 1
    })
    member.on('said', () => {
      heard.member += 1
    })
    outsider.on('said', () => {
      heard.outsider += 1
    })
    await ask(chat, 'join', 'blue')
    await ask(member, 'join', 'blue')
    await ask(chat, 'say', 'blue', 'hi')
    await sleep(300)
    expect(
      heard.chat === 1 && heard.member === 1 && !(heard.main + heard.outsider),
      JSON.stringify(heard)
    )
    return 'one manager, two namespaces; room of two'
  },
  'auth: object, function, and rejected': async () => {
    await connected({ auth: { token: 'letmein' } }, '/chat')
    await connected({ auth: (send) => send({ token: 'letmein' }) }, '/chat')
    const socket = open({ auth: { token: 'no' } }, '/chat')
    let error: (Error & { data?: { code: number } }) | undefined
    socket.on('connect_error', (e) => {
      error = e
    })
    await until('rejected', () => error)
    expect(error?.data?.code === 401 && !socket.active, String(error))
    return `${error.message}, data.code 401`
  },
  'extraHeaders: default transports': () => header({ transports: undefined }),
  'extraHeaders: polling only': () => header({ transports: ['polling'] }),
  'extraHeaders: websocket only': () => header({ transports: ['websocket'] }),
  'server drops the transport: state recovery': async () => {
    const socket = await connected(quick)
    let missed = ''
    socket.on('missed', (text: string) => {
      missed = text
    })
    // Recovery needs one event from the server to say where the client was.
    await ask(socket, 'whoami')
    await sleep(100)
    const { id } = socket
    socket.emit('later', 100)
    await sleep(20)
    socket.io.engine.close()
    await until('reconnected', () => socket.connected)
    await until('given what it missed', () => missed)
    expect(socket.recovered && socket.id === id, 'not recovered')
    return `same id, got '${missed}'`
  },
  'server disconnect stays down until connect()': async () => {
    const socket = await connected(quick)
    let reason = ''
    socket.on('disconnect', (why) => {
      reason = why
    })
    socket.emit('kick')
    await until('disconnected', () => reason)
    await sleep(600)
    expect(
      reason === 'io server disconnect' && !socket.connected && !socket.active,
      reason
    )
    socket.connect()
    await until('connected again', () => socket.connected)
    return reason
  },
  'client disconnect reaches the server': async () => {
    const other = await connected()
    const socket = await settled({})
    const { id } = socket
    socket.disconnect()
    await sleep(200)
    const reason = await ask<string>(other, 'reason', id)
    expect(reason === 'client namespace disconnect', String(reason))
    return reason
  },
  'retries until the server answers': async () => {
    const socket = await connected({ retries: 3, ackTimeout: 200 })
    const count = await new Promise<number>((resolve, reject) => {
      socket.emit(
        'flaky',
        String(Date.now()),
        (error: Error | null, n: number) => (error ? reject(error) : resolve(n))
      )
    })
    expect(count === 3, `answered on try ${count}`)
    return 'answered on the third try'
  },
  'no server: connect_error, then gives up': async () => {
    const socket = io('http://127.0.0.1:1', {
      forceNew: true,
      reconnectionAttempts: 2,
      ...quick,
    })
    opened.push(socket)
    let errors = 0
    let failed = false
    socket.on('connect_error', () => {
      errors += 1
    })
    socket.io.on('reconnect_failed', () => {
      failed = true
    })
    await until('gave up', () => failed)
    expect(errors === 3, `${errors} errors`)
    return `${errors} connect_error, reconnect_failed`
  },
  'heartbeat pings arrive': async () => {
    const socket = await connected()
    let pings = 0
    socket.io.on('ping', () => {
      pings += 1
    })
    await until('two pings', () => pings >= 2)
    expect(socket.connected, 'dropped')
    return `${pings} pings`
  },
}

async function header(options: Options) {
  const socket = await connected({
    ...options,
    extraHeaders: { 'x-api-key': 'k1' },
  })
  const me = await ask<{ header: string | null }>(socket, 'whoami')
  expect(me.header === 'k1', `server got x-api-key: ${me.header}`)
  return 'server got x-api-key'
}

export async function run(
  report: (ok: boolean, name: string, detail: string) => void
) {
  for (const [name, check] of Object.entries(checks)) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: one at a time, to say which broke
      const detail = await Promise.race([
        check(),
        sleep(20_000).then(() => {
          throw new Error('check timed out')
        }),
      ])
      report(true, name, detail)
    } catch (error) {
      report(false, name, String(error).slice(0, 200))
    }
    for (const socket of opened.splice(0)) {
      socket.disconnect()
    }
  }
}

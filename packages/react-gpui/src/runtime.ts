// Globals React itself needs. Always installed, before React loads.

import { call, on } from './host'

const g = globalThis as any

function format(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.stack || String(value)

  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

const log =
  (level: string) =>
  (...args: unknown[]) =>
    call('log', { level, message: args.map(format).join(' ') })

g.console = {
  log: log('log'),
  info: log('info'),
  warn: log('warn'),
  error: log('error'),
  debug: log('debug'),
  trace: log('debug'),
}

type Timer = { fn: (...args: unknown[]) => void; args: unknown[]; repeat?: number }

const timers = new Map<number, Timer>()
let nextTimer = 1

const delay = (ms: unknown) => Math.max(0, Number(ms) || 0)

function schedule(timer: Timer, ms: number) {
  const id = nextTimer++

  timers.set(id, timer)
  call('timer', { id, ms })

  return id
}

on('timer', (id: number) => {
  const timer = timers.get(id)

  if (!timer) return

  if (timer.repeat === undefined) timers.delete(id)
  else call('timer', { id, ms: timer.repeat })

  timer.fn(...timer.args)
})

const clear = (id: number) => {
  timers.delete(id)
}

g.setTimeout = (fn: Timer['fn'], ms?: number, ...args: unknown[]) => schedule({ fn, args }, delay(ms))
g.setInterval = (fn: Timer['fn'], ms?: number, ...args: unknown[]) =>
  schedule({ fn, args, repeat: delay(ms) }, delay(ms))
g.setImmediate = (fn: Timer['fn'], ...args: unknown[]) => schedule({ fn, args }, 0)
g.requestAnimationFrame = (fn: (time: number) => void) => schedule({ fn: () => fn(g.performance.now()), args: [] }, 16)
g.clearTimeout = g.clearInterval = g.clearImmediate = g.cancelAnimationFrame = clear

g.performance ??= { now: () => call<number>('now') }
g.queueMicrotask ??= (fn: () => void) => {
  Promise.resolve()
    .then(fn)
    .catch((error) => g.setTimeout(() => {
      throw error
    }))
}

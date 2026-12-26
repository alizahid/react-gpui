// Globals React itself needs. Always installed, before React loads.

import { call, globals, on } from './host'

function format(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (value instanceof Error) {
    return value.stack || String(value)
  }

  try {
    // `undefined` for a function or a symbol, whatever the declared type says.
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

const log =
  (level: string) =>
  (...args: unknown[]) =>
    call('log', {
      level,
      message: args.map(format).join(' '),
    })

globals.console = {
  log: log('log'),
  info: log('info'),
  warn: log('warn'),
  error: log('error'),
  debug: log('debug'),
  trace: log('debug'),
  // Packages call it without asking whether it is here.
  assert: (condition: unknown, ...args: unknown[]) => {
    if (!condition) {
      log('error')('Assertion failed:', ...args)
    }
  },
}

// Hermes says nothing by itself of a promise that is rejected and that nobody caught.
globals.HermesInternal?.enablePromiseRejectionTracker?.({
  allRejections: true,
  onUnhandled: (_id: number, error: unknown) =>
    globals.console.error('Uncaught (in promise):', error),
  // Without this it has words of its own for one that is caught after all.
  onHandled: () => undefined,
})

interface Timer {
  args: unknown[]
  fn: (...args: unknown[]) => void
  repeat?: number
}

// The `process.env.PUBLIC_` variables that are set are written into the bundle. This is for one
// that is not, which is then `undefined` rather than an error.
globals.process ??= {
  env: {},
}

const timers = new Map<number, Timer>()
let nextTimer = 1

const delay = (ms: unknown) => Math.max(0, Number(ms) || 0)

function schedule(timer: Timer, ms: number) {
  const id = nextTimer

  nextTimer += 1

  timers.set(id, timer)
  call('timer', {
    id,
    ms,
  })

  return id
}

on('timer', (id: number) => {
  const timer = timers.get(id)

  if (!timer) {
    return
  }

  if (timer.repeat === undefined) {
    timers.delete(id)
  } else {
    call('timer', {
      id,
      ms: timer.repeat,
    })
  }

  timer.fn(...timer.args)
})

const clear = (id: number) => {
  timers.delete(id)
}

globals.setTimeout = (fn: Timer['fn'], ms?: number, ...args: unknown[]) =>
  schedule(
    {
      fn,
      args,
    },
    delay(ms)
  )
globals.setInterval = (fn: Timer['fn'], ms?: number, ...args: unknown[]) =>
  schedule(
    {
      fn,
      args,
      repeat: delay(ms),
    },
    delay(ms)
  )
globals.setImmediate = (fn: Timer['fn'], ...args: unknown[]) =>
  schedule(
    {
      fn,
      args,
    },
    0
  )
/** What is to be called for the next frame. All of it is called at once, and so drawn at once. */
const frames = new Map<number, (time: number) => void>()
let framed = false

on('frame', () => {
  const now = globals.performance.now()

  // From here on, what is asked for is for the frame after this one.
  framed = false

  for (const id of [...frames.keys()]) {
    const fn = frames.get(id)

    // One before it may have cancelled it.
    frames.delete(id)

    try {
      fn?.(now)
    } catch (error) {
      globals.console.error(error)
    }
  }
})

globals.requestAnimationFrame = (fn: (time: number) => void) => {
  const id = nextTimer

  nextTimer += 1
  frames.set(id, fn)

  if (!framed) {
    framed = true
    call('frame')
  }

  return id
}
globals.cancelAnimationFrame = (id: number) => {
  frames.delete(id)
}
globals.clearTimeout = clear
globals.clearInterval = clear
globals.clearImmediate = clear

globals.performance ??= {
  now: () => call<number>('now'),
}

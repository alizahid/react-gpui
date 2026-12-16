// biome-ignore-all lint/performance/noAwaitInLoops: waiting is the point
import { Text } from '@react-gpui/core'
import type { ReactNode } from 'react'
import { Component } from 'react'

export const colors = {
  background: '#0f172a',
  surface: '#1e293b',
  border: '#334155',
  text: '#e2e8f0',
  muted: '#94a3b8',
  good: '#4ade80',
  bad: '#f87171',
} as const

export const box = {
  padding: 6,
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: 6,
} as const

/** A check gives what it saw, or throws. `undefined` is "cannot be told this run". */
type Seen = string | undefined
export type Checks = Record<string, () => Seen | Promise<Seen>>

export function expect(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw new Error(message)
  }
}

export const sleep = (ms: number) =>
  new Promise<void>((done) => setTimeout(done, ms))

/** Waits until `ready` is true. */
export async function until(ready: () => unknown, what: string, ms = 4000) {
  const end = performance.now() + ms
  while (!(await ready())) {
    expect(performance.now() < end, `never happened: ${what}`)
    await sleep(10)
  }
}

class Boundary extends Component<
  { children: ReactNode; fail: (error: Error) => void },
  { error?: Error }
> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error) {
    this.props.fail(error)
  }
  render() {
    return this.state.error ? (
      <Text style={{ color: colors.bad }}>{this.state.error.message}</Text>
    ) : (
      this.props.children
    )
  }
}

export const stage: {
  show: (node: ReactNode) => void
  /** Puts a `<Window>` beside the app's: one inside another is never opened. */
  open: (window: ReactNode) => void
} = {
  show: () => undefined,
  open: () => undefined,
}

/** A check that needs a component: it is rendered, calls `done`, and is taken out. */
export async function probe<T>(
  render: (done: (value: T) => void) => ReactNode
) {
  try {
    return await new Promise<T>((resolve, reject) => {
      stage.show(<Boundary fail={reject}>{render(resolve)}</Boundary>)
    })
  } finally {
    stage.show(null)
  }
}

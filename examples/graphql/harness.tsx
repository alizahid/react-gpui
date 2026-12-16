// What the checks are written with: assertions, waiting, the local server, and a place to
// render the components that the hook checks need.

import { Text } from '@react-gpui/core'
import type { ReactNode } from 'react'
import { Component } from 'react'

export const SERVER = 'http://127.0.0.1:4323'
export const HTTP = `${SERVER}/graphql`
export const WS = 'ws://127.0.0.1:4323/graphql'

export const colors = {
  background: '#0f172a',
  surface: '#1e293b',
  border: '#334155',
  text: '#e2e8f0',
  muted: '#94a3b8',
  good: '#4ade80',
  bad: '#f87171',
} as const

export type Checks = Record<string, () => Promise<string>>

export function expect(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw new Error(message)
  }
}

export const sleep = (ms: number) =>
  new Promise<void>((done) => setTimeout(done, ms))

/** Waits until `ready` says so, and throws with `what` if it does not. */
export async function until(
  ready: () => unknown,
  what: string,
  ms = 6000
): Promise<void> {
  const end = performance.now() + ms
  // biome-ignore lint/performance/noAwaitInLoops: it polls
  while (!(await ready())) {
    expect(performance.now() < end, `never: ${what}`)
    await sleep(20)
  }
}

/** How many of a thing the server has seen, or has open. */
export async function count(key: string) {
  const response = await fetch(HTTP, {
    body: JSON.stringify({ query: `{ count(key: "${key}") }` }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  })
  const { data } = (await response.json()) as { data: { count: number } }
  return data.count
}

/**
 * Ends every WebSocket and event stream the server has open: as a failing network would, or,
 * when `clean`, with the close frame of a server restarting.
 */
export async function drop(clean = false) {
  const response = await fetch(`${SERVER}/drop${clean ? '?clean' : ''}`)
  return ((await response.json()) as { dropped: number }).dropped
}

export class Boundary extends Component<
  { children: ReactNode; onError: (error: Error) => void },
  { error?: Error }
> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error) {
    this.props.onError(error)
  }
  render() {
    return this.state.error ? (
      <Text style={{ color: colors.muted }}>{this.state.error.message}</Text>
    ) : (
      this.props.children
    )
  }
}

type Done = (detail: string | Error) => void

export interface Probe {
  id: number
  node: ReactNode
}

let next = 0
export const stage: { show: (probe: Probe) => void } = {
  show: () => undefined,
}

/** A check that needs a component: it is rendered, and calls `done` when it knows. */
export function probe(
  render: (done: Done) => ReactNode,
  onError?: (error: Error, done: Done) => void
) {
  return new Promise<string>((resolve, reject) => {
    const done: Done = (detail) =>
      detail instanceof Error ? reject(detail) : resolve(detail)
    next += 1
    stage.show({
      id: next,
      node: (
        <Boundary
          onError={(error) => (onError ? onError(error, done) : reject(error))}
        >
          {render(done)}
        </Boundary>
      ),
    })
  })
}

import { Text, View } from '@react-gpui/core'
import type { ReactNode } from 'react'
import { Component } from 'react'

export const SERVER = 'http://127.0.0.1:4318'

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

export type Checks = Record<string, () => Promise<string>>

export function expect(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw new Error(message)
  }
}

export const sleep = (ms: number) =>
  new Promise<void>((done) => setTimeout(done, ms))

// biome-ignore lint/style/useReactFunctionComponents: an error boundary is a class
export class Boundary extends Component<
  {
    children: ReactNode
    fallback: (error: Error, reset: () => void) => ReactNode
  },
  { error?: Error }
> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  reset = () => this.setState({ error: undefined })
  render() {
    return this.state.error
      ? this.props.fallback(this.state.error, this.reset)
      : this.props.children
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
export function probe(render: (done: Done) => ReactNode) {
  return new Promise<string>((resolve, reject) => {
    const done: Done = (detail) =>
      detail instanceof Error ? reject(detail) : resolve(detail)
    next += 1
    stage.show({
      id: next,
      node: (
        <Boundary
          fallback={(error) => {
            reject(error)
            return <Text style={{ color: colors.bad }}>{error.message}</Text>
          }}
        >
          {render(done)}
        </Boundary>
      ),
    })
  })
}

export function Line({
  ok,
  name,
  detail,
}: {
  ok: boolean
  name: string
  detail: string
}) {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Text style={{ color: ok ? colors.good : colors.bad, width: 34 }}>
        {ok ? 'PASS' : 'FAIL'}
      </Text>
      <Text style={{ width: 250 }}>{name}</Text>
      <Text style={{ color: colors.muted, flex: 1, minWidth: 0 }}>
        {detail}
      </Text>
    </View>
  )
}

// biome-ignore-all lint/performance/noAwaitInLoops: polling
import { Text } from '@react-gpui/core'
import type { ReactNode } from 'react'

export type Checks = Record<string, () => Promise<string>>

export function expect(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw new Error(message)
  }
}

export const sleep = (ms: number) =>
  new Promise<void>((done) => setTimeout(done, ms))

/** Waits for something to become true. */
export async function until(
  done: () => boolean | Promise<boolean>,
  what: string,
  ms = 5000
) {
  const end = Date.now() + ms
  while (!(await done())) {
    expect(Date.now() < end, `timed out waiting for ${what}`)
    await sleep(20)
  }
}

/** What a promise failed with. Fails when it did not. */
export async function failure(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    return error as Error
  }
  throw new Error('it did not fail')
}

export const stage: { show: (node: ReactNode) => void } = {
  show: () => undefined,
}

/** A check that needs a component: it is rendered, and calls `done` when it knows. */
export function probe(
  render: (done: (detail: string | Error) => void) => ReactNode
) {
  return new Promise<string>((resolve, reject) => {
    stage.show(
      render((detail) =>
        detail instanceof Error ? reject(detail) : resolve(detail)
      )
    )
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
    <Text style={{ color: ok ? '#4ade80' : '#f87171' }}>
      {`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`}
    </Text>
  )
}

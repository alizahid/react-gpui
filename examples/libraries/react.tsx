// biome-ignore-all lint/suspicious/noShadow: a named function inside memo
// What React 19 itself brings, through this renderer.
// Suspense, lazy and transitions fail at random while core's reconciler lacks
// `suspendOnActiveViewTransition`: React calls it as it commits one of those.

import { Text, View } from '@react-gpui/core'
import {
  createContext,
  lazy,
  memo,
  Suspense,
  startTransition,
  use,
  useActionState,
  useDeferredValue,
  useEffect,
  useOptimistic,
  useState,
  useTransition,
} from 'react'
import type { Checks } from './harness'
import { Boundary, expect, probe, sleep } from './harness'

const Lazy = lazy(() => import('./lazy'))
const Theme = createContext('from context')

function Read({
  promise,
  done,
}: {
  promise: Promise<string>
  done: (text: string) => void
}) {
  const value = use(promise)
  const context = use(Theme)
  useEffect(() => done(`${value}, ${context}`), [value, context, done])
  return <Text>{value}</Text>
}

function Fallback({ seen }: { seen: () => void }) {
  useEffect(seen, [seen])
  return <Text>loading…</Text>
}

function Explode({ when }: { when: 'render' | 'effect' }) {
  useEffect(() => {
    if (when === 'effect') {
      throw new Error('[expected] from an effect')
    }
  }, [when])
  if (when === 'render') {
    throw new Error('[expected] from render')
  }
  return null
}

function Recovers({
  when,
  done,
}: {
  when: 'render' | 'effect'
  done: (detail: string) => void
}) {
  const [broken, setBroken] = useState(true)
  const [caught, setCaught] = useState('')
  useEffect(() => {
    if (!broken && caught) {
      done(`caught "${caught}", then reset`)
    }
  }, [broken, caught, done])
  return (
    <Boundary
      fallback={(error, reset) => (
        <Reset
          onReset={() => {
            setCaught(error.message)
            setBroken(false)
            reset()
          }}
        />
      )}
    >
      {broken ? <Explode when={when} /> : <Text>recovered</Text>}
    </Boundary>
  )
}

function Reset({ onReset }: { onReset: () => void }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: once
  useEffect(onReset, [])
  return <Text>caught</Text>
}

const Slow = memo(function Slow({ value }: { value: number }) {
  return <Text>{`slow ${value}`}</Text>
})

function Deferred({ done }: { done: (detail: string | Error) => void }) {
  const [value, setValue] = useState(0)
  const [isPending, start] = useTransition()
  const deferred = useDeferredValue(value)
  const [seen] = useState({ lagged: false, pending: false })
  seen.lagged ||= value !== deferred
  seen.pending ||= isPending

  useEffect(() => {
    start(() => setValue(1))
  }, [])
  useEffect(() => {
    if (value === 1) {
      startTransition(() => setValue(2))
      setValue((v) => v)
    }
    if (value === 2) {
      setTimeout(() => setValue(3), 0)
    }
    if (value === 3 && deferred === 3) {
      done(
        seen.lagged && seen.pending
          ? 'isPending seen; deferred value lagged, then caught up'
          : new Error(`lagged ${seen.lagged}, pending ${seen.pending}`)
      )
    }
  }, [value, deferred, done, seen])

  return <Slow value={deferred} />
}

function Actions({ done }: { done: (detail: string | Error) => void }) {
  const [total, add, isPending] = useActionState(
    async (sum: number, by: number) => {
      await sleep(50)
      return sum + by
    },
    0
  )
  const [shown, guess] = useOptimistic(total, (sum, by: number) => sum + by)
  const [seen] = useState({ optimistic: false, pending: false })
  seen.optimistic ||= shown === 5 && total === 0
  seen.pending ||= isPending

  useEffect(() => {
    startTransition(() => {
      guess(5)
      add(5)
    })
  }, [add, guess])
  useEffect(() => {
    if (total === 5 && !isPending) {
      done(
        seen.optimistic && seen.pending
          ? 'optimistic 5 shown while pending, then real 5'
          : new Error(JSON.stringify(seen))
      )
    }
  }, [total, isPending, done, seen])

  return <Text>{`action total ${shown}`}</Text>
}

export const reactChecks: Checks = {
  'Suspense + use(promise), use(context)': () => {
    let fellBack = false
    const promise = sleep(50).then(() => 'resolved')
    return probe((done) => (
      <Suspense
        fallback={
          <Fallback
            seen={() => {
              fellBack = true
            }}
          />
        }
      >
        <Read
          done={(text) =>
            done(
              fellBack
                ? `fallback, then ${text}`
                : new Error('no fallback seen')
            )
          }
          promise={promise}
        />
      </Suspense>
    ))
  },
  'use(rejected) reaches the error boundary': async () => {
    const promise = sleep(50).then(() => {
      throw new Error('[expected] rejected')
    })
    try {
      await probe((done) => (
        <Suspense fallback={<Text>…</Text>}>
          <Read done={done} promise={promise} />
        </Suspense>
      ))
    } catch (error) {
      const { message } = error as Error
      expect(message === '[expected] rejected', message)
      return 'caught'
    }
    throw new Error('not caught')
  },
  'React.lazy(import())': () =>
    probe((done) => (
      <Suspense fallback={<Text>…</Text>}>
        <Lazy done={() => done('loaded')} />
      </Suspense>
    )),
  'error boundary: render, and reset': () =>
    probe((done) => (
      <View>
        <Recovers done={done} when="render" />
      </View>
    )),
  'error boundary: effect, and reset': () =>
    probe((done) => <Recovers done={done} when="effect" />),
  'useTransition + useDeferredValue': () =>
    probe((done) => <Deferred done={done} />),
  'useActionState + useOptimistic': () =>
    probe((done) => <Actions done={done} />),
}

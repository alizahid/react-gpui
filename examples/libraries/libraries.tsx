// biome-ignore-all lint/correctness/useExhaustiveDependencies: probes run once, when first shown
// biome-ignore-all lint/suspicious/useAwait: a check is a promise
// zustand, jotai, TanStack Query, zod and react-hook-form.

import { zodResolver } from '@hookform/resolvers/zod'
import { Text, View } from '@react-gpui/core'
import { storage } from '@react-gpui/storage'
import { TextField } from '@react-gpui/ui'
import {
  environmentManager,
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useSuspenseQuery,
} from '@tanstack/react-query'
import { atom, createStore, Provider, useAtom, useAtomValue } from 'jotai'
import { atomWithStorage, createJSONStorage } from 'jotai/utils'
import type { ReactNode } from 'react'
import { Suspense, useEffect, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { create } from 'zustand'
import { persist, createJSONStorage as zustandJSON } from 'zustand/middleware'
import type { Checks } from './harness'
import { box, colors, expect, probe, SERVER, sleep } from './harness'

// `storage` in the shape the two libraries ask for: strings by name.
const strings = {
  getItem: (key: string) => storage.get<string>(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
}

interface Counter {
  add: () => void
  count: number
  launches: number
}

const useCounter = create<Counter>()(
  persist(
    (set) => ({
      count: 0,
      launches: 0,
      add: () => set((state) => ({ count: state.count + 1 })),
    }),
    { name: 'zustand', storage: zustandJSON(() => strings) }
  )
)
const hydratedAtOnce = useCounter.persist.hasHydrated()
useCounter.setState((state) => ({ launches: state.launches + 1 }))

const countAtom = atomWithStorage(
  'jotai',
  0,
  createJSONStorage<number>(() => strings),
  { getOnInit: true }
)
const doubleAtom = atom((get) => get(countAtom) * 2)
const laterAtom = atom(async () => {
  await sleep(30)
  return 'async atom'
})
const jotai = createStore()

function Counted({ done }: { done: (detail: string | Error) => void }) {
  const { count, launches, add } = useCounter()
  const [start] = useState(count)
  useEffect(add, [])
  useEffect(() => {
    if (count > start) {
      done(`count ${count}, launch ${launches}, hydrated at once`)
    }
  }, [count, start, launches, done])
  return <Text>{`zustand ${count}`}</Text>
}

function Atoms({ done }: { done: (detail: string | Error) => void }) {
  const [count, setCount] = useAtom(countAtom)
  const [double] = useAtom(doubleAtom)
  // Suspends until it is in.
  const later = useAtomValue(laterAtom)
  const [start] = useState(count)
  useEffect(() => setCount((n) => n + 1), [setCount])
  useEffect(() => {
    if (count > start) {
      done(
        double === count * 2 && storage.get('jotai') === String(count)
          ? `count ${count} (kept), double ${double}, ${later}`
          : new Error(`stored ${storage.get('jotai')}`)
      )
    }
  }, [count, start, double, later, done])
  return <Text>{`jotai ${count}`}</Text>
}

const withClient = (node: ReactNode, client = new QueryClient()) => (
  <QueryClientProvider client={client}>{node}</QueryClientProvider>
)

const json = async (path: string) => {
  const response = await fetch(SERVER + path)
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }
  return response.json()
}

type Done = (detail: string | Error) => void

function Query({ done }: { done: Done }) {
  const [key] = useState(() => crypto.randomUUID())
  const query = useQuery({
    queryKey: ['q', key],
    queryFn: () => json(`/flaky?key=${key}`),
  })
  const mutation = useMutation({
    mutationFn: () => json('/json'),
    onSuccess: () => query.refetch(),
  })
  const pages = useInfiniteQuery({
    queryKey: ['pages'],
    queryFn: ({ pageParam }) => Promise.resolve(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => last + 1,
  })
  useEffect(() => {
    if (query.data?.count === 1 && mutation.isIdle) {
      mutation.mutate()
    }
    if (pages.data?.pages.length === 1) {
      pages.fetchNextPage()
    }
    if (query.data?.count === 2 && pages.data?.pages.length === 2) {
      done('fetched, mutated, refetched, two pages')
    }
  }, [query.data, mutation, pages, done])
  return <Text>{`query ${query.data?.count ?? '…'}`}</Text>
}

function Suspended({ done }: { done: Done }) {
  const { data } = useSuspenseQuery({
    queryKey: ['suspense'],
    queryFn: () => json('/json'),
  })
  useEffect(() => done(data.hello), [data, done])
  return <Text>{data.hello}</Text>
}

function Retries({ done }: { done: Done }) {
  const [key] = useState(() => crypto.randomUUID())
  const query = useQuery({
    queryKey: ['retry', key],
    queryFn: () => json(`/flaky?fail=1&key=${key}`),
  })
  useEffect(() => {
    if (query.isSuccess) {
      done('failed once, retried by itself')
    }
    if (query.isError) {
      done(new Error(`no retry: ${query.error.message}`))
    }
  }, [query.isSuccess, query.isError, query.error, done])
  return <Text>{`retry: ${query.status}`}</Text>
}

function Polls({ done }: { done: Done }) {
  const [calls] = useState({ count: 0 })
  const [key] = useState(() => crypto.randomUUID())
  const [over, setOver] = useState(false)
  useQuery({
    queryKey: ['poll', key],
    queryFn: () => {
      calls.count += 1
      return calls.count
    },
    refetchInterval: over ? false : 100,
  })
  useEffect(() => {
    sleep(700).then(() => {
      setOver(true)
      done(
        calls.count > 3
          ? `${calls.count} fetches in 700ms`
          : new Error(`${calls.count} fetch in 700ms at an interval of 100ms`)
      )
    })
  }, [calls, done])
  return <Text>polling</Text>
}

/** What TanStack Query decides by itself, from whether there is a `window`. */
const byWindow = () =>
  typeof (globalThis as { window?: unknown }).window === 'undefined'

const schema = z.object({
  email: z.email('not an email'),
  age: z.coerce.number().int().min(18, 'too young'),
})

interface Fields {
  age: string
  email: string
}

const field = { ...box, width: 180 }

function Form({ done }: { done: Done }) {
  const [log] = useState<string[]>([])
  const form = useForm<Fields, unknown, z.output<typeof schema>>({
    defaultValues: { email: '', age: '' },
    resolver: zodResolver(schema) as never,
  })
  const { control, handleSubmit, setValue, setFocus, formState } = form
  const { errors } = formState
  const [sent, setSent] = useState('')

  useEffect(() => {
    const submit = () =>
      handleSubmit(
        (data) => {
          log.push('valid')
          setSent(JSON.stringify(data))
        },
        () => log.push('invalid')
      )()
    const run = async () => {
      await submit()
      expect(form.getFieldState('email').error, 'no error for empty email')
      setValue('email', 'a@b.co', { shouldValidate: true })
      setValue('age', '30', { shouldValidate: true })
      await submit()
      expect(log.join() === 'invalid,valid', log.join())
      setValue('age', '3', { shouldValidate: true })
      await submit()
      setFocus('age')
      // GPUI tells of focus only in the window in front, which the app may not be.
      await sleep(300)
      const focused = log.includes('focus')
        ? 'setFocus fired onFocus'
        : 'setFocus not checked: the window is not in front'
      return `invalid, valid, coerced by zod; ${focused}`
    }
    run().then(done, done)
  }, [])

  return (
    <View style={{ gap: 4 }}>
      {(['email', 'age'] as const).map((name) => (
        <Controller
          control={control}
          key={name}
          name={name}
          render={({ field: { ref, onBlur, onChange, value } }) => (
            <TextField
              onBlur={onBlur}
              onChange={(event) => onChange(event.value)}
              onFocus={() => log.push('focus')}
              placeholder={name}
              ref={ref}
              style={field}
              value={value}
            />
          )}
        />
      ))}
      <Text style={{ color: colors.bad }}>
        {errors.age?.message ?? errors.email?.message ?? ''}
      </Text>
      <Text>{sent}</Text>
    </View>
  )
}

/** `register` is how the web does it, spread onto an `<input>`. */
function Registered({ done }: { done: Done }) {
  const form = useForm({ defaultValues: { name: '' } })
  useEffect(() => {
    const { onChange } = form.register('name')
    // What a TextField hands `onChange` when typed in.
    onChange({ type: 'change', value: 'typed' } as never)
    const got = form.getValues('name')
    done(
      got === 'typed'
        ? 'value read'
        : new Error(`value is ${JSON.stringify(got)}`)
    )
  }, [form, done])
  return <Text>register</Text>
}

export const libraryChecks: Checks = {
  'zustand + persist over storage': async () => {
    expect(hydratedAtOnce, 'not hydrated synchronously')
    const detail = await probe((done) => <Counted done={done} />)
    const kept = JSON.parse(storage.get<string>('zustand') ?? '{}')
    expect(kept.state?.count === useCounter.getState().count, 'not stored')
    return detail
  },
  'zustand persist, default storage': async () => {
    const store = create(persist(() => ({ n: 1 }), { name: 'zustand-default' }))
    expect(store.persist, 'no persist API: window.localStorage is missing')
    store.setState({ n: 2 })
    return 'persisted'
  },
  'jotai: atoms, async, atomWithStorage': () =>
    probe((done) => (
      <Provider store={jotai}>
        <Suspense fallback={<Text>…</Text>}>
          <Atoms done={done} />
        </Suspense>
      </Provider>
    )),
  'jotai atomWithStorage, default storage': async () => {
    const plain = atomWithStorage('jotai-default', 0)
    const store = createStore()
    const stop = store.sub(plain, () => undefined)
    store.set(plain, 1)
    stop()
    expect(
      storage.get('jotai-default') !== undefined,
      'silently kept in memory only'
    )
    return 'persisted'
  },
  'react-query: query, mutation, infinite': () => {
    environmentManager.setIsServer(byWindow)
    return probe((done) => withClient(<Query done={done} />))
  },
  'react-query: useSuspenseQuery': () =>
    probe((done) =>
      withClient(
        <Suspense fallback={<Text>…</Text>}>
          <Suspended done={done} />
        </Suspense>
      )
    ),
  'react-query: default retry': () =>
    probe((done) => withClient(<Retries done={done} />)),
  'react-query: refetchInterval': () =>
    probe((done) => withClient(<Polls done={done} />)),
  'react-query: retry after setIsServer(false)': () => {
    environmentManager.setIsServer(() => false)
    return probe((done) => withClient(<Retries done={done} />))
  },
  'react-query: interval after setIsServer(false)': () =>
    probe((done) => withClient(<Polls done={done} />)),
  'zod: parse, transform, async refine, JSON schema': async () => {
    const parsed = await z
      .object({
        n: z.string().transform(Number),
        when: z.iso.date(),
        tag: z.enum(['a', 'b']).default('a'),
      })
      .refine(async (o) => o.n > 0)
      .parseAsync({ n: '2', when: '2026-01-01' })
    expect(parsed.n === 2 && parsed.tag === 'a', JSON.stringify(parsed))
    const bad = z.email().safeParse('nope')
    expect(!bad.success, 'accepted a bad email')
    expect(z.toJSONSchema(z.string()).type === 'string', 'no schema')
    return 'ok'
  },
  'react-hook-form: Controller + zodResolver': () =>
    probe((done) => <Form done={done} />),
  'react-hook-form: register() on TextField': () =>
    probe((done) => <Registered done={done} />),
}

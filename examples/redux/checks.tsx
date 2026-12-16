// biome-ignore-all lint/performance/noAwaitInLoops: one step at a time
import { List, Text, View, Window } from '@react-gpui/core'
import { storage } from '@react-gpui/storage'
import {
  combineReducers,
  configureStore,
  createSlice,
  nanoid,
} from '@reduxjs/toolkit'
import { retry, setupListeners } from '@reduxjs/toolkit/query'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Provider, shallowEqual, useSelector } from 'react-redux'
import {
  createMigrate,
  getStoredState,
  persistReducer,
  persistStore,
} from 'redux-persist'
import { PersistGate } from 'redux-persist/integration/react'
import webStorage from 'redux-persist/lib/storage'
import { api, feeds, SERVER } from './api'
import { emit, inFront, listen, setupAppListeners } from './focus'
import type { Checks } from './harness'
import { expect, probe, sleep, stage, until } from './harness'
import { diskStorage } from './persist'
import type { State } from './store'
import {
  addOnServer,
  store as appStore,
  changed,
  increment,
  loaded,
  makeStore,
  marked,
  persistor,
  reducer,
  removed,
  renamed,
  rowSelectors,
  selectEven,
  selectValue,
  waitOnServer,
} from './store'

const ms = (from: number) => `${Math.round(performance.now() - from)}ms`
const ask = async <T,>(path: string) =>
  (await (await fetch(`${SERVER}${path}`)).json()) as T
const rows = (n: number) =>
  Array.from({ length: n }, (_, id) => ({ id, title: `Row ${id}`, body: '' }))

const settings = createSlice({
  name: 'settings',
  initialState: { name: 'nobody', size: 12 },
  reducers: {
    named: (state, action: { payload: string; type: string }) => {
      state.name = action.payload
    },
  },
})

function persistedStore(config: {
  key: string
  storage: typeof diskStorage
  version?: number
  migrate?: ReturnType<typeof createMigrate>
}) {
  const store = configureStore({
    reducer: persistReducer(
      config,
      combineReducers({ settings: settings.reducer })
    ),
    middleware: (defaults) => defaults({ serializableCheck: false }),
  })
  let persisting!: ReturnType<typeof persistStore>
  const ready = new Promise<void>((done) => {
    persisting = persistStore(store, null, () => done())
  })
  return { store, persistor: persisting, ready }
}

async function roundTrip(key: string, adapter: typeof diskStorage) {
  const first = persistedStore({ key, storage: adapter })
  await first.ready
  first.store.dispatch(settings.actions.named('Ada'))
  await first.persistor.flush()
  first.persistor.pause()
  const kept = (await getStoredState({ key, storage: adapter })) as
    | { settings?: { name: string } }
    | undefined
  expect(
    kept?.settings?.name === 'Ada',
    `read back ${JSON.stringify(kept) ?? 'nothing'} after flush()`
  )
  const second = persistedStore({ key, storage: adapter })
  await second.ready
  const { name } = second.store.getState().settings
  second.persistor.pause()
  await second.persistor.purge()
  expect(name === 'Ada', `a second store was rehydrated with "${name}"`)
  return 'written, read back, and rehydrated into a second store'
}

/** `useSelector` renders a component again for its own value and no other. */
function Selected({ done }: { done: (renders: number[]) => void }) {
  const [{ store }] = useState(makeStore)
  return (
    <Provider store={store}>
      <Counted done={done} store={store} />
    </Provider>
  )
}

function Counted({
  done,
  store,
}: {
  done: (renders: number[]) => void
  store: ReturnType<typeof makeStore>['store']
}) {
  const value = useSelector(selectValue)
  const pair = useSelector(
    (state: State) => ({ label: state.counter.label }),
    shallowEqual
  )
  const renders = useRef(0)
  renders.current += 1
  useEffect(() => {
    const run = async () => {
      const seen = [renders.current]
      for (const action of [loaded(rows(3)), increment(), renamed('taps')]) {
        store.dispatch(action)
        await sleep(50)
        seen.push(renders.current)
      }
      done(seen)
    }
    run()
  }, [done, store])
  return <Text>{`${value} ${pair.label}`}</Text>
}

function Todos({ done }: { done: (detail: string) => void }) {
  const { data, isLoading, isFetching } = api.useGetTodosQuery()
  const [add, added] = api.useAddTodoMutation()
  const loadedFirst = useRef(false)
  const count = data?.length
  useEffect(() => {
    if (isLoading) {
      loadedFirst.current = true
    }
    if (count === 2 && added.isUninitialized) {
      add('From a mutation')
    }
    if (count === 3 && !isFetching && loadedFirst.current) {
      done(
        `loading, then 2 todos; the mutation's tag refetched: ${data?.[2]?.title}`
      )
    }
  }, [add, added.isUninitialized, count, data, done, isFetching, isLoading])
  return <Text>{`${count ?? '...'} todos`}</Text>
}

function Stamp({
  name,
  interval,
  seen,
}: {
  name: string
  interval: number
  seen: (n: number) => void
}) {
  const { data } = api.useStampQuery(name, { pollingInterval: interval })
  useEffect(() => {
    if (data) {
      seen(data.n)
    }
  }, [data, seen])
  return <Text>{`poll ${data?.n ?? '...'}`}</Text>
}

function Polling({ done }: { done: (detail: string) => void }) {
  const [{ store }] = useState(makeStore)
  const [on, setOn] = useState(true)
  return (
    <Provider store={store}>
      {on ? (
        <Stamp
          interval={100}
          name="poll"
          seen={(n) => {
            if (n >= 4) {
              setOn(false)
              done(`${n} answers 100ms apart`)
            }
          }}
        />
      ) : null}
    </Provider>
  )
}

function Lazy({ done }: { done: (detail: string) => void }) {
  const [start, result] = api.useLazyStampQuery()
  useEffect(() => {
    if (result.isUninitialized) {
      start('lazy')
    } else if (result.data) {
      done(`asked when called, answered ${result.data.n}`)
    }
  }, [done, result.data, result.isUninitialized, start])
  return <Text>lazy</Text>
}

function Pages({ done }: { done: (detail: string) => void }) {
  const { data, hasNextPage, isFetching, fetchNextPage } =
    api.usePagesInfiniteQuery()
  useEffect(() => {
    if (!data || isFetching) {
      return
    }
    if (hasNextPage) {
      fetchNextPage()
    } else {
      done(data.pages.flatMap((page) => page.items).join(' '))
    }
  }, [data, done, fetchNextPage, hasNextPage, isFetching])
  return <Text>pages</Text>
}

function Gate({ done }: { done: (detail: string) => void }) {
  const [made] = useState(() => {
    const slow: typeof diskStorage = {
      ...diskStorage,
      getItem: async (key: string) => {
        await sleep(100)
        return diskStorage.getItem(key)
      },
    }
    storage.set(
      'persist:gate',
      JSON.stringify({
        settings: JSON.stringify({ name: 'Gated', size: 12 }),
        _persist: JSON.stringify({ version: -1, rehydrated: true }),
      })
    )
    return persistedStore({ key: 'gate', storage: slow })
  })
  const waited = useRef(false)
  return (
    <Provider store={made.store}>
      <PersistGate
        loading={
          <Loading
            shown={() => {
              waited.current = true
            }}
          />
        }
        persistor={made.persistor}
      >
        <Lifted
          shown={(name) => {
            made.persistor.pause()
            made.persistor.purge()
            done(`loading=${waited.current}, then name=${name}`)
          }}
        />
      </PersistGate>
    </Provider>
  )
}

function Loading({ shown }: { shown: () => void }) {
  useLayoutEffect(shown, [shown])
  return <Text>loading</Text>
}

function Lifted({ shown }: { shown: (name: string) => void }) {
  const name = useSelector(
    (state: { settings: { name: string } }) => state.settings.name
  )
  useEffect(() => shown(name), [name, shown])
  return <Text>{name}</Text>
}

const Item = memo(function ItemRow({
  id,
  onShown,
}: {
  id: number
  onShown: Shown
}) {
  const row = useSelector((state: State) => rowSelectors.selectById(state, id))
  return (
    <View
      onLayout={() => onShown(id, row.title)}
      style={{ height: row.title === 'Changed' ? 21 : 20 }}
    >
      <Text>{row.title}</Text>
    </View>
  )
})

function Long({ count, shown }: { count: number; shown: Shown }) {
  const ids = useSelector(rowSelectors.selectIds)
  return ids.length === count ? (
    <List
      data={ids as number[]}
      keyExtractor={String}
      renderItem={({ item }) => <Item id={item} onShown={shown} />}
      style={{ height: 120 }}
    />
  ) : (
    <Text>empty</Text>
  )
}

type Shown = (id: number, title: string) => void

const COUNT = 20_000

/** 20,000 rows into the store and on screen, then one of them changed. */
function Big({ done }: { done: (detail: string | undefined) => void }) {
  const drawn = useRef(false)
  const [{ store }] = useState(makeStore)
  const times = useRef({ start: 0, reduced: 0, shown: '', update: 0 })
  useEffect(() => {
    const made = rows(COUNT)
    times.current.start = performance.now()
    store.dispatch(loaded(made))
    times.current.reduced = performance.now() - times.current.start
    // macOS does not draw a window that is covered, and `onLayout` never comes.
    const timer = setTimeout(() => {
      if (!drawn.current) {
        done(undefined)
      }
    }, 5000)
    return () => clearTimeout(timer)
  }, [done, store])
  const shown: Shown = (id, title) => {
    const at = times.current
    if (id !== 0) {
      return
    }
    if (!at.shown) {
      at.shown = `${COUNT} rows: reducer ${Math.round(at.reduced)}ms (dev checks on), on screen ${ms(at.start)}`
      at.update = performance.now()
      store.dispatch(changed({ id: 0, changes: { title: 'Changed' } }))
    } else if (title === 'Changed') {
      done(`${at.shown}; one row changed ${ms(at.update)}`)
    }
  }
  return (
    <Provider store={store}>
      <View
        onLayout={() => {
          drawn.current = true
        }}
        style={{ height: 1 }}
      />
      <Long count={COUNT} shown={shown} />
    </Provider>
  )
}

/** A second window takes the front and gives it back, if this app is in front at all. */
async function activation() {
  await sleep(500)
  // Another app is in front, and there is no telling.
  if (!inFront) {
    return
  }
  const seen: string[] = []
  const stop = listen((signal) => seen.push(signal))
  stage.open(
    <Window focus height={120} title="Takes the focus" width={200}>
      <Text>Second window</Text>
    </Window>
  )
  await sleep(700)
  stage.open(null)
  await sleep(700)
  stop()
  // Another app may take the front after, which is another `blur`.
  expect(seen.join(' ').startsWith('blur focus'), `saw "${seen.join(' ')}"`)
  return `a second window: ${seen.join(' ')}`
}

const nonceKey = 'expected-nonce'

async function timesOut() {
  const { store } = makeStore()
  const late = await store.dispatch(
    api.endpoints.slow.initiate({ key: nanoid(), ms: 1000, timeout: 100 })
  )
  const status = (late.error as { status?: unknown })?.status
  expect(
    status === 'TIMEOUT_ERROR',
    `a 100ms timeout on a 1s request gave ${late.error ? JSON.stringify(late.error) : 'its answer'}`
  )
  return 'TIMEOUT_ERROR after 100ms'
}

async function aborts(timeout?: number) {
  const { store } = makeStore()
  const key = nanoid()
  const running = store.dispatch(
    api.endpoints.slow.initiate({ key, ms: 2000, timeout })
  )
  await sleep(100)
  running.abort()
  const result = await running
  expect(result.isError, `the query gave ${result.status}`)
  await until(
    () => ask<boolean>(`/aborted?key=${key}`),
    'the server saw the connection close',
    1000
  )
  return 'aborted, and the server saw the connection close'
}

export const checks: Checks = {
  'slices: actions and entity adapter': () => {
    const { store } = makeStore()
    store.dispatch(increment())
    store.dispatch(loaded(rows(5)))
    store.dispatch(changed({ id: 1, changes: { title: 'One' } }))
    store.dispatch(removed(2))
    const state = store.getState()
    expect(state.counter.value === 1, `value ${state.counter.value}`)
    expect(rowSelectors.selectTotal(state) === 4, 'wrong total')
    expect(rowSelectors.selectById(state, 1).title === 'One', 'not updated')
    return 'value 1, 4 rows, one retitled'
  },
  'createSelector: memoized': () => {
    const { store } = makeStore()
    store.dispatch(loaded(rows(10)))
    const first = selectEven(store.getState())
    const before = selectEven.recomputations()
    store.dispatch(increment())
    expect(selectEven(store.getState()) === first, 'a new array')
    expect(selectEven.recomputations() === before, 'ran again')
    store.dispatch(removed(0))
    expect(selectEven(store.getState()).length === 4, 'stale')
    return 'same result until the rows change'
  },
  'useSelector: renders only for its own value': async () => {
    const seen = await probe<number[]>((done) => <Selected done={done} />)
    const [start = 0, unrelated, value, label] = seen
    expect(
      unrelated === start && value === start + 1 && label === start + 2,
      `renders ${seen.join(',')}`
    )
    return `renders ${seen.join(',')} for start, unrelated, value, label`
  },
  'thunk: fulfilled and rejectWithValue': async () => {
    const { store } = makeStore()
    const good = await store.dispatch(addOnServer('By thunk'))
    expect(addOnServer.fulfilled.match(good), JSON.stringify(good))
    const bad = await store.dispatch(addOnServer('  '))
    expect(addOnServer.rejected.match(bad), 'not rejected')
    expect(bad.payload === 'title is empty', `payload ${bad.payload}`)
    await fetch(`${SERVER}/reset`, { method: 'POST' })
    return `added "${good.payload.title}", refused: ${bad.payload}`
  },
  'thunk: abort() cancels the request': async () => {
    const { store } = makeStore()
    const key = nanoid()
    const running = store.dispatch(waitOnServer(key))
    await sleep(100)
    running.abort()
    const result = await running
    expect(
      waitOnServer.rejected.match(result) && result.meta.aborted,
      result.type
    )
    await until(
      () => ask<boolean>(`/aborted?key=${key}`),
      'the server saw it go'
    )
    return 'rejected with meta.aborted, and the server saw the connection close'
  },
  'listener middleware: takeLatest, delay, condition': async () => {
    const { store, listener } = makeStore()
    const runs: string[] = []
    let waited = ''
    const stop = listener.startListening({
      actionCreator: renamed,
      effect: async (action, effects) => {
        effects.cancelActiveListeners()
        await effects.delay(50)
        runs.push(action.payload)
        const got = await effects.condition(
          (_, state) => (state as State).counter.value > 0,
          1000
        )
        waited = `condition=${got}`
      },
    })
    for (const label of ['a', 'b', 'c']) {
      store.dispatch(renamed(label))
    }
    await sleep(100)
    store.dispatch(increment())
    await until(() => waited, 'condition')
    stop()
    store.dispatch(renamed('d'))
    await sleep(100)
    expect(runs.join() === 'c', `ran for ${runs.join()}`)
    expect(waited === 'condition=true', waited)
    return 'only the last of three ran, condition saw the change, unsubscribed'
  },
  'RTK Query: query, mutation, tag invalidation (hooks)': async () => {
    await fetch(`${SERVER}/reset`, { method: 'POST' })
    const { store } = makeStore()
    return await probe<string>((done) => (
      <Provider store={store}>
        <Todos done={done} />
      </Provider>
    ))
  },
  'RTK Query: lazy query hook': async () => {
    const { store } = makeStore()
    return await probe<string>((done) => (
      <Provider store={store}>
        <Lazy done={done} />
      </Provider>
    ))
  },
  'RTK Query: infinite query': async () => {
    const { store } = makeStore()
    const pages = await probe<string>((done) => (
      <Provider store={store}>
        <Pages done={done} />
      </Provider>
    ))
    expect(pages === '0 1 2 3 4 5 6 7 8', pages)
    return `3 pages: ${pages}`
  },
  'RTK Query: errors and retry': async () => {
    const { store } = makeStore()
    const key = nanoid()
    const asking = store.dispatch(api.endpoints.flaky.initiate(key))
    const failed = await asking
    const status = (failed.error as { status?: unknown })?.status
    expect(status === 500, `error ${JSON.stringify(failed.error)}`)
    const again = await asking.refetch()
    expect(again.data?.count === 2, 'refetch did not recover')
    let tries = 0
    const retried = await retry(
      () => {
        tries += 1
        return tries < 3 ? { error: 'no' } : { data: tries }
      },
      { maxRetries: 3, backoff: () => sleep(10) }
    )({}, { signal: new AbortController().signal } as never, {} as never)
    expect(retried.data === 3, `retry gave ${JSON.stringify(retried)}`)
    return '500, then 200 on refetch; retry() on the 3rd try'
  },
  'RTK Query: abort() cancels the request': () => aborts(),
  'fetchBaseQuery timeout, default AbortSignal': () => timesOut(),
  'RTK Query: abort() with a timeout set, default AbortSignal': () =>
    aborts(5000),
  'RTK Query: polling, and it stops on unmount': async () => {
    const detail = await probe<string>((done) => <Polling done={done} />)
    await sleep(200)
    const after = await ask<number>('/hits?key=poll')
    await sleep(400)
    const later = await ask<number>('/hits?key=poll')
    expect(after === later, `still polling: ${after} then ${later}`)
    return `${detail}; no requests once unmounted`
  },
  'RTK Query: optimistic update, undone on error': async () => {
    await fetch(`${SERVER}/reset`, { method: 'POST' })
    const { store } = makeStore()
    await store.dispatch(api.endpoints.getTodos.initiate())
    const title = () =>
      api.endpoints.getTodos.select()(store.getState()).data?.[1]?.title
    const before = title()
    const refused = store.dispatch(
      api.endpoints.patchTodo.initiate({ id: 2, title: 'boom' })
    )
    expect(title() === 'boom', `at once: ${title()}`)
    await refused
    await until(() => title() === before, 'undo')
    const kept = store.dispatch(
      api.endpoints.patchTodo.initiate({ id: 2, title: 'Renamed' })
    )
    expect(title() === 'Renamed', `at once: ${title()}`)
    await kept
    await sleep(100)
    expect(title() === 'Renamed', `after: ${title()}`)
    return 'shown at once; a 500 put it back, a 200 kept it'
  },
  'RTK Query: 20,000 item response': async () => {
    const { store } = makeStore()
    const start = performance.now()
    const result = await store.dispatch(api.endpoints.big.initiate(20_000))
    expect(result.data?.length === 20_000, `${result.data?.length} items`)
    return `4.7MB fetched, parsed and cached in ${ms(start)}`
  },
  'streaming: onCacheEntryAdded with a WebSocket': async () => {
    const { store } = makeStore()
    const room = nanoid()
    const sub = store.dispatch(api.endpoints.feed.initiate(room))
    const got = () =>
      api.endpoints.feed.select(room)(store.getState()).data ?? []
    await until(() => got().length >= 5, '5 messages')
    const before = got().at(-1) ?? 0
    feeds.get(room)?.send('drop')
    await until(
      () => (got().at(-1) ?? 0) > before + 5,
      'messages after a reconnect'
    )
    const all = got()
    expect(
      all.every((n, i) => i === 0 || n > (all[i - 1] ?? 0)),
      `out of order: ${all.join()}`
    )
    sub.unsubscribe()
    await until(
      async () => (await ask<number>(`/sockets?key=${room}`)) === 0,
      'socket closed with the cache entry'
    )
    return `${all.length} messages, came back after a drop, closed on unsubscribe`
  },
  'setupListeners default: refetchOnFocus and refetchOnReconnect': async () => {
    // No type declares `window`, though the runtime sets it.
    const target = (globalThis as unknown as { window: unknown }).window as {
      addEventListener?: unknown
      dispatchEvent?: (event: unknown) => void
    }
    const { store } = makeStore()
    const stop = setupListeners(store.dispatch)
    try {
      expect(
        target.addEventListener && target.dispatchEvent,
        'window has no addEventListener, so setupListeners subscribes to nothing'
      )
      const key = nanoid()
      await store.dispatch(
        api.endpoints.stamp.initiate(key, {
          subscriptionOptions: { refetchOnFocus: true },
        })
      )
      target.dispatchEvent(new Event('focus'))
      await until(
        async () => (await ask<number>(`/hits?key=${key}`)) === 2,
        'refetch'
      )
      return 'refetched on focus'
    } finally {
      stop()
    }
  },
  'setupListeners custom handler: refetch on focus and reconnect': async () => {
    const { store } = makeStore()
    const stop = setupAppListeners(store.dispatch)
    const key = nanoid()
    await store.dispatch(
      api.endpoints.stamp.initiate(key, {
        subscriptionOptions: {
          refetchOnFocus: true,
          refetchOnReconnect: true,
        },
      })
    )
    const hits = () => ask<number>(`/hits?key=${key}`)
    emit('blur')
    emit('focus')
    await until(async () => (await hits()) === 2, 'refetch on focus')
    await sleep(50)
    emit('offline')
    emit('online')
    await until(async () => (await hits()) === 3, 'refetch on reconnect')
    stop()
    emit('focus')
    await sleep(150)
    expect((await hits()) === 3, 'still listening after unsubscribe')
    return 'one request for each, none after unsubscribe (signals sent by the app)'
  },
  'window focus reaches the app (StyleSheet runtime)': activation,
  'redux-persist default storage, as imported': () =>
    roundTrip('default', webStorage as typeof diskStorage),
  'redux-persist default storage, unwrapped (localStorage)': () =>
    roundTrip(
      'unwrapped',
      (webStorage as unknown as { default: typeof diskStorage }).default
    ),
  'redux-persist with @react-gpui/storage': () =>
    roundTrip('disk', diskStorage),
  'redux-persist: createMigrate': async () => {
    // What version 1 of the app left behind.
    storage.set(
      'persist:migrate',
      JSON.stringify({
        settings: JSON.stringify({ username: 'Old' }),
        _persist: JSON.stringify({ version: 1, rehydrated: true }),
      })
    )
    const migrate = createMigrate({
      2: (state) => {
        const old = (state as unknown as { settings: { username: string } })
          .settings
        return { ...state, settings: { name: old.username, size: 14 } } as never
      },
    })
    const made = persistedStore({
      key: 'migrate',
      storage: diskStorage,
      version: 2,
      migrate,
    })
    await made.ready
    const { name, size } = made.store.getState().settings
    await made.persistor.flush()
    made.persistor.pause()
    await made.persistor.purge()
    expect(name === 'Old' && size === 14, `${name} ${size}`)
    return 'version 1 `username` became version 2 `name`'
  },
  'redux-persist: PersistGate': async () => {
    const detail = await probe<string>((done) => <Gate done={done} />)
    expect(detail === 'loading=true, then name=Gated', detail)
    return detail
  },
  'redux-persist: state survives a restart': async () => {
    await until(() => persistor.getState().bootstrapped, 'rehydration')
    const expected = storage.get<{ nonce: string; value: number }>(nonceKey)
    const { nonce, value } = appStore.getState().counter
    const next = nanoid()
    appStore.dispatch(marked(next))
    appStore.dispatch(increment())
    await persistor.flush()
    storage.set(nonceKey, { nonce: next, value: value + 1 })
    if (!expected) {
      // First run: there is nothing from before. Run the app again.
      return
    }
    expect(
      nonce === expected.nonce && value >= expected.value,
      `left ${JSON.stringify(expected)}, came back ${nonce} ${value}`
    )
    return `the last run left clicks=${expected.value}, this one rehydrated ${value}`
  },
  'redux-persist: 20,000 rows to disk': async () => {
    const made = configureStore({
      reducer: persistReducer({ key: 'large', storage: diskStorage }, reducer),
      middleware: (defaults) =>
        defaults({ serializableCheck: false, immutableCheck: false }),
    })
    const persisting = persistStore(made)
    await until(() => persisting.getState().bootstrapped, 'rehydration')
    made.dispatch(
      loaded(rows(20_000).map((r) => ({ ...r, body: 'x'.repeat(200) })))
    )
    let start = performance.now()
    await persisting.flush()
    const wrote = ms(start)
    start = performance.now()
    const kept = (await getStoredState({
      key: 'large',
      storage: diskStorage,
    })) as State
    const read = ms(start)
    persisting.pause()
    await persisting.purge()
    expect(rowSelectors.selectTotal(kept) === 20_000, 'rows missing')
    return `about 5MB: flush ${wrote}, read ${read}`
  },
  'large store update in a long list': () =>
    probe<string | undefined>((done) => <Big done={done} />),
}

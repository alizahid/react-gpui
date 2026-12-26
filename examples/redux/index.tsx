// Redux Toolkit, react-redux, RTK Query and redux-persist: a todo list with a live feed, and
// checks that run on launch. Needs `bun run server` beside it.

import type { ListHandle } from '@react-gpui/core'
import { App, List, render, Text, View, Window } from '@react-gpui/core'
import { Scrollbar, TextField } from '@react-gpui/ui'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Provider } from 'react-redux'
import { PersistGate } from 'redux-persist/integration/react'
import { api, SERVER } from './api'
import { checks } from './checks'
import { setupAppListeners } from './focus'
import { box, colors, sleep, stage } from './harness'
import {
  increment,
  persistor,
  store,
  useAppDispatch,
  useAppSelector,
} from './store'

setupAppListeners(store.dispatch)

interface Result {
  detail: string
  state: 'PASS' | 'FAIL' | 'SKIP'
}

async function run(add: (name: string, result: Result) => void) {
  try {
    await fetch(`${SERVER}/reset`, { method: 'POST' })
  } catch {
    console.log('[check] no server: run `bun run server` beside the app')
  }
  let passed = 0
  let total = 0
  for (const [name, check] of Object.entries(checks)) {
    let result: Result
    try {
      // biome-ignore lint/performance/noAwaitInLoops: one at a time, to say which broke
      const detail = await Promise.race([
        check(),
        sleep(20_000).then(() => {
          throw new Error('timed out')
        }),
      ])
      result = detail
        ? { state: 'PASS', detail }
        : {
            state: 'SKIP',
            detail:
              'cannot be told this run (first run, or the window was behind); run again',
          }
    } catch (error) {
      result = { state: 'FAIL', detail: String(error).slice(0, 200) }
    }
    passed += result.state === 'PASS' ? 1 : 0
    total += result.state === 'SKIP' ? 0 : 1
    console.log(`[check] ${result.state} ${name}: ${result.detail}`)
    add(name, result)
  }
  console.log(`[check] done: ${passed}/${total}`)
}

function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <View
      onClick={onPress}
      style={{
        ...box,
        background: { default: colors.surface, ':hover': colors.border },
      }}
    >
      <Text>{label}</Text>
    </View>
  )
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontWeight: 700 }}>{title}</Text>
      {children}
    </View>
  )
}

function Todos() {
  const [title, setTitle] = useState('')
  const { data = [], error } = api.useGetTodosQuery(undefined, {
    refetchOnFocus: true,
  })
  const [add] = api.useAddTodoMutation()
  const [patch] = api.usePatchTodoMutation()
  return (
    <Panel title="Todos (RTK Query)">
      {error ? (
        <Text style={{ color: colors.bad }}>No server</Text>
      ) : (
        data.map((todo) => (
          <View
            key={todo.id}
            onClick={() => patch({ id: todo.id, done: !todo.done })}
            style={{ flexDirection: 'row', gap: 8 }}
          >
            <Text>{todo.done ? '[x]' : '[ ]'}</Text>
            <Text>{todo.title}</Text>
          </View>
        ))
      )}
      <TextField
        onChange={(event) => setTitle(event.value)}
        onSubmit={() => {
          add(title)
          setTitle('')
        }}
        placeholder="New todo, then Return"
        style={box}
        value={title}
      />
    </Panel>
  )
}

function Live() {
  const [on, setOn] = useState(false)
  const { data = [] } = api.useFeedQuery('app', { skip: !on })
  return (
    <Panel title="Live feed (WebSocket)">
      <Button label={on ? 'Stop' : 'Start'} onPress={() => setOn(!on)} />
      <Text style={{ color: colors.muted }}>
        {data.slice(-8).join(' ') || 'off'}
      </Text>
    </Panel>
  )
}

function Clicks() {
  const value = useAppSelector((state) => state.counter.value)
  const dispatch = useAppDispatch()
  return (
    <Panel title="Kept on disk (redux-persist)">
      <Button
        label={`Clicks: ${value}`}
        onPress={() => dispatch(increment())}
      />
    </Panel>
  )
}

function Results() {
  const [results, setResults] = useState<[string, Result][]>([])
  const [shown, setShown] = useState<ReactNode>(null)
  const list = useRef<ListHandle>(null)
  useEffect(() => {
    stage.show = setShown
    run((name, result) => setResults((before) => [...before, [name, result]]))
  }, [])
  const passed = results.filter(([, r]) => r.state === 'PASS').length
  const failed = results.filter(([, r]) => r.state === 'FAIL').length
  return (
    <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
      <Text style={{ fontWeight: 700 }}>
        {`${passed} passed, ${failed} failed, of ${Object.keys(checks).length}`}
      </Text>
      <View style={{ flex: 1, minHeight: 0 }}>
        <List
          count={results.length}
          estimatedItemHeight={32}
          itemKey={(index) => results[index][0]}
          ref={list}
          renderItem={(index) => {
            const [name, result] = results[index]

            return (
              <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 4 }}>
                <Text
                  style={{
                    width: 34,
                    color: {
                      PASS: colors.good,
                      FAIL: colors.bad,
                      SKIP: colors.muted,
                    }[result.state],
                  }}
                >
                  {result.state}
                </Text>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text>{name}</Text>
                  <Text style={{ color: colors.muted }}>{result.detail}</Text>
                </View>
              </View>
            )
          }}
          style={{ flex: 1 }}
        />
        <Scrollbar.Root
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            width: 6,
          }}
          target={list}
        >
          <Scrollbar.Thumb
            style={{ borderRadius: 3, background: colors.muted }}
          />
        </Scrollbar.Root>
      </View>
      <View style={{ height: 130, overflow: 'hidden' }}>{shown}</View>
    </View>
  )
}

function Root() {
  const [extra, setExtra] = useState<ReactNode>(null)
  useEffect(() => {
    stage.open = setExtra
  }, [])
  return (
    <App>
      {extra}
      <Window height={720} title="Redux" width={820}>
        <Provider store={store}>
          <PersistGate loading={<Text>Loading</Text>} persistor={persistor}>
            <View
              style={{
                flex: 1,
                flexDirection: 'row',
                gap: 16,
                padding: 12,
                background: colors.background,
                color: colors.text,
                fontSize: 12,
              }}
            >
              <View style={{ width: 240, gap: 20 }}>
                <Todos />
                <Live />
                <Clicks />
              </View>
              <Results />
            </View>
          </PersistGate>
        </Provider>
      </Window>
    </App>
  )
}

render(<Root />)

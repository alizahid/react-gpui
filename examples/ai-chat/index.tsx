// A chat app on the Vercel AI SDK, with checks of the SDK that run on launch. Run
// `bun run server` beside it.

import type { ViewHandle } from '@react-gpui/core'
import { App, render, Text, View, Window } from '@react-gpui/core'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Chat, Recipe } from './chat'
import { checks, stage } from './checks'
import { Bar, Button, colors } from './ui'

interface Result {
  detail: string
  name: string
  ok: boolean
}

function Checks() {
  const [results, setResults] = useState<Result[]>([])
  const [running, setRunning] = useState<ReactNode>(null)
  const list = useRef<ViewHandle>(null)

  const run = async () => {
    setResults([])
    let passed = 0
    for (const [name, check] of Object.entries(checks)) {
      let result: Result
      try {
        // biome-ignore lint/performance/noAwaitInLoops: one at a time, to say which broke
        const detail = await Promise.race([
          check(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('timed out')), 30_000)
          ),
        ])
        result = { name, ok: true, detail }
        passed += 1
      } catch (error) {
        result = { name, ok: false, detail: String(error).slice(0, 200) }
      }
      console.log(
        `[check] ${result.ok ? 'PASS' : 'FAIL'} ${name}: ${result.detail}`
      )
      setResults((before) => [...before, result])
    }
    setRunning(null)
    console.log(`[check] done: ${passed}/${Object.keys(checks).length}`)
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when first shown
  useEffect(() => {
    stage.show = setRunning
    run()
  }, [])

  const passed = results.filter((result) => result.ok).length

  return (
    <View style={{ width: 520, padding: 12, gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Text style={{ fontWeight: 700 }}>
          {`${passed} passed, ${results.length - passed} failed, of ${Object.keys(checks).length}`}
        </Text>
        <Button label="Run again" onPress={run} />
      </View>
      <View style={{ flex: 1, minHeight: 0 }}>
        <View ref={list} style={{ flex: 1, gap: 3, overflow: 'scroll' }}>
          {results.map(({ name, ok, detail }) => (
            <View key={name}>
              <Text style={{ color: ok ? colors.good : colors.bad }}>
                {`${ok ? 'PASS' : 'FAIL'} ${name}`}
              </Text>
              <Text style={{ color: colors.muted }}>{detail}</Text>
            </View>
          ))}
        </View>
        <Bar target={list} />
      </View>
      {running}
    </View>
  )
}

render(
  <App>
    <Window height={760} minWidth={800} title="AI Chat" width={1000}>
      <View
        style={{
          flex: 1,
          minHeight: 0,
          flexDirection: 'row',
          background: colors.background,
          color: colors.text,
          fontSize: 12,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, padding: 12, gap: 8 }}>
          <Chat />
          <Recipe />
        </View>
        <Checks />
      </View>
    </Window>
  </App>
)

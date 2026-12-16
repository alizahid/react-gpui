// @apollo/client and urql side by side, against the server in `server.ts`
// (`bun run server`). The checks run on launch.

import { App, render, Text, View, Window } from '@react-gpui/core'
import { useEffect, useState } from 'react'
import { apolloChecks } from './apollo'
import { Board } from './board'
import type { Checks, Probe } from './harness'
import { colors, SERVER, sleep, stage } from './harness'
import { Live } from './live'
import { Button } from './ui'
import { urqlChecks } from './urql'

const checks: Checks = { ...apolloChecks, ...urqlChecks }

interface Result {
  detail: string
  ok: boolean
}

let started = false

async function run(report: (name: string, result: Result) => void) {
  try {
    await fetch(`${SERVER}/reset`)
  } catch {
    console.log('[check] no server: run `bun run server` beside the app')
  }
  let passed = 0
  for (const [name, check] of Object.entries(checks)) {
    let result: Result
    try {
      // biome-ignore lint/performance/noAwaitInLoops: one at a time, to say which broke
      const detail = await Promise.race([
        check(),
        sleep(15_000).then(() => {
          throw new Error('timed out')
        }),
      ])
      result = { detail, ok: true }
      passed += 1
    } catch (error) {
      result = { detail: String(error).slice(0, 200), ok: false }
    }
    console.log(
      `[check] ${result.ok ? 'PASS' : 'FAIL'} ${name}: ${result.detail}`
    )
    report(name, result)
  }
  console.log(`[check] done: ${passed}/${Object.keys(checks).length}`)
}

const TABS = ['checks', 'board', 'live'] as const

function Home() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('checks')
  const [results, setResults] = useState<Record<string, Result>>({})
  const [probes, setProbes] = useState<Probe[]>([])

  useEffect(() => {
    stage.show = (shown) => setProbes((before) => [...before, shown])
    if (!started) {
      started = true
      run((name, result) =>
        setResults((before) => ({ ...before, [name]: result }))
      )
    }
  }, [])

  const all = Object.entries(results)
  const passed = all.filter(([, result]) => result.ok).length

  return (
    <View
      style={{
        flex: 1,
        padding: 12,
        gap: 8,
        background: colors.background,
        color: colors.text,
        fontSize: 12,
      }}
    >
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        {TABS.map((each) => (
          <Button
            active={tab === each}
            key={each}
            label={each}
            onPress={() => setTab(each)}
          />
        ))}
        <Text style={{ fontWeight: 700 }}>
          {`${passed} passed, ${all.length - passed} failed, of ${Object.keys(checks).length}`}
        </Text>
      </View>
      <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 12 }}>
        {tab === 'board' ? <Board /> : null}
        {tab === 'live' ? <Live /> : null}
        {tab === 'checks' ? (
          <View style={{ flex: 1, gap: 2, overflow: 'scroll' }}>
            {/* Failures first, so that they are seen without scrolling. */}
            {all
              .sort(([, a], [, b]) => Number(a.ok) - Number(b.ok))
              .map(([name, { ok, detail }]) => (
                <View key={name} style={{ flexDirection: 'row', gap: 8 }}>
                  <Text
                    style={{ color: ok ? colors.good : colors.bad, width: 34 }}
                  >
                    {ok ? 'PASS' : 'FAIL'}
                  </Text>
                  <Text style={{ width: 340 }}>{name}</Text>
                  <Text style={{ color: colors.muted, flex: 1, minWidth: 0 }}>
                    {detail}
                  </Text>
                </View>
              ))}
          </View>
        ) : null}
        {/* The components the hook checks render, which stay while another tab is shown. */}
        <View
          style={{
            width: tab === 'checks' ? 180 : 0,
            overflow: 'hidden',
            gap: 4,
          }}
        >
          {probes.map(({ id, node }) => (
            <View key={id}>{node}</View>
          ))}
        </View>
      </View>
    </View>
  )
}

render(
  <App>
    <Window height={900} title="GraphQL" width={1000}>
      <Home />
    </Window>
  </App>
)

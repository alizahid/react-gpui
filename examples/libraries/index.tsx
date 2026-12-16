// Popular npm libraries and web APIs, each tried once on launch. The network checks need
// `bun run server` beside the app.

import { App, app, render, Text, View, Window } from '@react-gpui/core'
import { useEffect, useState } from 'react'
import type { Checks, Probe } from './harness'
import { box, colors, Line, SERVER, sleep, stage } from './harness'
import { dateChecks } from './intl'
import { libraryChecks } from './libraries'
import { reactChecks } from './react'
import {
  cryptoChecks,
  fetchChecks,
  languageChecks,
  sseChecks,
  webChecks,
} from './web'

const checks: Checks = {
  ...libraryChecks,
  ...dateChecks,
  ...cryptoChecks,
  ...fetchChecks,
  ...sseChecks,
  ...webChecks,
  ...languageChecks,
  // Last: in a release with the `suspendOnActiveViewTransition` bug, a transition that
  // cannot commit is tried again at every render after it.
  ...reactChecks,
}

interface Result {
  detail: string
  ok: boolean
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

function Home() {
  const [results, setResults] = useState<Record<string, Result>>({})
  const [probes, setProbes] = useState<Probe[]>([])
  const [failuresOnly, setFailuresOnly] = useState(false)

  const run = async () => {
    setResults({})
    setProbes([])
    try {
      await fetch(`${SERVER}/json`)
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
          sleep(10_000).then(() => {
            throw new Error('timed out')
          }),
        ])
        result = { ok: true, detail }
        passed += 1
      } catch (error) {
        result = { ok: false, detail: String(error).slice(0, 160) }
      }
      console.log(
        `[check] ${result.ok ? 'PASS' : 'FAIL'} ${name}: ${result.detail}`
      )
      setResults((before) => ({ ...before, [name]: result }))
    }
    console.log(
      `[check] DONE ${passed} passed, ${Object.keys(checks).length - passed} failed`
    )
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when first shown
  useEffect(() => {
    stage.show = (shown) => setProbes((before) => [...before, shown])
    run()
  }, [])

  const all = Object.entries(results)
  const passed = all.filter(([, result]) => result.ok).length

  return (
    <View
      style={{
        flex: 1,
        flexDirection: 'row',
        background: colors.background,
        color: colors.text,
        fontSize: 12,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, padding: 12, gap: 8 }}>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Text style={{ fontSize: 14, fontWeight: 700 }}>
            {`${passed} passed, ${all.length - passed} failed, of ${Object.keys(checks).length}`}
          </Text>
          <Button label="Run again" onPress={run} />
          <Button
            label={failuresOnly ? 'Show all' : 'Failures only'}
            onPress={() => setFailuresOnly(!failuresOnly)}
          />
          <Button label="Quit" onPress={() => app.quit()} />
        </View>
        <View style={{ flex: 1, gap: 2, overflow: 'scroll' }}>
          {all
            .filter(([, result]) => !(failuresOnly && result.ok))
            .map(([name, result]) => (
              <Line key={name} name={name} {...result} />
            ))}
        </View>
      </View>
      {/* The components the checks render. */}
      <View
        style={{
          width: 220,
          padding: 12,
          gap: 4,
          background: colors.surface,
          overflow: 'scroll',
        }}
      >
        {probes.map(({ id, node }) => (
          <View key={id}>{node}</View>
        ))}
      </View>
    </View>
  )
}

render(
  <App>
    <Window height={900} title="Libraries" width={1000}>
      <Home />
    </Window>
  </App>
)

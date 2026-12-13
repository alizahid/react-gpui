import 'react-gpui/polyfills'

import { useEffect, useState } from 'react'
import { App, type Style, Text, useWindowSize, View, Window, type Application, render } from 'react-gpui'

// A design system is plain data.
const theme = {
  colors: { background: '#0f172a', surface: '#1e293b', border: '#334155', text: '#e2e8f0', muted: '#94a3b8', brand: '#6366f1' },
  spacing: { sm: 8, md: 16, lg: 24 },
} as const

const card: Style = {
  flex: 1,
  gap: theme.spacing.md,
  padding: theme.spacing.lg,
  backgroundColor: theme.colors.surface,
  borderWidth: 1,
  borderColor: { default: theme.colors.border, ':hover': theme.colors.brand },
  borderRadius: 12,
}

function Button({ label, onPress }: { label: string; onPress: (app: Application) => void }) {
  return (
    <View
      // Every handler gets the app as its second argument, with the window the event came from.
      onClick={(_event, app) => onPress(app)}
      style={{
        paddingInline: theme.spacing.md,
        paddingBlock: theme.spacing.sm,
        borderRadius: 8,
        cursor: 'pointer',
        backgroundColor: { default: theme.colors.brand, ':hover': '#818cf8', ':active': '#4f46e5' },
      }}
    >
      <Text style={{ color: 'white', fontWeight: 600 }}>{label}</Text>
    </View>
  )
}

function Counter() {
  const [count, setCount] = useState(0)

  return (
    <View style={card}>
      <Text style={{ color: theme.colors.muted }}>Counter</Text>
      <Text style={{ fontSize: 40, fontWeight: 'bold' }}>{count}</Text>
      <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
        <Button label="−" onPress={() => setCount(count - 1)} />
        <Button label="+" onPress={() => setCount(count + 1)} />
      </View>
    </View>
  )
}

function Clock() {
  const [seconds, setSeconds] = useState(0)
  const [id] = useState(() => crypto.randomUUID().slice(0, 8))

  useEffect(() => {
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000)

    return () => clearInterval(timer)
  }, [])

  return (
    <View style={card}>
      <Text style={{ color: theme.colors.muted }}>setInterval</Text>
      <Text style={{ fontSize: 40, fontWeight: 'bold' }}>{seconds}s</Text>
      <Text style={{ color: theme.colors.muted }}>
        id <Text style={{ color: theme.colors.text, fontStyle: 'italic' }}>{id}</Text> from crypto
      </Text>
    </View>
  )
}

function Fetch() {
  const [result, setResult] = useState('Nothing fetched yet')

  const load = async () => {
    setResult('Loading…')

    try {
      const response = await fetch('https://api.github.com/zen')

      setResult(`${response.status}: ${await response.text()}`)
    } catch (error) {
      setResult(String(error))
    }
  }

  return (
    <View style={card}>
      <Text style={{ color: theme.colors.muted }}>fetch</Text>
      <Text>{result}</Text>
      <View style={{ flexDirection: 'row' }}>
        <Button label="Fetch" onPress={load} />
      </View>
    </View>
  )
}

function Actions() {
  const [pasted, setPasted] = useState('Nothing pasted yet')

  return (
    <View style={card}>
      <Text style={{ color: theme.colors.muted }}>app</Text>
      <Text style={{ lineClamp: 2 }}>{pasted}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm }}>
        <Button label="Copy time" onPress={(app) => app.clipboard.write(new Date().toISOString())} />
        <Button label="Paste" onPress={async (app) => setPasted(await app.clipboard.read())} />
        <Button label="Minimize" onPress={(app) => app.window.minimize()} />
        <Button label="Quit" onPress={(app) => app.quit()} />
      </View>
    </View>
  )
}

function Home() {
  const { width, height } = useWindowSize()

  return (
    <View
      style={{
        width: '100%',
        height: '100%',
        overflowY: 'scroll',
        gap: theme.spacing.md,
        padding: theme.spacing.lg,
        backgroundColor: theme.colors.background,
        color: theme.colors.text,
        fontSize: 15,
      }}
    >
      <Text style={{ fontSize: 22, fontWeight: 'bold' }}>
        Hello from <Text style={{ color: theme.colors.brand }}>React</Text> on GPUI
      </Text>
      <Text style={{ color: theme.colors.muted }}>
        {width} × {height}. The cards sit side by side from the md breakpoint (768px) up.
      </Text>
      {/* A column by default, a row once the window is at least 768px wide. */}
      <View style={{ gap: theme.spacing.md, flexDirection: { default: 'column', md: 'row' } }}>
        <Counter />
        <Clock />
        <Fetch />
        <Actions />
      </View>
    </View>
  )
}

render(
  <App quitMode="lastWindowClosed">
    <Window title="react-gpui example" width={1100} height={520} minWidth={360} minHeight={360}>
      <Home />
    </Window>
  </App>,
)

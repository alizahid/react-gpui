// A small chat on socket.io, with checks of the library that run on launch.
// They need `bun run server` beside the app.
import type { ViewHandle } from '@react-gpui/core'
import { App, render, Text, View, Window } from '@react-gpui/core'
import { Scrollbar, TextField } from '@react-gpui/ui'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import type { Socket } from 'socket.io-client'
import { io } from 'socket.io-client'
import { checks, run, SERVER } from './checks'

const colors = {
  background: '#0f172a',
  surface: '#1e293b',
  border: '#334155',
  text: '#e2e8f0',
  muted: '#94a3b8',
  good: '#4ade80',
  bad: '#f87171',
} as const

const box = {
  padding: 6,
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: 6,
} as const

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

/** What scrolls, with a scrollbar over its right edge. */
function Scroll({ children, gap }: { children: ReactNode; gap?: number }) {
  const view = useRef<ViewHandle>(null)

  return (
    <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <View ref={view} style={{ flex: 1, gap, overflow: 'scroll' }}>
        {children}
      </View>
      <Scrollbar.Root
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 6 }}
        target={view}
      >
        <Scrollbar.Thumb
          style={{ borderRadius: 3, background: colors.muted }}
        />
      </Scrollbar.Root>
    </View>
  )
}

interface Message {
  from: string
  message: string
}

function Chat() {
  const socket = useRef<Socket>(null)
  const [status, setStatus] = useState('connecting')
  const [messages, setMessages] = useState<(Message & { key: number })[]>([])
  const [draft, setDraft] = useState('')

  useEffect(() => {
    const chat = io(`${SERVER}/chat`, {
      auth: { token: 'letmein' },
    })
    let key = 0
    chat.on('connect', () => {
      chat.emit('join', 'lobby', () => undefined)
      setStatus(`online as ${chat.id}`)
    })
    chat.on('disconnect', (reason) => setStatus(`offline: ${reason}`))
    chat.on('connect_error', (error) => setStatus(`error: ${error.message}`))
    chat.on('said', (said: Message) => {
      key += 1
      setMessages((before) => [...before, { ...said, key }].slice(-50))
    })
    socket.current = chat
    return () => {
      chat.disconnect()
    }
  }, [])

  const send = () => {
    if (draft.trim()) {
      // Kept by the library while offline, and sent once back.
      socket.current?.emit('say', 'lobby', draft, () => undefined)
      setDraft('')
    }
  }

  return (
    <View style={{ width: 260, padding: 12, gap: 8 }}>
      <Text style={{ fontSize: 14, fontWeight: 700 }}>#lobby</Text>
      <Text style={{ color: colors.muted }}>{status}</Text>
      <Scroll gap={4}>
        {messages.map(({ key, from, message }) => (
          <Text key={key}>{`${from.slice(0, 4)}: ${message}`}</Text>
        ))}
      </Scroll>
      <TextField
        onChange={(event) => setDraft(event.value)}
        onSubmit={send}
        placeholder="Message"
        style={box}
        value={draft}
      />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button label="Send" onPress={send} />
        <Button
          label="Restart server"
          onPress={() => {
            const admin = io(SERVER, { forceNew: true })
            admin.on('connect', () => {
              admin.emit('restart', 3000)
              setTimeout(() => admin.disconnect(), 10)
            })
          }}
        />
      </View>
    </View>
  )
}

interface Result {
  detail: string
  name: string
  ok: boolean
}

function Checks() {
  const [results, setResults] = useState<Result[]>([])

  useEffect(() => {
    let passed = 0
    run((ok, name, detail) => {
      passed += ok ? 1 : 0
      console.log(`[check] ${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`)
      setResults((before) => [...before, { ok, name, detail }])
    }).then(() =>
      console.log(`[check] done: ${passed}/${Object.keys(checks).length}`)
    )
  }, [])

  const passed = results.filter((result) => result.ok).length

  return (
    <View style={{ flex: 1, minWidth: 0, padding: 12, gap: 8 }}>
      <Text style={{ fontSize: 14, fontWeight: 700 }}>
        {`${passed} passed, ${results.length - passed} failed, of ${Object.keys(checks).length}`}
      </Text>
      <Scroll gap={2}>
        {/* Failures first, so they are seen without scrolling. */}
        {[...results]
          .sort((a, b) => Number(a.ok) - Number(b.ok))
          .map(({ ok, name, detail }) => (
            <View key={name} style={{ flexDirection: 'row', gap: 8 }}>
              <Text style={{ color: ok ? colors.good : colors.bad, width: 34 }}>
                {ok ? 'PASS' : 'FAIL'}
              </Text>
              <Text style={{ width: 330 }}>{name}</Text>
              <Text style={{ color: colors.muted, flex: 1, minWidth: 0 }}>
                {detail}
              </Text>
            </View>
          ))}
      </Scroll>
    </View>
  )
}

render(
  <App>
    <Window height={800} title="Sockets" width={1000}>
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
        <Chat />
        <Checks />
      </View>
    </Window>
  </App>
)

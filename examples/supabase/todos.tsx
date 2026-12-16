// The app itself, the way supabase-js's quickstart for React has it: a session from
// onAuthStateChange, a table of todos kept live, a room to talk in, and files.

import type { Application } from '@react-gpui/core'
import { Text, TextBox, View } from '@react-gpui/core'
import { File } from '@react-gpui/networking'
import type { RealtimeChannel, Session } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import type { Todo } from './client'
import { connect } from './client'
import { Button, colors, field } from './ui'

const supabase = connect()

function SignIn() {
  const [email, setEmail] = useState('ada@example.com')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')

  const go = async (how: 'signUp' | 'signInWithPassword') => {
    const { error } = await supabase.auth[how]({ email, password })
    setMessage(error?.message ?? '')
  }

  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontWeight: 700 }}>Sign in</Text>
      <TextBox
        onChange={(event) => setEmail(event.value)}
        placeholder="Email"
        style={field}
        value={email}
      />
      <TextBox
        onChange={(event) => setPassword(event.value)}
        onSubmit={() => go('signInWithPassword')}
        placeholder="Password"
        secure
        style={field}
        value={password}
      />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button label="Sign in" onPress={() => go('signInWithPassword')} />
        <Button label="Sign up" onPress={() => go('signUp')} />
      </View>
      <Text style={{ color: colors.bad }}>{message}</Text>
    </View>
  )
}

function Todos() {
  const [todos, setTodos] = useState<Todo[]>([])
  const [title, setTitle] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const load = async () => {
      const { data, error: failed } = await supabase
        .from('todos')
        .select()
        .order('id')
      setTodos((data as Todo[] | null) ?? [])
      setError(failed?.message ?? '')
    }
    const channel = supabase
      .channel('my-todos')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'todos' },
        load
      )
      // Loads on every join, so what changed while away is not missed.
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          load()
        }
      })
    load()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [])

  const add = async () => {
    if (!title.trim()) {
      return
    }
    const { error: failed } = await supabase.from('todos').insert({ title })
    setError(failed?.message ?? '')
    setTitle('')
  }

  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontWeight: 700 }}>Todos</Text>
      <TextBox
        onChange={(event) => setTitle(event.value)}
        onSubmit={add}
        placeholder="What needs doing?"
        style={field}
        value={title}
      />
      {todos.map((todo) => (
        <View
          key={todo.id}
          onClick={() =>
            supabase
              .from('todos')
              .update({ done: !todo.done })
              .eq('id', todo.id)
              .then(({ error: failed }) => setError(failed?.message ?? ''))
          }
        >
          <Text>{`${todo.done ? '☑' : '☐'} ${todo.title}`}</Text>
        </View>
      ))}
      <Text style={{ color: colors.bad }}>{error}</Text>
    </View>
  )
}

function Room({ name }: { name: string }) {
  const [channel, setChannel] = useState<RealtimeChannel>()
  const [lines, setLines] = useState<string[]>([])
  const [draft, setDraft] = useState('')

  useEffect(() => {
    const room = supabase
      .channel('room', { config: { broadcast: { self: true } } })
      .on('broadcast', { event: 'say' }, ({ payload }) =>
        setLines((before) =>
          [...before, `${payload.name}: ${payload.text}`].slice(-5)
        )
      )
      .subscribe()
    setChannel(room)
    return () => {
      supabase.removeChannel(room)
    }
  }, [])

  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontWeight: 700 }}>Room</Text>
      {lines.map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: lines are only appended
        <Text key={i}>{line}</Text>
      ))}
      <TextBox
        onChange={(event) => setDraft(event.value)}
        onSubmit={() => {
          channel?.send({
            type: 'broadcast',
            event: 'say',
            payload: { name, text: draft },
          })
          setDraft('')
        }}
        placeholder="Say something"
        style={field}
        value={draft}
      />
    </View>
  )
}

function Files({ folder }: { folder: string }) {
  const [names, setNames] = useState<string[]>([])
  const [message, setMessage] = useState('')

  const load = async () => {
    const { data } = await supabase.storage.from('files').list(folder)
    setNames(data?.map((file) => file.name) ?? [])
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once
  useEffect(() => {
    load()
  }, [])

  const upload = async (_event: unknown, app: Application) => {
    const [path] = await app.dialog.open()
    if (!path) {
      return
    }
    const file = new File(path)
    const { error } = await supabase.storage
      .from('files')
      .upload(`${folder}/${file.name}`, file, { upsert: true })
    setMessage(error?.message ?? '')
    await load()
  }

  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontWeight: 700 }}>Files</Text>
      {names.map((name) => (
        <Text key={name}>{name}</Text>
      ))}
      <Button label="Upload a file…" onPress={upload} />
      <Text style={{ color: colors.bad }}>{message}</Text>
    </View>
  )
}

export function TodoApp() {
  const [session, setSession] = useState<Session | null>(null)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) =>
      setSession(next)
    )
    return () => listener.subscription.unsubscribe()
  }, [])

  if (!session) {
    return <SignIn />
  }

  const email = session.user.email ?? ''
  return (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Text style={{ flex: 1, minWidth: 0 }}>{email}</Text>
        <Button label="Sign out" onPress={() => supabase.auth.signOut()} />
      </View>
      <Todos />
      <Room name={email.split('@')[0] ?? email} />
      <Files folder={session.user.id} />
    </View>
  )
}

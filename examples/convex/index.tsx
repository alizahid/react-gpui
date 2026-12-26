import {
  useSignInWithUsernamePassword,
  useSignUpWithUsernamePassword,
} from '@convex-dev/auth/methods/username-password/react'
import { ConvexAuthProvider, useAuthActions } from '@convex-dev/auth/react'
import type { StreamId } from '@convex-dev/persistent-text-streaming'
import { useStream } from '@convex-dev/persistent-text-streaming/react'
import type { ListHandle, ViewHandle } from '@react-gpui/core'
import {
  App,
  Files,
  Image,
  List,
  render,
  Text,
  View,
  Window,
} from '@react-gpui/core'
import { File } from '@react-gpui/networking'
import { storage, useStorage } from '@react-gpui/storage'
import { TextField } from '@react-gpui/ui'
import {
  insertAtTop,
  useAction,
  useConvexAuth,
  useConvexConnectionState,
  useMutation,
  usePaginatedQuery,
  useQuery,
} from 'convex/react'
import { useRef, useState } from 'react'
import { Checks } from './checks'
import { convex, URL_SITE } from './client'
import { api } from './convex/_generated/api'
import { Bar, Button, box, colors, Muted, Row } from './ui'

// Where Convex Auth keeps the session: on disk, so a restart stays signed in.
const tokens = {
  getItem: (key: string) => storage.get<string>(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
}

const authApi = {
  refreshSession: api.auth.refreshSession,
  signOut: api.auth.signOut,
  isAuthenticated: api.auth.isAuthenticated,
}

const room = 'lobby'

/** Live, paginated from the newest, sent optimistically, and searchable. */
function Chat() {
  const [draft, setDraft] = useState('')
  const [text, setText] = useState('')
  const { results, status, loadMore } = usePaginatedQuery(
    api.messages.list,
    { room },
    { initialNumItems: 30 }
  )
  const found = useQuery(api.messages.search, text ? { room, text } : 'skip')
  const send = useMutation(api.messages.send).withOptimisticUpdate(
    (store, message) => {
      insertAtTop({
        paginatedQuery: api.messages.list,
        argsToMatch: { room },
        localQueryStore: store,
        item: {
          ...message,
          _id: crypto.randomUUID() as never,
          _creationTime: Date.now(),
        },
      })
    }
  )
  const shown = text ? (found ?? []) : [...results].reverse()
  const list = useRef<ListHandle>(null)

  const submit = (body: string) => {
    send({ room, author: 'you', body }).catch(console.error)
  }

  return (
    <View style={{ flex: 1, padding: 16, gap: 8 }}>
      <TextField
        onChange={(event) => setText(event.value)}
        placeholder="Search messages"
        style={box}
        value={text}
      />
      {shown.length ? (
        <View style={{ flex: 1, minHeight: 0 }}>
          <List
            alignment="bottom"
            count={shown.length}
            estimatedItemHeight={24}
            itemKey={(index) => shown[index]._id}
            // Older ones go before the first, and what shows stays where it is.
            onVisibleRangeChange={({ start }) =>
              start === 0 && status === 'CanLoadMore' && loadMore(30)
            }
            ref={list}
            renderItem={(index) => (
              <Row>
                <Text style={{ color: colors.brand }}>
                  {shown[index].author}
                </Text>
                <Text style={{ flex: 1 }}>{shown[index].body}</Text>
              </Row>
            )}
            style={{ flex: 1 }}
          />
          <Bar target={list} />
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <Muted>Nothing here yet.</Muted>
        </View>
      )}
      <Row>
        <TextField
          onChange={(event) => setDraft(event.value)}
          onSubmit={() => {
            if (draft) {
              submit(draft)
              setDraft('')
            }
          }}
          placeholder="Message, then Return"
          style={{ ...box, flex: 1 }}
          value={draft}
        />
        <Button
          label="Send 100"
          onPress={async () => {
            for (let i = 1; i <= 100; i += 1) {
              // biome-ignore lint/performance/noAwaitInLoops: they are to be in order
              await send({ room, author: `bot ${i}`, body: `message ${i}` })
            }
          }}
        />
        <Button
          label="Clear"
          onPress={() => convex.mutation(api.messages.clear, { room })}
        />
      </Row>
    </View>
  )
}

/** The answer streams over HTTP to whoever asked, and through the database to everyone else. */
function Story({ streamId, driven }: { streamId: string; driven: boolean }) {
  const { text, status } = useStream(
    api.stories.body,
    new URL(`${URL_SITE}/story`),
    driven,
    streamId as StreamId
  )

  return (
    // Without a `minWidth`, a long line holds its column as wide as itself.
    <View style={{ ...box, flex: 1, minWidth: 0, gap: 4 }}>
      <Muted>
        {driven ? 'Over HTTP' : 'From the database'}: {status}
      </Muted>
      <Text>{text}</Text>
    </View>
  )
}

function Stream() {
  const [mine, setMine] = useState('')
  const create = useMutation(api.stories.create)
  const latest = useQuery(api.stories.latest)

  return (
    <View style={{ flex: 1, padding: 16, gap: 8 }}>
      <Row>
        <Button
          label="Tell a story"
          onPress={async () => setMine(await create({ prompt: 'story' }))}
        />
      </Row>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'start' }}>
        {mine ? <Story driven key={mine} streamId={mine} /> : null}
        {latest ? (
          <Story
            driven={false}
            key={`db ${latest.streamId}`}
            streamId={latest.streamId}
          />
        ) : null}
      </View>
    </View>
  )
}

function Uploads() {
  const files = useQuery(api.files.list)
  const uploadUrl = useMutation(api.files.uploadUrl)
  const save = useMutation(api.files.save)
  const remove = useMutation(api.files.remove)
  const [error, setError] = useState('')
  const view = useRef<ViewHandle>(null)

  const pick = async () => {
    setError('')
    try {
      const [picked] = await Files.pick()
      if (!picked) {
        return
      }
      const file = new File(picked.path)
      const response = await fetch(await uploadUrl(), {
        method: 'POST',
        headers: {
          'Content-Type': picked.type || 'application/octet-stream',
        },
        body: file,
      })
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      const { storageId } = await response.json()
      await save({ name: file.name, storageId })
    } catch (cause) {
      setError(String(cause))
    }
  }

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View
        ref={view}
        style={{ flex: 1, padding: 16, gap: 8, overflow: 'scroll' }}
      >
        <Row>
          <Button label="Upload a file" onPress={pick} />
          <Text style={{ color: colors.bad }}>{error}</Text>
        </Row>
        {files?.map((file) => (
          <Row key={file._id}>
            {file.url && file.type?.startsWith('image/') ? (
              <Image
                objectFit="cover"
                src={file.url}
                style={{ width: 48, height: 48, borderRadius: 4 }}
              />
            ) : null}
            <Text>{file.name}</Text>
            <Muted>{file.size} bytes</Muted>
            <Button label="Delete" onPress={() => remove({ id: file._id })} />
          </Row>
        ))}
      </View>
      <Bar target={view} />
    </View>
  )
}

function Jobs() {
  const state = useQuery(api.jobs.list)
  const schedule = useMutation(api.jobs.schedule)
  const run = useAction(api.jobs.run)
  const nearest = useAction(api.colors.nearest)
  const [answer, setAnswer] = useState('')

  return (
    <View style={{ flex: 1, padding: 16, gap: 8 }}>
      <Text>The cron has ticked {state?.ticks ?? 0} times.</Text>
      <Row>
        <Button
          label="Run in 3s"
          onPress={() => schedule({ label: 'scheduled', delayMs: 3000 })}
        />
        <Button
          label="Run an action"
          onPress={async () => setAnswer(await run({ label: 'action' }))}
        />
        <Button
          label="Colors near orange"
          onPress={async () =>
            setAnswer((await nearest({ rgb: [1, 0.5, 0] })).join(', '))
          }
        />
      </Row>
      <Muted>{answer}</Muted>
      {state?.jobs.map((job) => (
        <Text key={job._id}>
          {job.done ? '✓' : '…'} {job.label}
        </Text>
      ))}
    </View>
  )
}

function Account() {
  const { isAuthenticated, isLoading } = useConvexAuth()
  const me = useQuery(api.users.me)
  const { signIn } = useSignInWithUsernamePassword(api.auth)
  const { signUp } = useSignUpWithUsernamePassword(api.auth)
  const { signOut } = useAuthActions()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  const enter = async (method: typeof signIn | typeof signUp) => {
    const result = await method({ username, password })
    setError(result.status === 'complete' ? '' : result.userError.error)
  }

  if (isLoading) {
    return <Muted>Loading…</Muted>
  }

  if (isAuthenticated) {
    return (
      <View style={{ padding: 16, gap: 8, alignItems: 'start' }}>
        <Text>Signed in. The server knows you as {me}.</Text>
        <Muted>Restart the app: you stay signed in.</Muted>
        <Button label="Sign out" onPress={signOut} />
      </View>
    )
  }

  return (
    <View style={{ padding: 16, gap: 8, width: 320 }}>
      <TextField
        onChange={(e) => setUsername(e.value)}
        placeholder="Username"
        style={box}
        value={username}
      />
      <TextField
        onChange={(e) => setPassword(e.value)}
        placeholder="Password"
        secure
        style={box}
        value={password}
      />
      <Row>
        <Button label="Sign in" onPress={() => enter(signIn)} />
        <Button label="Sign up" onPress={() => enter(signUp)} />
      </Row>
      <Text style={{ color: colors.bad }}>{error}</Text>
    </View>
  )
}

const pages = {
  Checks,
  Chat,
  Stream,
  Uploads,
  Jobs,
  Account,
}

function Home() {
  const [page, setPage] = useStorage<keyof typeof pages>('page', 'Checks')
  const connection = useConvexConnectionState()
  const Page = pages[page] ?? Checks

  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        flexDirection: 'row',
        background: colors.background,
        color: colors.text,
      }}
    >
      <View
        style={{ width: 140, padding: 8, gap: 4, background: colors.surface }}
      >
        {Object.keys(pages).map((name) => (
          <View
            key={name}
            onClick={() => setPage(name as keyof typeof pages)}
            style={{
              ...box,
              borderColor: name === page ? colors.brand : colors.surface,
            }}
          >
            <Text>{name}</Text>
          </View>
        ))}
        <View style={{ flex: 1 }} />
        <Muted>
          {connection.isWebSocketConnected ? '● connected' : '○ offline'}
        </Muted>
        <Muted>{connection.inflightMutations} in flight</Muted>
      </View>
      {/* GPUI does not wrap a line to fit a flex item unless the item may be narrower than it. */}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Page />
      </View>
    </View>
  )
}

render(
  <App>
    <Window height={640} title="Convex Demo" width={900}>
      <ConvexAuthProvider api={authApi} client={convex} storage={tokens}>
        <Home />
      </ConvexAuthProvider>
    </Window>
  </App>
)

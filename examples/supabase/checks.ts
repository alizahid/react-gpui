// biome-ignore-all lint/performance/noAwaitInLoops: in order
import { File } from '@react-gpui/networking'
import { storage } from '@react-gpui/storage'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { createClient, FunctionsHttpError } from '@supabase/supabase-js'
import type { Supabase, Todo } from './client'
import { connect, KEY, REAL, URL_BASE } from './client'

const CANCELLED = /Abort|Timeout/iu

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

function expect(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw new Error(message)
  }
}

async function until(ok: () => unknown, what: string, ms = 8000) {
  const end = Date.now() + ms
  while (!(await ok())) {
    expect(Date.now() < end, `no ${what} in ${ms} ms`)
    await sleep(20)
  }
}

/** The clients a check made, to be put away after it. */
const made: Supabase[] = []

export async function dispose() {
  for (const supabase of made.splice(0)) {
    await supabase.auth.initialize()
    await supabase.auth.stopAutoRefresh()
    await supabase.removeAllChannels()
  }
  // Their sessions are not to pile up in the app's storage.
  for (const key of storage.keys()) {
    if (key.startsWith('check.')) {
      storage.delete(key)
    }
  }
}

let serial = 0
function unique() {
  serial += 1
  return `${Date.now().toString(36)}-${serial}`
}

function client(options: Parameters<typeof connect>[0] = {}) {
  const supabase = connect({ key: `check.${unique()}`, ...options })
  made.push(supabase)
  return supabase
}

/** A client with a new user signed in. `ttl` is how long the stand-in's tokens last. */
async function signedIn(
  options: Parameters<typeof connect>[0] = {},
  ttl?: number
) {
  const key = options.key ?? `check.${unique()}`
  const supabase = client({ ...options, key })
  const email = `${ttl ? `ttl${ttl}-` : ''}${unique()}@example.com`
  const { data, error } = await supabase.auth.signUp({
    email,
    password: 'correct horse',
  })
  expect(data.session, `sign up: ${error?.message ?? 'no session'}`)
  return { supabase, email, key, session: data.session }
}

const test = (path: string) =>
  fetch(`${URL_BASE}/test/${path}`).then((response) => response.json())

/** Makes the stored session one that ran out a moment ago. */
function expire(key: string) {
  const session = JSON.parse(storage.get<string>(key) ?? 'null')
  session.expires_at = Math.floor(Date.now() / 1000) - 10
  storage.set(key, JSON.stringify(session))
}

/** Subscribes, and keeps every status the channel reports. */
async function join(channel: RealtimeChannel) {
  const statuses: string[] = []
  channel.subscribe((status) => statuses.push(status))
  await until(() => statuses.includes('SUBSCRIBED'), 'SUBSCRIBED')
  return statuses
}

const joined = (statuses: string[]) =>
  statuses.filter((status) => status === 'SUBSCRIBED').length

interface Change {
  eventType: string
  new: Partial<Todo>
  old: Partial<Todo>
}

/** A signed in client that hears every change to its todos. */
async function watching(
  options: Parameters<typeof connect>[0] = {},
  filter?: string
) {
  const { supabase } = await signedIn(options)
  const changes: Change[] = []
  const channel = supabase
    .channel(`todos-${unique()}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'todos', filter },
      (payload) => changes.push(payload as unknown as Change)
    )
  const statuses = await join(channel)
  // A real project answers the join before the subscription is made in the database.
  if (REAL) {
    await sleep(1500)
  }
  return { supabase, changes, statuses }
}

const add = async (supabase: Supabase, title: string, priority = 0) => {
  const { data, error } = await supabase
    .from('todos')
    .insert({ title, priority })
    .select()
    .single<Todo>()
  expect(data, `insert: ${error?.message}`)
  return data
}

async function heard(changes: Change[], title: string) {
  await until(
    () => changes.some((change) => change.new.title === title),
    `change for ${title}`
  )
}

const bytes = (size: number) => {
  const out = new Uint8Array(size)
  for (let i = 0; i < size; i += 1) {
    out[i] = (i * 31 + 7) % 251
  }
  return out
}

const same = (left: Uint8Array, right: Uint8Array) => {
  expect(
    left.length === right.length,
    `${left.length} bytes of ${right.length}`
  )
  for (let i = 0; i < left.length; i += 1) {
    expect(left[i] === right[i], `byte ${i} differs`)
  }
}

/** The longest the thread was kept from its timers while `work` ran. */
async function stall(work: () => Promise<void>) {
  let last = Date.now()
  let longest = 0
  const timer = setInterval(() => {
    longest = Math.max(longest, Date.now() - last)
    last = Date.now()
  }, 10)
  const start = Date.now()
  await work()
  await sleep(30)
  clearInterval(timer)
  return `${Date.now() - start} ms, longest stall ${longest} ms`
}

const bucket = (supabase: Supabase) => supabase.storage.from('files')

async function upload(
  supabase: Supabase,
  path: string,
  body: Parameters<ReturnType<typeof bucket>['upload']>[1],
  options?: Parameters<ReturnType<typeof bucket>['upload']>[2]
) {
  const { data, error } = await bucket(supabase).upload(path, body, options)
  expect(data, `upload: ${error?.message}`)
  return data
}

async function download(supabase: Supabase, path: string) {
  const { data, error } = await bucket(supabase).download(path)
  expect(data, `download: ${error?.message}`)
  return data
}

// PKCE, which an OAuth sign in from a desktop app uses.
async function challengeMethod() {
  const supabase = client({ auth: { flowType: 'pkce' } })
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'github',
    options: { skipBrowserRedirect: true },
  })
  expect(data.url, `no url: ${error?.message}`)
  return {
    supabase,
    url: data.url,
    method: new URL(data.url).searchParams.get('code_challenge_method'),
  }
}

export interface Check {
  name: string
  run: () => Promise<string>
  /** Needs what only `server.ts` can do. */
  standIn?: boolean
  timeout?: number
}

const auth: Check[] = [
  {
    name: 'session: sign up gives a session and says SIGNED_IN',
    run: async () => {
      const supabase = client()
      const events: string[] = []
      supabase.auth.onAuthStateChange((event) => events.push(event))
      const email = `${unique()}@example.com`
      const { data } = await supabase.auth.signUp({
        email,
        password: 'correct horse',
        options: { data: { name: 'Ada' } },
      })
      expect(data.session, 'no session')
      expect(data.user?.user_metadata.name === 'Ada', 'metadata lost')
      await until(() => events.includes('SIGNED_IN'), 'SIGNED_IN')
      return events.join(' ')
    },
  },
  {
    name: 'session: sign in, getUser and updateUser',
    run: async () => {
      const { email } = await signedIn()
      const supabase = client()
      const result = await supabase.auth.signInWithPassword({
        email,
        password: 'correct horse',
      })
      expect(result.data.session, `sign in: ${result.error?.message}`)
      await supabase.auth.updateUser({ data: { theme: 'dark' } })
      const { data } = await supabase.auth.getUser()
      expect(data.user?.email === email, 'wrong user')
      expect(data.user.user_metadata.theme === 'dark', 'not updated')
      return data.user.email ?? ''
    },
  },
  {
    name: 'session: errors come back as values',
    run: async () => {
      const { email } = await signedIn()
      const { error } = await client().auth.signInWithPassword({
        email,
        password: 'wrong',
      })
      expect(error?.code === 'invalid_credentials', `got ${error?.code}`)
      const offline = createClient('http://127.0.0.1:1', KEY)
      const down = await offline.auth.signInWithPassword({
        email,
        password: 'x',
      })
      await offline.auth.stopAutoRefresh()
      expect(
        down.error?.name === 'AuthRetryableFetchError',
        `offline gave ${down.error?.name}`
      )
      return `${error.code}, ${down.error.name}`
    },
  },
  {
    name: 'session: default options keep the session for a new client',
    run: async () => {
      const first = createClient(URL_BASE, KEY)
      const { data } = await first.auth.signUp({
        email: `${unique()}@example.com`,
        password: 'correct horse',
      })
      expect(data.session, 'no session')
      const second = createClient(URL_BASE, KEY)
      const next = await second.auth.getSession()
      await first.auth.stopAutoRefresh()
      await second.auth.stopAutoRefresh()
      expect(
        next.data.session,
        'the new client has no session: it was in memory'
      )
      return 'kept'
    },
  },
  {
    name: 'session: @react-gpui/storage keeps the session for a new client',
    run: async () => {
      const { key, session, email } = await signedIn()
      expect(
        storage.get<string>(key)?.includes(session.refresh_token),
        'not in storage'
      )
      const { data } = await client({ key }).auth.getSession()
      expect(data.session?.user.email === email, 'no session')
      return 'kept'
    },
  },
  {
    name: 'session: sign out forgets and revokes',
    run: async () => {
      const { supabase, key, session } = await signedIn()
      const { error } = await supabase.auth.signOut()
      expect(!error, `${error?.message}`)
      expect(storage.get(key) === undefined, 'still in storage')
      const next = client({ key })
      expect(!(await next.auth.getSession()).data.session, 'still signed in')
      const reused = await next.auth.refreshSession({
        refresh_token: session.refresh_token,
      })
      expect(reused.error, 'the old refresh token still works')
      return reused.error.code ?? reused.error.message
    },
  },
  {
    name: 'session: refreshSession gives new tokens',
    run: async () => {
      const { supabase, session, key } = await signedIn()
      const { data, error } = await supabase.auth.refreshSession()
      expect(data.session, `${error?.message}`)
      expect(data.session.refresh_token !== session.refresh_token, 'same token')
      expect(
        storage.get<string>(key)?.includes(data.session.refresh_token),
        'new token not kept'
      )
      return 'rotated'
    },
  },
  {
    name: 'session: an expired session is refreshed once for 5 callers',
    standIn: true,
    run: async () => {
      const { supabase, key } = await signedIn()
      await supabase.auth.initialize()
      await supabase.auth.stopAutoRefresh()
      expire(key)
      const before = (await test('stats')).refreshes
      const all = await Promise.all(
        Array.from({ length: 5 }, () => supabase.auth.getSession())
      )
      const tokens = new Set(all.map((one) => one.data.session?.access_token))
      const count = (await test('stats')).refreshes - before
      expect(tokens.size === 1 && !tokens.has(undefined), 'callers differ')
      expect(count === 1, `${count} refreshes`)
      return '1 refresh'
    },
  },
  {
    name: 'session: a stored expired session is refreshed at start',
    run: async () => {
      const { supabase, key, session } = await signedIn()
      await supabase.auth.initialize()
      await supabase.auth.stopAutoRefresh()
      expire(key)
      const events: string[] = []
      const next = client({ key })
      next.auth.onAuthStateChange((event) => events.push(event))
      await next.auth.initialize()
      const { data } = await next.auth.getSession()
      expect(data.session, 'no session')
      expect(
        data.session.refresh_token !== session.refresh_token,
        'not refreshed'
      )
      return events.join(' ')
    },
  },
  {
    name: 'session: the refresh timer runs by itself (30 s tick)',
    standIn: true,
    timeout: 45_000,
    run: async () => {
      // Signs in after the tick that starting makes, so only the timer is left to see it.
      const supabase = client()
      await supabase.auth.initialize()
      await sleep(300)
      const { data } = await supabase.auth.signUp({
        email: `ttl100-${unique()}@example.com`,
        password: 'correct horse',
      })
      const { session } = data
      expect(session, 'no session')
      let refreshed = ''
      supabase.auth.onAuthStateChange((event, next) => {
        if (event === 'TOKEN_REFRESHED') {
          refreshed = next?.refresh_token ?? ''
        }
      })
      const start = Date.now()
      await until(() => refreshed, 'TOKEN_REFRESHED', 40_000)
      expect(refreshed !== session.refresh_token, 'same token')
      return `after ${Date.now() - start} ms`
    },
  },
  {
    name: 'session: a revoked refresh token signs out',
    standIn: true,
    run: async () => {
      const { supabase, key, session } = await signedIn()
      await supabase.auth.initialize()
      await supabase.auth.stopAutoRefresh()
      const events: string[] = []
      supabase.auth.onAuthStateChange((event) => events.push(event))
      await test(`revoke?token=${session.refresh_token}`)
      // While the access token still works, auth-js keeps a session it cannot refresh.
      expire(key)
      const { error } = await supabase.auth.refreshSession()
      expect(error, 'no error')
      await until(() => events.includes('SIGNED_OUT'), 'SIGNED_OUT')
      expect(storage.get(key) === undefined, 'still in storage')
      return error.code ?? error.message
    },
  },
  {
    name: 'session: PKCE is S256 without @react-gpui/crypto',
    run: async () => {
      // The app as it is with only core: it has no crypto.subtle.
      const { subtle } = crypto
      Object.defineProperty(crypto, 'subtle', {
        configurable: true,
        value: undefined,
        writable: true,
      })
      try {
        const { method } = await challengeMethod()
        expect(method === 's256', `method is ${method}`)
        return method
      } finally {
        Object.defineProperty(crypto, 'subtle', {
          configurable: true,
          value: subtle,
          writable: true,
        })
      }
    },
  },
  {
    name: 'session: PKCE is S256 with @react-gpui/crypto, and the code exchanges',
    run: async () => {
      const { supabase, url, method } = await challengeMethod()
      expect(method === 's256', `method is ${method}`)
      if (REAL) {
        return method
      }
      const { code } = await (await fetch(url)).json()
      const { data, error } = await supabase.auth.exchangeCodeForSession(code)
      expect(data.session, `${error?.message}`)
      return `${method}, signed in`
    },
  },
]

const database: Check[] = [
  {
    name: 'db: insert, filter, order, update, delete',
    run: async () => {
      const { supabase } = await signedIn()
      const low = await add(supabase, 'low', 1)
      await add(supabase, 'high', 3)
      await add(supabase, 'mid', 2)
      const list = await supabase
        .from('todos')
        .select('title, priority')
        .gt('priority', 1)
        .order('priority', { ascending: false })
      expect(
        list.data?.map((todo) => todo.title).join() === 'high,mid',
        `got ${JSON.stringify(list.data)}`
      )
      const changed = await supabase
        .from('todos')
        .update({ done: true })
        .eq('id', low.id)
        .select()
        .single<Todo>()
      expect(changed.data?.done === true, `${changed.error?.message}`)
      const gone = await supabase.from('todos').delete().eq('id', low.id)
      expect(gone.status === 204, `delete ${gone.status}`)
      const left = await supabase.from('todos').select()
      expect(left.data?.length === 2, 'not deleted')
      return 'ok'
    },
  },
  {
    name: 'db: upsert, maybeSingle, count and range',
    run: async () => {
      const { supabase } = await signedIn()
      const one = await add(supabase, 'first', 1)
      await add(supabase, 'second', 2)
      await supabase.from('todos').upsert({ id: one.id, title: 'renamed' })
      const found = await supabase
        .from('todos')
        .select()
        .eq('id', one.id)
        .maybeSingle<Todo>()
      expect(found.data?.title === 'renamed', `${found.error?.message}`)
      const none = await supabase
        .from('todos')
        .select()
        .eq('title', 'no such')
        .maybeSingle()
      expect(none.data === null && !none.error, `${none.error?.message}`)
      const page = await supabase
        .from('todos')
        .select('*', { count: 'exact' })
        .order('id')
        .range(1, 1)
      expect(page.count === 2 && page.data?.length === 1, `${page.count}`)
      const head = await supabase
        .from('todos')
        .select('*', { count: 'exact', head: true })
      expect(head.count === 2 && head.data === null, `head ${head.count}`)
      return 'ok'
    },
  },
  {
    name: 'db: errors, single and throwOnError',
    run: async () => {
      const { supabase } = await signedIn()
      const one = await add(supabase, 'once')
      const twice = await supabase
        .from('todos')
        .insert({ id: one.id, title: 'again' })
      expect(twice.error?.code === '23505', `got ${twice.error?.code}`)
      const many = await supabase
        .from('todos')
        .select()
        .eq('title', 'x')
        .single()
      expect(many.error?.code === 'PGRST116', `got ${many.error?.code}`)
      let thrown = ''
      try {
        await supabase.from('nowhere').select().throwOnError()
      } catch (error) {
        thrown = (error as { code: string }).code
      }
      expect(thrown === 'PGRST205', `threw ${thrown}`)
      return `23505 PGRST116 ${thrown}`
    },
  },
  {
    name: 'db: signed out sees nothing and cannot write',
    run: async () => {
      const { supabase } = await signedIn()
      await add(supabase, 'private')
      const anon = client()
      const read = await anon.from('todos').select()
      expect(read.data?.length === 0, `read ${read.data?.length}`)
      const write = await anon.from('todos').insert({ title: 'no' })
      expect(write.error?.code === '42501', `got ${write.error?.code}`)
      return '42501'
    },
  },
  {
    name: 'db: 1000 rows of 1 kB in and out',
    timeout: 20_000,
    run: async () => {
      const { supabase } = await signedIn()
      const rows = Array.from({ length: 1000 }, (_, i) => ({
        title: `${i} ${'é☕x'.repeat(170)}`,
        priority: i,
      }))
      return stall(async () => {
        const sent = await supabase.from('todos').insert(rows)
        expect(!sent.error, `${sent.error?.message}`)
        const { data } = await supabase
          .from('todos')
          .select()
          .order('priority')
          .limit(1000)
        expect(data?.length === 1000, `${data?.length} rows`)
        expect(data[999]?.title === rows[999]?.title, 'text changed')
      })
    },
  },
  {
    name: 'db: rpc',
    run: async () => {
      const { supabase } = await signedIn()
      const { data, error } = await supabase.rpc('add', { a: 2, b: 3 })
      expect(data === 5, `${data} ${error?.message}`)
      return '5'
    },
  },
  {
    name: 'db: abortSignal, a timeout signal and db.timeout cancel',
    standIn: true,
    run: async () => {
      const supabase = client()
      const start = Date.now()
      const controller = new AbortController()
      setTimeout(() => controller.abort(), 200)
      const first = await supabase
        .from('slow')
        .select()
        .abortSignal(controller.signal)
      const second = await supabase
        .from('slow')
        .select()
        .abortSignal(AbortSignal.timeout(200))
      const third = await client({ db: { timeout: 200 } })
        .from('slow')
        .select()
      for (const [i, one] of [first, second, third].entries()) {
        expect(
          CANCELLED.test(one.error?.message ?? ''),
          `${i}: ${one.error?.message}`
        )
      }
      const took = Date.now() - start
      expect(took < 2000, `took ${took} ms`)
      return `${first.error?.message} / ${second.error?.message}`
    },
  },
  {
    name: 'db: a 503 is retried by itself',
    standIn: true,
    run: async () => {
      const { data, error } = await client()
        .from('flaky')
        .select()
        .eq('key', unique())
      expect(data?.[0]?.attempts === 2, `${error?.message}`)
      return 'second try'
    },
  },
]

const functions: Check[] = [
  {
    name: 'functions: invoke, and an error with its body',
    standIn: true,
    run: async () => {
      const { supabase, session } = await signedIn()
      const ok = await supabase.functions.invoke('hello', {
        body: { name: 'Ada' },
      })
      expect(ok.data?.message === 'Hello Ada', `${ok.error?.message}`)
      expect(ok.data.by === session.user.id, 'not as the user')
      const bad = await supabase.functions.invoke('fail')
      expect(bad.error instanceof FunctionsHttpError, `${bad.error?.name}`)
      const body = await bad.error.context.json()
      expect(body.reason === 'broken on purpose', 'no body')
      return body.reason
    },
  },
  {
    name: 'functions: a server-sent stream arrives in pieces, and aborts',
    standIn: true,
    run: async () => {
      const supabase = client()
      const { data } = await supabase.functions.invoke('stream')
      const reader = (data as Response).body?.getReader()
      expect(reader, 'no body to read')
      const times: number[] = []
      let text = ''
      const decoder = new TextDecoder()
      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          break
        }
        times.push(Date.now())
        text += decoder.decode(value, { stream: true })
      }
      expect(text.includes('data: four'), text)
      const spread = (times.at(-1) ?? 0) - (times[0] ?? 0)
      expect(spread > 400, `all within ${spread} ms`)

      const controller = new AbortController()
      const again = await supabase.functions.invoke('stream', {
        signal: controller.signal,
      })
      const second = (again.data as Response).body?.getReader()
      expect(second, 'no body')
      await second.read()
      controller.abort()
      let stopped = ''
      try {
        while (true) {
          if ((await second.read()).done) {
            break
          }
        }
      } catch (error) {
        stopped = (error as Error).name
      }
      expect(stopped === 'AbortError', `ended with ${stopped || 'no error'}`)
      return `${times.length} pieces over ${spread} ms`
    },
  },
]

const files: Check[] = [
  {
    name: 'storage: a string, a duplicate, upsert, list, remove',
    run: async () => {
      const { supabase } = await signedIn()
      const folder = unique()
      const path = `${folder}/note.txt`
      await upload(supabase, path, 'héllo ☕')
      const blob = await download(supabase, path)
      expect((await blob.text()) === 'héllo ☕', 'text changed')
      const again = await bucket(supabase).upload(path, 'two')
      expect(
        again.error?.message.includes('already exists'),
        `${again.error?.message}`
      )
      await upload(supabase, path, 'two', { upsert: true })
      expect((await (await download(supabase, path)).text()) === 'two', 'old')
      const list = await bucket(supabase).list(folder)
      expect(list.data?.[0]?.name === 'note.txt', `${list.error?.message}`)
      await bucket(supabase).remove([path])
      const gone = await bucket(supabase).download(path)
      expect(gone.error, 'still there')
      return 'ok'
    },
  },
  {
    name: 'storage: 5 MB Uint8Array up, Blob down',
    timeout: 30_000,
    run: async () => {
      const { supabase } = await signedIn()
      const path = `${unique()}/big.bin`
      const sent = bytes(5 * 1024 * 1024)
      const up = await stall(async () => {
        await upload(supabase, path, sent, {
          contentType: 'application/octet-stream',
        })
      })
      let got: Uint8Array = new Uint8Array()
      const down = await stall(async () => {
        const blob = await download(supabase, path)
        got = new Uint8Array(await blob.arrayBuffer())
      })
      same(got, sent)
      return `up ${up}; down ${down}`
    },
  },
  {
    name: 'storage: a Blob of strings uploads with its type',
    run: async () => {
      const { supabase } = await signedIn()
      const path = `${unique()}/page.html`
      await upload(
        supabase,
        path,
        new Blob(['<p>', 'hi ☕', '</p>'], { type: 'text/html' })
      )
      const blob = await download(supabase, path)
      expect((await blob.text()) === '<p>hi ☕</p>', 'changed')
      expect(blob.type.startsWith('text/html'), `type ${blob.type}`)
      return blob.type
    },
  },
  {
    name: 'storage: a Blob made from bytes uploads',
    run: async () => {
      const { supabase } = await signedIn()
      const path = `${unique()}/bytes.bin`
      const sent = bytes(1000)
      // The types refuse bytes too, as React Native's Blob does.
      await upload(supabase, path, new Blob([sent as unknown as string]))
      same(
        new Uint8Array(await (await download(supabase, path)).arrayBuffer()),
        sent
      )
      return 'ok'
    },
  },
  {
    name: 'storage: the same bytes, not wrapped in a Blob',
    run: async () => {
      const { supabase } = await signedIn()
      const path = `${unique()}/bytes.bin`
      const sent = bytes(1000)
      await upload(supabase, path, sent.buffer)
      same(
        new Uint8Array(await (await download(supabase, path)).arrayBuffer()),
        sent
      )
      return 'ok'
    },
  },
  {
    name: 'storage: a file from disk, by its path',
    run: async () => {
      const { supabase } = await signedIn()
      const path = `${unique()}/bundle.js`
      // The app's own bundle: a file of some size that is surely there.
      const file = new File('index.js')
      expect(file.exists && file.size > 100_000, `size ${file.size}`)
      await upload(supabase, path, file)
      const blob = await download(supabase, path)
      expect(blob.size === file.size, `${blob.size} of ${file.size}`)
      expect((await blob.text()) === (await file.text()), 'changed')
      return `${file.size} bytes as ${blob.type}`
    },
  },
  {
    name: 'storage: signed and public URLs',
    run: async () => {
      const { supabase } = await signedIn()
      const path = `${unique()}/link.txt`
      await upload(supabase, path, 'linked')
      const signed = await bucket(supabase).createSignedUrl(path, 60)
      expect(signed.data, `${signed.error?.message}`)
      const got = await fetch(signed.data.signedUrl)
      expect((await got.text()) === 'linked', `signed ${got.status}`)
      const bad = await fetch(`${signed.data.signedUrl}x`)
      expect(!bad.ok, 'a changed token was taken')
      const { publicUrl } = bucket(supabase).getPublicUrl(path).data
      const open = await fetch(publicUrl)
      expect((await open.text()) === 'linked', `public ${open.status}`)
      return 'ok'
    },
  },
  {
    name: 'storage: download().asStream() reads in pieces',
    run: async () => {
      const { supabase } = await signedIn()
      const path = `${unique()}/stream.bin`
      const sent = bytes(2 * 1024 * 1024)
      await upload(supabase, path, sent)
      const { data, error } = await bucket(supabase).download(path).asStream()
      expect(data, `${error?.message}`)
      const reader = data.getReader()
      const got = new Uint8Array(sent.length)
      let offset = 0
      let pieces = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          break
        }
        got.set(value, offset)
        offset += value.length
        pieces += 1
      }
      expect(offset === sent.length, `${offset} bytes`)
      same(got, sent)
      return `${pieces} pieces`
    },
  },
  {
    name: 'storage: a download is cancelled',
    standIn: true,
    run: async () => {
      const { supabase } = await signedIn()
      const controller = new AbortController()
      setTimeout(() => controller.abort(), 200)
      const start = Date.now()
      const { error } = await bucket(supabase).download(
        `${unique()}/file.slow`,
        {},
        { signal: controller.signal }
      )
      expect(Date.now() - start < 2000, 'not cancelled')
      expect(CANCELLED.test(error?.message ?? ''), `${error?.message}`)
      return error?.message ?? ''
    },
  },
]

const realtime: Check[] = [
  {
    name: 'realtime: insert, update and delete arrive, typed',
    run: async () => {
      const { supabase, changes } = await watching()
      const todo = await add(supabase, 'live', 4)
      await supabase.from('todos').update({ done: true }).eq('id', todo.id)
      await supabase.from('todos').delete().eq('id', todo.id)
      await until(() => changes.length >= 3, '3 changes')
      const [inserted, updated, deleted] = changes
      expect(inserted?.eventType === 'INSERT', `${inserted?.eventType}`)
      expect(inserted.new.priority === 4, `priority ${inserted.new.priority}`)
      expect(inserted.new.done === false, `done ${inserted.new.done}`)
      expect(updated?.new.done === true, 'no update')
      expect(deleted?.old.id === todo.id, 'no delete')
      return 'INSERT UPDATE DELETE'
    },
  },
  {
    name: 'realtime: a filter keeps other rows out',
    run: async () => {
      const { supabase, changes } = await watching({}, 'priority=eq.5')
      await add(supabase, 'skip', 1)
      await add(supabase, 'take', 5)
      await heard(changes, 'take')
      expect(changes.length === 1, `${changes.length} changes`)
      return '1 of 2'
    },
  },
  {
    name: 'realtime: broadcast with ack, self, and binary',
    run: async () => {
      const topic = `room-${unique()}`
      const config = { broadcast: { ack: true, self: false } }
      const heardByA: unknown[] = []
      const heardByB: unknown[] = []
      const a = client()
        .channel(topic, { config })
        .on('broadcast', { event: 'say' }, (m) => heardByA.push(m.payload))
      const b = client()
        .channel(topic, { config: { broadcast: { self: true } } })
        .on('broadcast', { event: 'say' }, (m) => heardByB.push(m.payload))
      await join(a)
      await join(b)
      const status = await a.send({
        type: 'broadcast',
        event: 'say',
        payload: { text: 'héllo ☕' },
      })
      expect(status === 'ok', status)
      await until(() => heardByB.length === 1, 'message')
      expect((heardByB[0] as { text: string }).text === 'héllo ☕', 'changed')
      expect(heardByA.length === 0, 'a heard itself')
      await a.send({
        type: 'broadcast',
        event: 'say',
        payload: bytes(70_000).buffer,
      })
      await until(() => heardByB.length === 2, 'binary message')
      same(new Uint8Array(heardByB[1] as ArrayBuffer), bytes(70_000))
      await b.send({ type: 'broadcast', event: 'say', payload: { n: 1 } })
      await until(() => heardByB.length === 3, 'own message')
      await until(() => heardByA.length === 1, 'reply')
      return 'ok'
    },
  },
  {
    name: 'realtime: send before subscribe, and httpSend, go over REST',
    run: async () => {
      const topic = `room-${unique()}`
      const got: number[] = []
      const listener = client()
        .channel(topic)
        .on('broadcast', { event: 'n' }, (m) => got.push(m.payload.n))
      await join(listener)
      const sender = client().channel(topic)
      const status = await sender.send({
        type: 'broadcast',
        event: 'n',
        payload: { n: 1 },
      })
      expect(status === 'ok', status)
      const sent = await sender.httpSend('n', { n: 2 })
      expect(sent.success, 'httpSend')
      await until(() => got.length === 2, 'both messages')
      return got.sort().join()
    },
  },
  {
    name: 'realtime: presence joins and leaves',
    run: async () => {
      const topic = `here-${unique()}`
      const channel = (key: string) =>
        client()
          .channel(topic, { config: { presence: { key } } })
          .on('presence', { event: 'sync' }, () => undefined)
      const a = channel('a')
      const b = channel('b')
      await join(a)
      await join(b)
      expect((await a.track({ name: 'Ada' })) === 'ok', 'track')
      await until(() => b.presenceState().a, 'a in b')
      await a.untrack()
      await until(() => !b.presenceState().a, 'a gone')
      return 'ok'
    },
  },
  {
    name: 'realtime: removeAllChannels closes the socket',
    standIn: true,
    run: async () => {
      await sleep(300)
      const before = (await test('stats')).sockets
      const supabase = client()
      await join(supabase.channel(unique()))
      expect((await test('stats')).sockets === before + 1, 'no socket')
      await supabase.removeAllChannels()
      await until(
        async () => (await test('stats')).sockets === before,
        'socket closed'
      )
      return 'closed'
    },
  },
  {
    name: 'realtime: a refreshed token reaches the channel',
    standIn: true,
    run: async () => {
      const { supabase } = await watching()
      const { data } = await supabase.auth.refreshSession()
      const token = data.session?.access_token
      await until(
        async () => (await test('stats')).tokens.includes(token),
        'access_token push'
      )
      return 'sent'
    },
  },
  {
    name: 'realtime: rejoins after the socket is dropped',
    standIn: true,
    timeout: 20_000,
    run: async () => {
      const { supabase, changes, statuses } = await watching()
      const start = Date.now()
      await test('drop')
      await until(() => joined(statuses) === 2, 'second SUBSCRIBED')
      const took = Date.now() - start
      await add(supabase, 'after drop')
      await heard(changes, 'after drop')
      return `${took} ms: ${statuses.join(' ')}`
    },
  },
  {
    name: 'realtime: rejoins after the server was away 2.5 s',
    standIn: true,
    timeout: 25_000,
    run: async () => {
      const { supabase, changes, statuses } = await watching()
      const start = Date.now()
      await test('outage?ms=2500')
      await until(() => joined(statuses) === 2, 'second SUBSCRIBED', 20_000)
      const took = Date.now() - start
      await add(supabase, 'after outage')
      await heard(changes, 'after outage')
      return `${took} ms`
    },
  },
  {
    name: 'realtime: a silent connection is found by heartbeat',
    standIn: true,
    timeout: 25_000,
    run: async () => {
      const beats: string[] = []
      const { supabase, changes, statuses } = await watching({
        realtime: {
          heartbeatIntervalMs: 500,
          heartbeatCallback: (status) => beats.push(status),
        },
      })
      await until(() => beats.includes('ok'), 'heartbeat')
      await test('mute')
      await until(() => joined(statuses) === 2, 'second SUBSCRIBED', 15_000)
      expect(beats.includes('timeout'), 'no timeout reported')
      await add(supabase, 'after silence')
      await heard(changes, 'after silence')
      return 'timeout, rejoined'
    },
  },
]

export const checks = [
  ...auth,
  ...database,
  ...functions,
  ...files,
  ...realtime,
].filter((check) => !(REAL && check.standIn))

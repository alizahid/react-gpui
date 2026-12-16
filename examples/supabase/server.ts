// biome-ignore-all lint/correctness/noUndeclaredVariables: this file runs in Bun
// biome-ignore-all lint/performance/noAwaitInLoops: in order
// biome-ignore-all lint/performance/useTopLevelRegex: a test server
// biome-ignore-all lint/style/useNamedCaptureGroup: short patterns
// biome-ignore-all lint/style/useCollapsedIf: the comment belongs to the inner one
// biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: one function for each service
// A stand-in for a Supabase project: `bun run server`. It speaks just enough of the auth,
// PostgREST, storage, functions and realtime protocols for the checks, in the shapes the
// installed supabase-js sends and reads. It is not Supabase: everything is in memory.

import { createHmac } from 'node:crypto'
import type { ServerWebSocket } from 'bun'

const PORT = 4322
const KEY = 'sb_publishable_local'

// biome-ignore lint/suspicious/noExplicitAny: rows and payloads are whatever was sent
type Json = any

const json = (body: Json, status = 200, headers?: Record<string, string>) =>
  Response.json(body, { headers, status })
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const id = () => crypto.randomUUID()

// Auth

interface User {
  email: string
  id: string
  password: string
  user_metadata: Json
}

const users = new Map<string, User>()
/** Refresh token to the email it is for. Each is used once. */
const refreshTokens = new Map<string, string>()
/** PKCE codes, to the challenge they must answer. */
const codes = new Map<string, { challenge: string; method: string }>()
const stats = { refreshes: 0 }

/** `ttl90-name@x` gets access tokens that last 90 seconds. */
const lifetime = (email: string) =>
  Number(email.match(/^ttl(\d+)-/u)?.[1] ?? 3600)

const b64 = (value: Json) =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

function jwt(claims: Json) {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}`
  return `${body}.${createHmac('sha256', 'secret').update(body).digest('base64url')}`
}

const publicUser = ({ password, ...user }: User) => ({
  ...user,
  aud: 'authenticated',
  created_at: new Date(0).toISOString(),
  role: 'authenticated',
  app_metadata: { provider: 'email' },
})

function session(user: User) {
  const expires_in = lifetime(user.email)
  const expires_at = Math.floor(Date.now() / 1000) + expires_in
  const refresh_token = id()
  refreshTokens.set(refresh_token, user.email)
  return {
    access_token: jwt({
      sub: user.id,
      email: user.email,
      role: 'authenticated',
      exp: expires_at,
      jti: id(),
    }),
    token_type: 'bearer',
    expires_in,
    expires_at,
    refresh_token,
    user: publicUser(user),
  }
}

/** Who a token is for: `anon` for the API key, `undefined` for a token that is no good. */
function who(token: string | null | undefined) {
  if (!token || token === KEY) {
    return 'anon'
  }
  const [head, body, signature] = token.split('.')
  if (
    !signature ||
    createHmac('sha256', 'secret')
      .update(`${head}.${body}`)
      .digest('base64url') !== signature
  ) {
    return
  }
  const claims = JSON.parse(Buffer.from(body ?? '', 'base64url').toString())
  return claims.exp * 1000 > Date.now() ? (claims.sub as string) : undefined
}

const bearer = (request: Request) =>
  request.headers.get('authorization')?.replace(/^Bearer /u, '')

const authError = (status: number, code: string, text: string) =>
  json({ code, message: text }, status, {
    'x-supabase-api-version': '2024-01-01',
  })

const byId = (userId: string | undefined) =>
  [...users.values()].find((user) => user.id === userId)

async function auth(request: Request, url: URL, path: string) {
  const body: Json = await request.json().catch(() => ({}))

  if (path === 'signup') {
    if (users.has(body.email)) {
      return authError(422, 'user_already_exists', 'User already registered')
    }
    if ((body.password ?? '').length < 6) {
      return authError(422, 'weak_password', 'Password is too short')
    }
    const user = {
      email: body.email,
      id: id(),
      password: body.password,
      user_metadata: body.data ?? {},
    }
    users.set(user.email, user)
    return json(session(user))
  }

  if (path === 'token') {
    const grant = url.searchParams.get('grant_type')
    if (grant === 'password') {
      const user = users.get(body.email)
      return user && user.password === body.password
        ? json(session(user))
        : authError(400, 'invalid_credentials', 'Invalid login credentials')
    }
    if (grant === 'refresh_token') {
      stats.refreshes += 1
      const user = users.get(refreshTokens.get(body.refresh_token) ?? '')
      if (!user) {
        return authError(
          400,
          'refresh_token_not_found',
          'Invalid Refresh Token'
        )
      }
      refreshTokens.delete(body.refresh_token)
      // Long enough for two callers to be in flight at once.
      await pause(100)
      return json(session(user))
    }
    if (grant === 'pkce') {
      const code = codes.get(body.auth_code)
      const answer =
        code?.method === 's256'
          ? new Bun.CryptoHasher('sha256')
              .update(body.code_verifier)
              .digest('base64url')
          : body.code_verifier
      if (!code || answer !== code.challenge) {
        return authError(400, 'bad_code_verifier', 'code verifier mismatch')
      }
      codes.delete(body.auth_code)
      const user = {
        email: `oauth-${id()}@example.com`,
        id: id(),
        password: id(),
        user_metadata: {},
      }
      users.set(user.email, user)
      return json(session(user))
    }
  }

  if (path === 'authorize') {
    const code = id()
    codes.set(code, {
      challenge: url.searchParams.get('code_challenge') ?? '',
      method: url.searchParams.get('code_challenge_method') ?? '',
    })
    // The real server redirects to the app; a check reads the code from the body.
    return json({ code })
  }

  const userId = who(bearer(request))
  const user = byId(userId)

  if (path === 'logout') {
    for (const [token, email] of refreshTokens) {
      if (email === user?.email) {
        refreshTokens.delete(token)
      }
    }
    return new Response(null, { status: 204 })
  }

  if (path === 'user') {
    if (!user) {
      return authError(401, 'bad_jwt', 'invalid JWT')
    }
    if (request.method === 'PUT') {
      Object.assign(user.user_metadata, body.data)
    }
    return json(publicUser(user))
  }

  return json({ message: 'not found' }, 404)
}

// Database

type Row = Record<string, Json>

const tables: Record<string, Row[]> = { todos: [] }
let serial = 0
const flaky = new Map<string, number>()

const compare = (value: Json, raw: string) =>
  typeof value === 'number'
    ? value - Number(raw)
    : String(value).localeCompare(raw)

function matches(row: Row, column: string, filter: string) {
  const dot = filter.indexOf('.')
  const operator = filter.slice(0, dot)
  const raw = filter.slice(dot + 1)
  switch (operator) {
    case 'eq':
      return String(row[column]) === raw
    case 'neq':
      return String(row[column]) !== raw
    case 'gt':
      return compare(row[column], raw) > 0
    case 'gte':
      return compare(row[column], raw) >= 0
    case 'lt':
      return compare(row[column], raw) < 0
    case 'in':
      return raw
        .slice(1, -1)
        .split(',')
        .map((item) => item.replace(/^"|"$/gu, ''))
        .includes(String(row[column]))
    case 'like':
    case 'ilike':
      return new RegExp(
        `^${raw.replace(/[%*]/gu, '.*')}$`,
        operator === 'ilike' ? 'iu' : 'u'
      ).test(String(row[column]))
    default:
      return false
  }
}

const RESERVED = new Set([
  'select',
  'order',
  'limit',
  'offset',
  'columns',
  'on_conflict',
])

const rls = () =>
  json(
    {
      code: '42501',
      message: 'new row violates row-level security policy',
      details: null,
      hint: null,
    },
    401
  )

async function rest(request: Request, url: URL, path: string) {
  if (path === 'rpc/add') {
    const { a, b } = (await request.json()) as Json
    return json(a + b)
  }
  if (path === 'flaky') {
    const key = url.searchParams.get('key')?.slice(3) ?? ''
    const count = (flaky.get(key) ?? 0) + 1
    flaky.set(key, count)
    return count < 2
      ? json({ message: 'schema cache not loaded' }, 503)
      : json([{ attempts: count }])
  }
  if (path === 'slow') {
    await pause(4000)
    return json([])
  }

  const rows = tables[path]
  if (!rows) {
    return json(
      { code: 'PGRST205', message: `Could not find the table ${path}` },
      404
    )
  }

  const userId = who(bearer(request))
  if (!userId) {
    return json({ code: 'PGRST301', message: 'JWT expired' }, 401)
  }

  const prefer = request.headers.get('prefer') ?? ''
  const mine = rows.filter((row) => row.user_id === userId)
  const filtered = mine.filter((row) =>
    [...url.searchParams].every(
      ([column, filter]) => RESERVED.has(column) || matches(row, column, filter)
    )
  )
  let out: Row[] = filtered

  if (request.method === 'POST') {
    if (userId === 'anon') {
      return rls()
    }
    const sent = (await request.json()) as Json
    const incoming: Row[] = Array.isArray(sent) ? sent : [sent]
    const merge = prefer.includes('resolution=merge-duplicates')
    const clash = incoming.find((row) => rows.some((old) => old.id === row.id))
    if (clash && !merge) {
      return json(
        {
          code: '23505',
          message:
            'duplicate key value violates unique constraint "todos_pkey"',
          details: `Key (id)=(${clash.id}) already exists.`,
          hint: null,
        },
        409
      )
    }
    out = incoming.map((row) => {
      const old = rows.find((item) => item.id === row.id)
      if (old) {
        const before = { ...old }
        Object.assign(old, row)
        changed(path, 'UPDATE', old, before)
        return old
      }
      serial += 1
      const created = {
        done: false,
        priority: 0,
        ...row,
        id: row.id ?? serial,
        user_id: userId,
        created_at: new Date().toISOString(),
      }
      rows.push(created)
      changed(path, 'INSERT', created)
      return created
    })
  } else if (request.method === 'PATCH') {
    const patch = (await request.json()) as Json
    for (const row of filtered) {
      const before = { ...row }
      Object.assign(row, patch)
      changed(path, 'UPDATE', row, before)
    }
  } else if (request.method === 'DELETE') {
    for (const row of filtered) {
      rows.splice(rows.indexOf(row), 1)
      changed(path, 'DELETE', undefined, row)
    }
  }

  const total = out.length

  if (request.method === 'GET' || request.method === 'HEAD') {
    const order = url.searchParams.get('order')?.split(',') ?? []
    out = [...out].sort((left, right) => {
      for (const part of order) {
        const [column = '', direction] = part.split('.')
        const difference =
          typeof left[column] === 'number'
            ? left[column] - right[column]
            : String(left[column]).localeCompare(String(right[column]))
        if (difference) {
          return direction === 'desc' ? -difference : difference
        }
      }
      return 0
    })
    const offset = Number(url.searchParams.get('offset') ?? 0)
    const limit = url.searchParams.get('limit')
    out = out.slice(offset, limit ? offset + Number(limit) : undefined)
  }

  const select = url.searchParams.get('select')
  if (select && select !== '*') {
    const columns = select.split(',')
    out = out.map((row) =>
      Object.fromEntries(columns.map((column) => [column, row[column]]))
    )
  }

  const headers: Record<string, string> = prefer.includes('count=')
    ? { 'content-range': `0-${Math.max(out.length - 1, 0)}/${total}` }
    : {}
  const status = request.method === 'POST' ? 201 : 200

  if (request.method === 'HEAD') {
    return new Response(null, { headers })
  }
  if (request.method !== 'GET' && !prefer.includes('return=representation')) {
    return new Response(null, {
      headers,
      status: request.method === 'POST' ? 201 : 204,
    })
  }
  if (request.headers.get('accept')?.includes('vnd.pgrst.object')) {
    return out.length === 1
      ? json(out[0], status, headers)
      : json(
          {
            code: 'PGRST116',
            message: 'JSON object requested, multiple (or no) rows returned',
            details: `The result contains ${out.length} rows`,
            hint: null,
          },
          406
        )
  }
  return json(out, status, headers)
}

// Storage

interface Stored {
  bytes: Uint8Array<ArrayBuffer>
  /** How the body arrived, so a check can tell. */
  sent: string
  type: string
}

const files = new Map<string, Stored>()

const storageError = (status: number, kind: string, text: string) =>
  json({ statusCode: String(status), error: kind, message: text }, status)

const serve = (file: Stored | undefined) =>
  file
    ? new Response(file.bytes, {
        headers: { 'content-type': file.type, 'x-sent-as': file.sent },
      })
    : storageError(404, 'not_found', 'Object not found')

async function storage(request: Request, url: URL, path: string) {
  const parts = path.split('/').map(decodeURIComponent)
  const [root, second, ...names] = parts
  if (root !== 'object') {
    return storageError(404, 'not_found', 'no route')
  }

  if (second === 'public') {
    return serve(files.get(names.join('/')))
  }

  if (second === 'sign') {
    const key = names.join('/')
    const signature = createHmac('sha256', 'sign').update(key).digest('hex')
    if (request.method === 'GET') {
      return url.searchParams.get('token') === signature
        ? serve(files.get(key))
        : storageError(400, 'InvalidJWT', 'signature verification failed')
    }
    return who(bearer(request)) === 'anon' || !files.has(key)
      ? storageError(404, 'not_found', 'Object not found')
      : json({ signedURL: `/object/sign/${key}?token=${signature}` })
  }

  const userId = who(bearer(request))
  if (!userId || userId === 'anon') {
    return storageError(403, 'Unauthorized', 'row-level security')
  }

  if (second === 'list') {
    const [bucket] = names
    const { prefix } = (await request.json()) as Json
    const start = `${bucket}/${prefix ? `${prefix}/` : ''}`
    return json(
      [...files]
        .filter(([name]) => name.startsWith(start))
        .map(([name, stored]) => ({
          name: name.slice(start.length),
          id: name,
          metadata: { size: stored.bytes.length, mimetype: stored.type },
        }))
    )
  }

  if (request.method === 'DELETE') {
    const { prefixes } = (await request.json()) as Json
    const gone = (prefixes as string[]).filter((name) =>
      files.delete(`${second}/${name}`)
    )
    return json(gone.map((name) => ({ name })))
  }

  const key = [second, ...names].join('/')

  if (request.method === 'GET') {
    // Lets a check stop a download part way.
    if (url.pathname.endsWith('.slow')) {
      await pause(3000)
    }
    return serve(files.get(key))
  }

  if (files.has(key) && request.headers.get('x-upsert') !== 'true') {
    return storageError(409, 'Duplicate', 'The resource already exists')
  }

  const type = request.headers.get('content-type') ?? ''
  let file: Stored
  if (type.startsWith('multipart/form-data')) {
    // supabase-js names the file's part "", which Bun's parser drops. Name it first.
    const raw = Buffer.from(await request.arrayBuffer())
      .toString('latin1')
      .replace('; name="";', '; name="file";')
    const form = await new Response(Buffer.from(raw, 'latin1'), {
      headers: { 'content-type': type },
    }).formData()
    const blob = [...form.values()].find((value) => typeof value !== 'string')
    if (!blob || typeof blob === 'string') {
      return storageError(400, 'invalid', 'no file in the form')
    }
    // Bun guesses a part's type from its name. Read what the part says.
    const boundary = `--${type.split('boundary=')[1]}`
    const head = raw
      .split(boundary)
      .find((part) => part.includes('; name="file"'))
      ?.split('\r\n\r\n')[0]
    file = {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      sent: 'multipart',
      type: head?.match(/content-type: *([^\r]*)/iu)?.[1] ?? '',
    }
  } else {
    file = {
      bytes: new Uint8Array(await request.arrayBuffer()),
      sent: 'raw',
      type,
    }
  }
  files.set(key, file)
  return json({ Key: key, Id: id() })
}

// Edge functions

async function functions(request: Request, path: string) {
  if (path === 'hello') {
    const { name } = (await request.json()) as Json
    return json({ message: `Hello ${name}`, by: who(bearer(request)) })
  }
  if (path === 'fail') {
    return json({ reason: 'broken on purpose' }, 500)
  }
  if (path === 'stream') {
    const stream = new ReadableStream({
      async start(controller) {
        try {
          for (const word of ['one', 'two', 'three', 'four']) {
            controller.enqueue(new TextEncoder().encode(`data: ${word}\n\n`))
            await pause(250)
          }
          controller.close()
        } catch {
          // The reader went away.
        }
      },
    })
    return new Response(stream, {
      headers: { 'content-type': 'text/event-stream' },
    })
  }
  return json({ message: 'not found' }, 404)
}

// Realtime: protocol 2.0.0 of Phoenix, as realtime-js speaks it.

interface Change {
  event: string
  filter?: string
  id: number
  schema: string
  table?: string
}

interface Member {
  changes: Change[]
  config: Json
  joinRef: string
  token?: string
}

interface Socket {
  id: number
  /** Stops answering, as a connection that died without saying so. */
  mute: boolean
  topics: Map<string, Member>
}

const sockets = new Set<ServerWebSocket<Socket>>()
const tokens: string[] = []
let socketSerial = 0
let changeSerial = 0
let outageUntil = 0

const send = (
  ws: ServerWebSocket<Socket>,
  joinRef: string | null,
  ref: string | null,
  topic: string,
  event: string,
  payload: Json
) => ws.send(JSON.stringify([joinRef, ref, topic, event, payload]))

/** A broadcast from the server is binary: kind 4, four lengths and flags, then the parts. */
function frame(
  topic: string,
  event: string,
  payload: Uint8Array,
  binary: boolean
) {
  const name = Buffer.from(topic)
  const kind = Buffer.from(event)
  return Buffer.concat([
    Buffer.from([4, name.length, kind.length, 0, binary ? 0 : 1]),
    name,
    kind,
    payload,
  ])
}

function broadcast(
  topic: string,
  event: string,
  payload: Uint8Array,
  binary: boolean,
  from?: ServerWebSocket<Socket>
) {
  for (const ws of sockets) {
    const member = ws.data.topics.get(topic)
    if (member && (ws !== from || member.config.broadcast?.self)) {
      ws.send(frame(topic, event, payload, binary))
    }
  }
}

const columnType = (value: Json) => {
  if (typeof value === 'number') {
    return 'int8'
  }
  return typeof value === 'boolean' ? 'bool' : 'text'
}

/** As postgres_changes sends them: every value a string, with the type to read it as. */
const record = (row: Row) =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      typeof value === 'boolean' ? String(value).slice(0, 1) : String(value),
    ])
  )

function changed(table: string, type: string, row?: Row, old?: Row) {
  const subject = (row ?? old) as Row
  for (const ws of sockets) {
    for (const [topic, member] of ws.data.topics) {
      if (who(member.token) !== subject.user_id) {
        continue
      }
      const ids = member.changes
        .filter((change) => {
          const [column = '', filter = ''] =
            change.filter?.split(/[=](.*)/su) ?? []
          return (
            (change.event === '*' || change.event === type) &&
            (!change.table || change.table === table) &&
            (!change.filter || matches(subject, column, filter))
          )
        })
        .map((change) => change.id)
      if (ids.length) {
        send(ws, null, null, topic, 'postgres_changes', {
          ids,
          data: {
            type,
            schema: 'public',
            table,
            commit_timestamp: new Date().toISOString(),
            columns: Object.entries(subject).map(([name, value]) => ({
              name,
              type: columnType(value),
            })),
            ...(row && { record: record(row) }),
            ...(old && { old_record: record(old) }),
            errors: null,
          },
        })
      }
    }
  }
}

const presences = new Map<string, Map<number, Json>>()

function untrack(ws: ServerWebSocket<Socket>, topic: string) {
  const meta = presences.get(topic)?.get(ws.data.id)
  if (!meta) {
    return
  }
  presences.get(topic)?.delete(ws.data.id)
  const key = ws.data.topics.get(topic)?.config.presence.key
  for (const other of sockets) {
    if (other.data.topics.has(topic)) {
      send(other, null, null, topic, 'presence_diff', {
        joins: {},
        leaves: { [key]: { metas: [meta] } },
      })
    }
  }
}

function message(ws: ServerWebSocket<Socket>, raw: string | Buffer) {
  if (typeof raw !== 'string') {
    // A broadcast from a client: kind 3, five lengths and the encoding.
    const lengths = [...raw.subarray(1, 6)]
    const binary = raw[6] === 0
    let offset = 7
    const [joinRef, ref, topic, event] = lengths.map((length) => {
      const part = raw.subarray(offset, offset + length).toString()
      offset += length
      return part
    }) as [string, string, string, string]
    const member = ws.data.topics.get(topic)
    if (!member) {
      return
    }
    broadcast(topic, event, raw.subarray(offset), binary, ws)
    if (member.config.broadcast?.ack) {
      send(ws, joinRef, ref, topic, 'phx_reply', {
        status: 'ok',
        response: {},
      })
    }
    return
  }

  const [joinRef, ref, topic, event, payload] = JSON.parse(raw)
  const reply = (response: Json = {}, status = 'ok') =>
    send(ws, joinRef, ref, topic, 'phx_reply', { status, response })

  if (ws.data.mute) {
    return
  }

  if (event === 'heartbeat') {
    return reply()
  }

  if (event === 'phx_join') {
    const { config } = payload
    const changes = (config.postgres_changes as Omit<Change, 'id'>[]).map(
      (change) => {
        changeSerial += 1
        return { ...change, id: changeSerial }
      }
    )
    ws.data.topics.set(topic, {
      changes,
      config,
      joinRef,
      token: payload.access_token,
    })
    reply({ postgres_changes: changes })
    if (config.presence?.enabled) {
      send(
        ws,
        null,
        null,
        topic,
        'presence_state',
        Object.fromEntries(
          [...(presences.get(topic) ?? [])].map(([socket, meta]) => {
            const other = [...sockets].find((item) => item.data.id === socket)
            return [
              other?.data.topics.get(topic)?.config.presence.key,
              { metas: [meta] },
            ]
          })
        )
      )
    }
    return
  }

  const member = ws.data.topics.get(topic)
  if (!member) {
    return reply({ reason: 'unmatched topic' }, 'error')
  }

  if (event === 'phx_leave') {
    untrack(ws, topic)
    ws.data.topics.delete(topic)
    return reply()
  }

  if (event === 'access_token') {
    member.token = payload.access_token
    tokens.push(payload.access_token)
    return
  }

  if (event === 'presence') {
    if (payload.event === 'untrack') {
      untrack(ws, topic)
      return reply()
    }
    const meta = { ...payload.payload, phx_ref: id() }
    const room = presences.get(topic) ?? new Map<number, Json>()
    presences.set(topic, room.set(ws.data.id, meta))
    reply()
    for (const other of sockets) {
      if (other.data.topics.has(topic)) {
        send(other, null, null, topic, 'presence_diff', {
          joins: { [member.config.presence.key]: { metas: [meta] } },
          leaves: {},
        })
      }
    }
  }
}

// For the checks only.
async function test(url: URL, path: string) {
  if (path === 'stats') {
    return json({
      refreshes: stats.refreshes,
      sockets: sockets.size,
      tokens,
    })
  }
  if (path === 'drop') {
    for (const ws of sockets) {
      ws.terminate()
    }
  } else if (path === 'outage') {
    outageUntil = Date.now() + Number(url.searchParams.get('ms'))
    for (const ws of sockets) {
      ws.terminate()
    }
  } else if (path === 'mute') {
    for (const ws of sockets) {
      ws.data.mute = true
    }
  } else if (path === 'revoke') {
    refreshTokens.delete(url.searchParams.get('token') ?? '')
  }
  await pause(0)
  return json({ ok: true })
}

Bun.serve<Socket>({
  hostname: '127.0.0.1',
  port: PORT,
  async fetch(request, server) {
    const url = new URL(request.url)
    const [, service, version, ...rest_] = url.pathname.split('/')
    const path = rest_.join('/')

    if (service === 'test') {
      return test(url, [version, ...rest_].join('/'))
    }

    if (service === 'realtime' && path === 'websocket') {
      if (Date.now() < outageUntil) {
        return new Response('down', { status: 503 })
      }
      socketSerial += 1
      return url.searchParams.get('apikey') === KEY &&
        server.upgrade(request, {
          data: { id: socketSerial, mute: false, topics: new Map() },
        })
        ? undefined
        : new Response('no', { status: 401 })
    }

    // A signed or public file is fetched by a plain request, with no key.
    const open =
      /^object\/(public|sign)\//u.test(path) && request.method === 'GET'
    if (!(open || request.headers.get('apikey') === KEY)) {
      // `authorize` is a page a browser is sent to, with no key either.
      if (path !== 'authorize') {
        return json({ message: 'No API key found in request' }, 401)
      }
    }

    switch (service) {
      case 'auth':
        return auth(request, url, path)
      case 'rest':
        return rest(request, url, path)
      case 'storage':
        return storage(request, url, path)
      case 'functions':
        return functions(request, path)
      case 'realtime': {
        // REST broadcast: a batch, or one event named in the path.
        const [, topic, , event] = path.split('/').slice(1)
        if (topic && event) {
          broadcast(
            `realtime:${decodeURIComponent(topic)}`,
            decodeURIComponent(event),
            new Uint8Array(await request.arrayBuffer()),
            false
          )
        } else {
          for (const item of ((await request.json()) as Json).messages) {
            broadcast(
              `realtime:${item.topic}`,
              item.event,
              Buffer.from(JSON.stringify(item.payload)),
              false
            )
          }
        }
        return new Response(null, { status: 202 })
      }
      default:
        return json({ message: 'not found' }, 404)
    }
  },
  websocket: {
    open: (ws) => {
      sockets.add(ws)
    },
    message,
    close: (ws) => {
      for (const topic of ws.data.topics.keys()) {
        untrack(ws, topic)
      }
      sockets.delete(ws)
    },
  },
})

console.log(`server on http://127.0.0.1:${PORT}`)

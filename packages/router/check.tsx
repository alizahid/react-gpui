// `bun check.tsx` runs a router in the real reconciler, against a stand-in for the host: links,
// redirects, params and layouts, and what a table may not say.

import assert from 'node:assert/strict'

const later = globalThis.setTimeout
const clickable = new Set<number>()
const errors: string[] = []

;(globalThis as Record<string, unknown>).__host = (
  op: string,
  payload?: string
) => {
  const data = payload === undefined ? undefined : JSON.parse(payload)

  if (op === 'runtime') {
    return JSON.stringify({ platform: 'macos', theme: 'dark' })
  }
  // Core's console says what it is given to the host.
  if (op === 'log') {
    if (data.level === 'error') {
      errors.push(data.message)
    } else {
      process.stdout.write(`${data.message}\n`)
    }
  }
  if (op === 'timer') {
    later(() => dispatch('timer', data.id), data.ms)
  }
  if (op === 'commit') {
    for (const [command, id, props] of data) {
      if (command === 'props' && props.events?.includes('click')) {
        clickable.add(id)
      }
    }
  }
}

const dispatch = (kind: string, payload: unknown) =>
  (
    globalThis as unknown as {
      __dispatch: (kind: string, payload: string) => void
    }
  ).__dispatch(kind, JSON.stringify(payload))

const { render } = await import('@react-gpui/core')
const { useState } = await import('react')
const {
  createRouter,
  Link,
  Outlet,
  Redirect,
  useBlocker,
  useGlobalParams,
  useLocalParams,
  usePath,
  useRouter,
} = await import('./src/index')

// The table is not registered here, so what the hooks are given is loose.
// biome-ignore lint/suspicious/noExplicitAny: the types have a check of their own
type Loose = any

const seen: Loose = {}
const settle = () => new Promise((resolve) => later(resolve, 30))

function Home() {
  seen.screen = 'home'
  const [block, setBlock] = useState(false)
  seen.block = setBlock
  seen.blocker = useBlocker(block)

  return <Link {...({ params: { id: 7 }, to: '/users/:id' } as Loose)} />
}

function User() {
  seen.screen = 'user'
  seen.params = useLocalParams()

  return null
}

function Shell() {
  seen.shell = {
    global: useGlobalParams(),
    local: useLocalParams(),
    path: usePath(),
  }

  return <Outlet />
}

function File() {
  seen.screen = 'file'
  seen.params = useLocalParams()

  return null
}

// Beside the router, as a title bar or a menu is.
function Beside() {
  seen.router = useRouter()
  seen.beside = {
    global: useGlobalParams(),
    local: useLocalParams(),
    path: usePath(),
  }

  return null
}

const Old = () => <Redirect {...({ to: '/' } as Loose)} />

const router = createRouter({
  '/': Home,
  '/files/:folder': { layout: Shell, routes: { ':name': File } },
  '/old': Old,
  '/users/:id': {
    params: { id: Number, starred: Boolean, tab: ['posts', 'likes'] },
    screen: User,
  },
})

const app = (
  <>
    <Beside />
    <router.Router />
  </>
)

render(app)
await settle()
assert.equal(seen.screen, 'home')
assert.deepEqual(seen.beside, { global: {}, local: {}, path: '/' })

// A link goes where it says.
for (const id of clickable) {
  dispatch('event', {
    id,
    modifiers: {},
    type: 'click',
  })
}
await settle()
assert.equal(seen.screen, 'user')
assert.deepEqual(seen.params, { id: 7 })
assert.deepEqual(seen.beside, {
  global: { id: 7 },
  local: { id: 7 },
  path: '/users/:id',
})

// Params change on the same screen, are read as their types, and keep the others.
seen.router.setParams({ starred: false, tab: 'likes' })
await settle()
seen.router.setParams({ id: 8 })
await settle()
assert.deepEqual(seen.params, { id: 8, starred: false, tab: 'likes' })
seen.router.setParams({ tab: undefined })
await settle()
assert.deepEqual(seen.params, { id: 8, starred: false })

// Those changes replaced the screen, so back goes home.
seen.router.back()
await settle()
assert.equal(seen.screen, 'home')

// A value with what a path is made of comes back as it was, to the layout too.
seen.router.navigate({
  params: { folder: 'a/b c', name: '50% & ?=#' },
  to: '/files/:folder/:name',
})
await settle()
assert.equal(seen.screen, 'file')
assert.deepEqual(seen.params, { folder: 'a/b c', name: '50% & ?=#' })
// A layout's own params are its own; the screen's are all of them, wherever they are asked for.
const both = { folder: 'a/b c', name: '50% & ?=#' }

assert.deepEqual(seen.shell, {
  global: both,
  local: { folder: 'a/b c' },
  path: '/files/:folder/:name',
})
assert.deepEqual(seen.beside, {
  global: both,
  local: both,
  path: '/files/:folder/:name',
})

render(null)
await settle()

// A redirect goes on at once.
render(app)
await settle()
seen.router.navigate({ to: '/old' })
await settle()
assert.equal(seen.screen, 'home')

// A link beside the router goes too.
render(null)
await settle()
clickable.clear()
render(
  <>
    <Beside />
    <Link {...({ params: { id: 9 }, to: '/users/:id' } as Loose)} />
  </>
)
await settle()
for (const id of clickable) {
  dispatch('event', {
    id,
    modifiers: {},
    type: 'click',
  })
}
await settle()
assert.deepEqual(seen.beside.global, { id: 9 })
seen.router.back()
await settle()
render(app)
await settle()
assert.equal(seen.screen, 'home')

// A blocker holds a navigation until it is let through.
seen.block(true)
await settle()
seen.router.navigate({ replace: true, to: '/' })
await settle()
assert.equal(seen.blocker.state, 'blocked')
seen.blocker.reset()
await settle()
assert.equal(seen.blocker.state, 'unblocked')

assert.throws(
  () => seen.router.navigate({ to: '/users/:id' }),
  /needs the param id/u
)
assert.throws(() => createRouter({ '/a': Home }), /screen at '\/'/u)
assert.throws(
  () => createRouter({ '/': { parms: {}, screen: Home } }),
  /has parms/u
)
assert.throws(() => createRouter({ '/': {} }), /no screen and no routes/u)
assert.throws(
  () => createRouter({ '/': { layout: Shell, screen: Home } }),
  /not both/u
)
assert.throws(
  () => createRouter({ '/': { routes: { '/': Home }, screen: Home } }),
  /not both/u
)
assert.deepEqual(errors, [])

// What a screen throws reaches the app, not react-router's page for it, which is HTML.
const broken = createRouter({
  '/': () => {
    throw new Error('broken screen')
  },
})

render(<broken.Router />)
await settle()
assert.match(errors.join('\n'), /Uncaught error:.*broken screen/u)

console.log('router: all checks passed')
process.exit(0)

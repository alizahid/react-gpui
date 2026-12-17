// The types' self-check, part of `tsc`: what a table allows, and what it refuses. The screens use
// the hooks and are in the table, which is the circle that once made every type `any`.

import type { Params, Path } from '@react-gpui/router'
import {
  createRouter,
  Link,
  Outlet,
  Redirect,
  useGlobalParams,
  useLocalParams,
  usePath,
  useRouter,
} from '@react-gpui/router'
import { memo } from 'react'

function Home() {
  return <Link params={{ id: 7 }} to="/users/:id" />
}

// Its return type comes from the params, which come from the table it is in.
function User() {
  const router = useRouter()
  const local = useLocalParams<'/users/:id'>()
  const path = usePath()

  router.setParams<'/users/:id'>({ tab: 'posts' })

  return `${path} ${local.id}`
}

function Post() {
  const { org, post } = useLocalParams<'/orgs/:org/posts/:post'>()

  return `${org.toFixed(0)} ${post.toUpperCase()}`
}

function Org() {
  const { org, theme } = useLocalParams<'/orgs/:org'>()

  return (
    <>
      {org} {theme} <Outlet />
    </>
  )
}

const About = memo(() => <Redirect to="/" />)

const app = createRouter({
  '/': Home,
  '/about': About,
  '/orgs/:org': {
    layout: Org,
    params: {
      org: Number,
      theme: ['light', 'dark'],
    },
    routes: {
      'posts/:post': Post,
    },
  },
  '/users/:id': {
    params: {
      id: Number,
      since: (text: string) => new Date(text),
      starred: Boolean,
      tab: ['posts', 'likes'],
    },
    screen: User,
  },
})

declare module '@react-gpui/router' {
  interface Register {
    routes: typeof app.routes
  }
}

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

export const paths: Same<
  Path,
  '/' | '/about' | '/users/:id' | '/orgs/:org/posts/:post'
> = true

export const user: Same<
  Params<'/users/:id'>,
  {
    id: number
    since?: Date
    starred?: boolean
    tab?: 'posts' | 'likes'
  }
> = true

export function Refused() {
  const router = useRouter()
  const path = usePath()
  const org = useGlobalParams<'/orgs/:org'>()
  const own = useLocalParams<'/users/:id'>()
  const anything = useLocalParams()

  router.back()
  router.navigate({ replace: true, to: '/about' })
  router.navigate({ params: { id: org.org }, to: '/users/:id' })
  // With no path given, any param that the app has, each as its type.
  router.setParams({ id: 8, tab: undefined, theme: 'dark' })
  router.setParams<'/users/:id'>({ tab: undefined })

  // @ts-expect-error no such route
  router.navigate({ to: '/nope' })
  // @ts-expect-error a layout is not somewhere to go
  router.navigate({ to: '/orgs/:org' })
  // @ts-expect-error the params are missing
  router.navigate({ to: '/users/:id' })
  // @ts-expect-error not the param's name
  router.navigate({ params: { user: 1 }, to: '/users/:id' })
  // @ts-expect-error not the param's type
  router.navigate({ params: { id: '1' }, to: '/users/:id' })
  // @ts-expect-error a route with no params
  router.navigate({ params: { id: 1 }, to: '/' })
  // @ts-expect-error not one of its values
  router.setParams<'/users/:id'>({ tab: 'nope' })
  // @ts-expect-error not a param of this route
  router.setParams<'/users/:id'>({ theme: 'dark' })
  // @ts-expect-error not one of the values any route has
  router.setParams({ tab: 'nope' })
  // @ts-expect-error not a param of any route
  router.setParams({ nope: '1' })
  // @ts-expect-error no such route
  router.setParams<'/nope'>({})
  // @ts-expect-error not a param of this route
  String(own.theme)
  // @ts-expect-error no such route
  useGlobalParams<'/nope'>()
  // @ts-expect-error no such route to be on
  Boolean(path === '/nope')
  // @ts-expect-error told no path, the params could be anything
  router.navigate({ params: { id: anything.id }, to: '/users/:id' })

  // @ts-expect-error the layout's param is missing
  return <Link params={{ post: own.tab ?? '' }} to="/orgs/:org/posts/:post" />
}

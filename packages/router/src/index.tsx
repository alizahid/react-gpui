/// <reference types="@react-gpui/networking/globals" />

// A typed router over react-router's memory router. An app has no address bar, so the history is
// in memory, and a path is only how a screen is named. There is one history for the app, which is
// what lets it be read and moved through from outside `<router.Router />` too.

import type { ViewProps } from '@react-gpui/core'
import { View } from '@react-gpui/core'
import type { ComponentType } from 'react'
import {
  createContext,
  createElement,
  useContext,
  useSyncExternalStore,
} from 'react'
import type { RouteObject } from 'react-router'
import {
  createMemoryRouter,
  Navigate,
  RouterProvider,
  useInRouterContext,
  useLocation,
  useMatches,
  useRouteError,
} from 'react-router'
import type { Changes, Param, Params, Path, Routes, Scope, To } from './types'

export { Outlet, useBlocker } from 'react-router'
export type {
  Param,
  Params,
  Path,
  Register,
  Routes,
  Scope,
  To,
} from './types'

/** A param's name in a path. */
const NAME = /:(?<name>[^/]+)/gu
const LEADING = /^\//u
const KEYS = new Set(['layout', 'params', 'routes', 'screen'])

type Values = Record<string, unknown>

/** A `To` as it is read here, where no app has registered its routes and there are no paths. */
interface Going {
  params?: Values
  replace?: boolean
  to: string
}

/** What a route says of itself to the hooks. */
interface Handle {
  params: Record<string, Param>
  path: string
}

interface Entry {
  layout?: ComponentType
  params?: Record<string, Param>
  routes?: Routes
  screen?: ComponentType
}

/** The screen or layout that a component is rendered by. */
const Level = createContext<Handle | undefined>(undefined)

/** A screen or layout of the app, which knows where in the table it is. */
const atLevel = (handle: Handle, component: ComponentType) => (
  <Level key={handle.path} value={handle}>
    {createElement(component)}
  </Level>
)

// A function, or an object that React made, such as what `memo` and `lazy` give.
const isComponent = (value: unknown): value is ComponentType =>
  typeof value === 'function' ||
  (typeof value === 'object' && value !== null && '$$typeof' in value)

/** An entry of the table as its parts, which the types could not check without a cycle. */
function entryOf(path: string, value: object): Entry {
  if (isComponent(value)) {
    return {
      screen: value,
    }
  }

  const entry = value as Entry
  const unknown = Object.keys(entry).find((key) => !KEYS.has(key))

  if (unknown) {
    throw new Error(
      `react-gpui: ${path} has ${unknown}, which a route does not`
    )
  }
  if (!(entry.routes || isComponent(entry.screen))) {
    throw new Error(`react-gpui: ${path} has no screen and no routes`)
  }
  // One of the two would be passed over.
  if (entry.routes ? entry.screen : entry.layout) {
    throw new Error(
      `react-gpui: ${path} takes a screen, or routes with a layout, and not both`
    )
  }

  return entry
}

/** react-router's routes for a table. `screens` collects the paths that can be gone to. */
function build(
  routes: Routes,
  base: string,
  above: Record<string, Param>,
  screens: Set<string>
): RouteObject[] {
  return Object.entries(routes).map(([key, value]): RouteObject => {
    const root = key === '/'
    const path = root ? base || '/' : `${base}/${key.replace(LEADING, '')}`
    const entry = entryOf(path, value)
    const handle: Handle = {
      params: {
        ...above,
        ...entry.params,
      },
      path,
    }
    const at = root ? undefined : key.replace(LEADING, '')

    if (entry.routes) {
      return {
        children: build(
          entry.routes,
          root ? base : path,
          handle.params,
          screens
        ),
        // With no element of its own, a route shows its children.
        element: entry.layout && atLevel(handle, entry.layout),
        handle,
        path: at,
      }
    }

    screens.add(path)

    const element = atLevel(handle, entry.screen as ComponentType)

    return root
      ? {
          element,
          handle,
          index: true,
        }
      : {
          element,
          handle,
          path: at,
        }
  })
}

// What a screen throws is the app's to see, and not react-router's own page for it, which is HTML.
function Failed(): never {
  throw useRouteError()
}

/** The path that goes to `to` with these params: those not in it become its query. */
function href(to: string, params: Values = {}) {
  const used = new Set<string>()
  const path = to.replace(NAME, (_match, name: string) => {
    const value = params[name]

    if (value === undefined || value === '') {
      throw new Error(`react-gpui: ${to} needs the param ${name}`)
    }

    used.add(name)

    return encodeURIComponent(String(value))
  })
  const query = new URLSearchParams(
    Object.entries(params).flatMap(([name, value]): [string, string][] =>
      used.has(name) || value === undefined ? [] : [[name, String(value)]]
    )
  ).toString()

  return query ? `${path}?${query}` : path
}

function read(param: Param | undefined, text: string) {
  if (Array.isArray(param)) {
    return param.includes(text) ? text : undefined
  }
  // `Boolean('false')` is true.
  if (param === Boolean) {
    return text === 'true'
  }

  return typeof param === 'function' ? param(text) : text
}

type History = ReturnType<typeof createMemoryRouter>

/** The app's history: the one of the last `createRouter`, of which an app has one. */
let history: History | undefined

/**
 * The app's router, from its routes. A key is a path, with `:name` for a param, and its value is
 * the screen there, or `{ screen, params }`, or `{ layout, routes, params }` for what is under it.
 * Call it once, and render `<router.Router />` in a window.
 */
export function createRouter<const T extends Routes>(routes: T) {
  const screens = new Set<string>()
  const children = build(routes, '', {}, screens)

  if (!screens.has('/')) {
    throw new Error("react-gpui: the routes need a screen at '/', to start on")
  }

  const router = createMemoryRouter([
    {
      children,
      errorElement: <Failed />,
      path: '/',
    },
  ])

  history = router

  return {
    // Made once, by an app's one call of `createRouter`, so it is the same component each render.
    // biome-ignore lint/correctness/noComponentHookFactories: see above
    Router: () => <RouterProvider router={router} />,
    routes,
  }
}

export type LinkProps = To &
  ViewProps & {
    /** Takes the place of the current screen in the history, so that back passes over it. */
    replace?: boolean
  }

/** A view that goes to a screen when it is clicked, or by Return or Space while it has focus. */
export function Link(link: LinkProps) {
  const { onClick, params, replace, to, ...props } = link as Going & ViewProps
  const router = useRouter()

  return (
    <View
      role="Link"
      {...props}
      onClick={(event, app) => {
        onClick?.(event, app)
        router.navigate({ params, replace, to } as unknown as To)
      }}
    />
  )
}

/** Goes to another screen as soon as it is rendered, in place of the current one. */
export function Redirect(target: To) {
  const { params, to } = target as Going

  return <Navigate replace to={href(to, params)} />
}

/** The part of a path's match that the hooks read. */
interface Match {
  handle: Handle | undefined
  params: Readonly<Record<string, string | undefined>>
}

interface Current {
  matches: Match[]
  search: string
}

function appHistory() {
  if (!history) {
    throw new Error('react-gpui: there is no router; call createRouter first')
  }

  return history
}

/** What is on screen, as the screens themselves are shown it. */
function useInside(): Current {
  const matches = useMatches()
  const { search } = useLocation()

  return {
    matches: matches.map(({ handle, params }) => ({
      handle: handle as Handle | undefined,
      params,
    })),
    search,
  }
}

/** What a history says is on screen. */
function currentOf({ location, matches }: History['state']): Current {
  return {
    matches: matches.map(({ params, route }) => ({
      handle: route.handle as Handle | undefined,
      params,
    })),
    search: location.search,
  }
}

/** What is on screen, from the app's history, for a component that is in no screen. */
function useOutside(): Current {
  const router = appHistory()

  return currentOf(useSyncExternalStore(router.subscribe, () => router.state))
}

function useCurrent() {
  // A component is inside the router or outside it for as long as it is mounted, so the hooks
  // called are the same at every render.
  const useWhere = useInRouterContext() ? useInside : useOutside

  return useWhere()
}

const textsOf = ({ matches, search }: Current) => ({
  ...Object.fromEntries(new URLSearchParams(search)),
  ...matches.at(-1)?.params,
})

/** The params that a screen or layout has, of those in `texts`, each as its type. */
function valuesOf(
  handle: Handle | undefined,
  texts: Record<string, string | undefined>
) {
  const values: Values = {}

  if (!handle) {
    return values
  }

  const names = new Set([
    ...Array.from(
      handle.path.matchAll(NAME),
      (match) => match.groups?.name ?? ''
    ),
    ...Object.keys(handle.params),
  ])

  for (const name of names) {
    const text = texts[name]

    if (text !== undefined) {
      values[name] = read(handle.params[name], text)
    }
  }

  return values
}

/** What the params hooks give: typed by the path they are told, or anything where told none. */
type Read<P> = [P] extends [never] ? Record<string, unknown> : Params<P & Scope>

/** The path of the screen that is on, as the table has it, such as `/users/:id`. */
export function usePath() {
  return useCurrent().matches.at(-1)?.handle?.path as Path
}

/**
 * The params of the screen that is on, wherever this is used. The path given as a type says what
 * they are. It is not checked: on another screen they are not there.
 */
export function useGlobalParams<P extends Scope = never>() {
  const current = useCurrent()

  return valuesOf(current.matches.at(-1)?.handle, textsOf(current)) as Read<P>
}

/**
 * The params of the screen or layout this is used in: a layout has its own, and not those of the
 * screen under it. Outside the router they are the screen's. The path given as a type says what
 * they are, and is not checked.
 */
export function useLocalParams<P extends Scope = never>() {
  const level = useContext(Level)
  const current = useCurrent()

  return valuesOf(
    level ?? current.matches.at(-1)?.handle,
    textsOf(current)
  ) as Read<P>
}

// It needs no component, as there is one history, so it is one object for the whole app.
const actions = {
  /** Goes back to the screen before. */
  back() {
    appHistory().navigate(-1)
  },

  /** Goes to a screen. With `replace`, it takes the place of the current one. */
  navigate(target: To & { replace?: boolean }) {
    const { params, replace, to } = target as Going

    appHistory().navigate(href(to, params), { replace })
  },

  /**
   * Changes some params on the screen that is on, and keeps the others. An `undefined` takes
   * one away. A path given as a type says which there are.
   */
  setParams<P extends Scope = never>(changes: Changes<NoInfer<P>>) {
    const router = appHistory()
    const current = currentOf(router.state)
    const path = current.matches.at(-1)?.handle?.path

    if (path) {
      router.navigate(
        href(path, { ...textsOf(current), ...(changes as Values) }),
        { replace: true }
      )
    }
  },
}

/** Moves through the app, from a screen or from beside the router. */
export function useRouter() {
  return actions
}
